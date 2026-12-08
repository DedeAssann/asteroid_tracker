"""Pure covariance reconstruction and scale-independent numerical diagnostics."""

from decimal import Decimal, localcontext

import numpy as np

from .sbdb_normalization import _decimal

MAX_DIMENSION = 32


def reconstruct_vector(labels, values):
    """Expand JPL's column-major upper triangle using exact decimal entries."""
    if (
        not isinstance(labels, list) or not 1 <= len(labels) <= MAX_DIMENSION
        or any(not isinstance(label, str) or not label or label.strip() != label for label in labels)
        or len(set(labels)) != len(labels)
    ):
        raise ValueError("invalid_covariance_labels")
    size = len(labels)
    if not isinstance(values, list) or len(values) != size * (size + 1) // 2:
        raise ValueError("invalid_triangular_vector_length")
    entries = [_decimal(value) for value in values]
    if any(entry is None or abs(entry.adjusted()) > 1000 for entry in entries):
        raise ValueError("invalid_covariance_entry")
    matrix = [[Decimal(0) for _ in labels] for _ in labels]
    offset = 0
    for column in range(size):
        for row in range(column + 1):
            matrix[row][column] = matrix[column][row] = entries[offset]
            offset += 1
    return matrix


def diagnose_matrix(matrix):
    """Diagnose the dimensionless positive-variance block without repairing it."""
    size = len(matrix)
    diagonal = [matrix[i][i] for i in range(size)]
    invalid = {"status": "invalid_matrix", "correlation": None}
    if any(matrix[i][j] != matrix[j][i] for i in range(size) for j in range(i)):
        return {**invalid, "reason": "asymmetric_covariance"}
    if any(value < 0 for value in diagonal):
        return {**invalid, "reason": "negative_source_variance"}
    indices = [i for i, value in enumerate(diagonal) if value > 0]
    zeros = [i for i, value in enumerate(diagonal) if value == 0]
    if any(value != 0 for i in zeros for value in matrix[i]):
        return {**invalid, "reason": "zero_variance_has_nonzero_covariance"}

    correlation = [[None for _ in diagonal] for _ in diagonal]
    tolerance = float(32 * size * np.finfo(np.float64).eps)
    with localcontext() as context:
        context.prec = 50
        scales = {i: diagonal[i].sqrt() for i in indices}
        for offset, i in enumerate(indices):
            correlation[i][i] = 1.0
            for j in indices[:offset]:
                value = matrix[i][j] / (scales[i] * scales[j])
                if abs(value) > 1 + Decimal(str(tolerance)):
                    return {**invalid, "reason": "correlation_out_of_bounds",
                            "correlation_tolerance": tolerance, "indices": [i, j]}
                correlation[i][j] = correlation[j][i] = float(value)
    block = np.asarray([[correlation[i][j] for j in indices] for i in indices], dtype=np.float64)
    try:
        eigenvalues = np.linalg.eigvalsh(block) if indices else np.array([], dtype=np.float64)
    except np.linalg.LinAlgError:
        return {**invalid, "reason": "eigensolver_failed"}
    spectrum = [float(value) for value in eigenvalues]
    spectral_scale = max([1.0, *map(abs, spectrum)])
    eigen_tol = tolerance * spectral_scale
    rank = sum(value > eigen_tol for value in spectrum)
    indefinite = any(value < -eigen_tol for value in spectrum)
    return {
        "status": "invalid_matrix" if indefinite else "available_validated",
        "reason": "indefinite_scaled_matrix" if indefinite else None,
        "correlation": None if indefinite else correlation,
        "zero_variance_indices": zeros,
        "scaled_eigenvalues": spectrum,
        "eigenvalue_tolerance": eigen_tol,
        "correlation_tolerance": tolerance,
        "numerical_rank": rank,
        "conditioning": "indefinite" if indefinite else "singular_or_near_singular" if rank < size else "full_rank",
        "scaled_condition_number": max(spectrum) / min(spectrum) if rank == size and not indefinite else None,
        "roundoff_negative_eigenvalue": any(-eigen_tol <= value < 0 for value in spectrum),
        "method": "50-digit Decimal marginal scaling; float64 symmetric eigensolver on correlation block",
    }
