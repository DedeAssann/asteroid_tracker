"""Interpret SBDB's native solution-epoch covariance without transformations."""

import math

from .covariance_math import diagnose_matrix, reconstruct_vector
from .sbdb_normalization import _decimal

# Documented SBDB source names and display labels (SBDB v1.3 orbit elements).
ORBIT_NAMES = {"e": "e", "q": "q", "tp": "tp", "i": "i",
               "om": "om", "node": "om", "w": "w", "peri": "w"}
PARAMETER_UNITS = {"e": "1", "q": "au", "tp": "d", "om": "deg", "w": "deg", "i": "deg"}
NOMINAL_UNITS = {"e": (None, "1"), "q": ("au",), "tp": ("TDB", "d"),
                 "om": ("deg",), "w": ("deg",), "i": ("deg",)}


def _scalar(value):
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    return value if type(value) in (str, int, float, bool) else None


def _source_rows(rows):
    if not isinstance(rows, list):
        return None
    return [{key: _scalar(value) for key, value in row.items()} if isinstance(row, dict) else None
            for row in rows]


def _epoch(value):
    number = _decimal(value)
    return number if number is not None and number > 0 else None


def _parameterization(labels, elements, model_parameters):
    names = [ORBIT_NAMES.get(label, label) for label in labels]
    # Keep duplicate evidence explicit by requiring exactly one matching row.
    orbital = [row for row in elements or [] if isinstance(row, dict)]
    model = [row for row in model_parameters or [] if isinstance(row, dict) and row.get("kind") == "EST"]
    parameters, reasons = [], []
    for label, name in zip(labels, names):
        known = name in PARAMETER_UNITS
        candidates = [row for row in (orbital if known else model) if row.get("name") == name]
        nominal = candidates[0] if len(candidates) == 1 else None
        unit = PARAMETER_UNITS.get(name) if known else nominal.get("units") if nominal else None
        parameters.append({"label": label, "source_name": name, "covariance_unit": unit,
                           "nominal": nominal})
        if nominal is None:
            reasons.append(f"nominal_missing_or_ambiguous:{label}")
        elif _decimal(nominal.get("value")) is None:
            reasons.append(f"invalid_nominal_value:{label}")
        elif known and nominal.get("units") not in NOMINAL_UNITS[name]:
            reasons.append(f"nominal_unit_mismatch:{label}")
    if len(names) != 6 or set(names) != set(PARAMETER_UNITS):
        reasons.append("unsupported_native_parameter_set")
    return parameters, reasons


def analyze_covariance(payload):
    """Preserve the source document and diagnose its native covariance."""
    orbit = payload.get("orbit") or {}
    covariance = orbit.get("covariance")
    default_elements = _source_rows(orbit.get("elements"))
    obj = payload["object"]
    solution = {
        "orbit_id": _scalar(orbit.get("orbit_id")),
        "solution_date": _scalar(orbit.get("soln_date")),
        "solution_date_time_basis": "JPL Pacific local time",
        "source": _scalar(orbit.get("source")),
        "default_osculation_epoch_jd_tdb": _scalar(orbit.get("epoch")),
        "reported_solution_epoch_jd_tdb": _scalar(orbit.get("cov_epoch")),
        "default_elements": default_elements,
        "reference_frame": (
            {"center": "Sun", "plane": "ecliptic", "system": "IAU76/80", "equinox": orbit["equinox"]}
            if obj.get("kind") in ("an", "au", "cn", "cu")
            and isinstance(orbit.get("equinox"), str) and orbit["equinox"].strip() else None
        ),
    }
    result = {
        "orbit_solution": solution,
        "native_covariance": None,
        "derived_covariance_schema_version": 1,
        "derived_covariances": [],
        "readiness": {"status": "unresolved", "reasons": []},
        "interpretation": "A local covariance is not a globally valid distribution or an impact probability.",
    }

    def finish(state, reasons):
        result["status"] = state
        result["readiness"]["reasons"] = reasons
        if not reasons:
            result["readiness"] = {"status": "native_inputs_verified", "reasons": []}
        return result

    if covariance is None:
        return finish("unavailable", ["sbdb_covariance_missing_or_null"])
    if not isinstance(covariance, dict):
        return finish("invalid_matrix", ["invalid_covariance_section"])

    labels, vector = covariance.get("labels"), covariance.get("data")
    associated = _source_rows(covariance.get("elements"))
    native = {
        "representation": "cov=vec",
        "ordering": "upper triangle, column-major",
        "labels": [_scalar(label) for label in labels] if isinstance(labels, list) else None,
        "source_vector": [_scalar(value) for value in vector] if isinstance(vector, list) else None,
        "epoch_jd_tdb": _scalar(covariance.get("epoch")),
        "covariance_associated_elements": associated,
        "reference_frame": solution["reference_frame"],
        "default_epoch_relation": "unknown",
        "model_parameters": _source_rows(orbit.get("model_pars")),
        "elements_basis": None, "parameters": None, "matrix": None, "correlation": None,
        "diagnostics": None,
    }
    result["native_covariance"] = native
    try:
        matrix = reconstruct_vector(labels, vector)
    except ValueError as error:
        return finish("invalid_matrix", [str(error)])
    native["matrix"] = [[str(value) for value in row] for row in matrix]
    diagnostics = diagnose_matrix(matrix)
    native["correlation"] = diagnostics.pop("correlation")
    native["diagnostics"] = diagnostics

    epoch = _epoch(covariance.get("epoch"))
    default_epoch = _epoch(orbit.get("epoch"))
    if epoch is not None and default_epoch is not None:
        native["default_epoch_relation"] = "same_epoch" if epoch == default_epoch else "different_epoch"
    reported = orbit.get("cov_epoch")
    epoch_reasons = []
    if epoch is None:
        epoch_reasons.append("covariance_epoch_missing_or_invalid")
    if default_epoch is None:
        epoch_reasons.append("default_osculation_epoch_missing_or_invalid")
    if reported is not None and _epoch(reported) != epoch:
        epoch_reasons.append("reported_solution_epoch_disagrees_with_covariance")
    if covariance.get("elements") is not None and not associated:
        epoch_reasons.append("invalid_covariance_associated_elements")
    if epoch is not None and associated:
        native["elements_basis"] = "covariance_associated_elements"
    elif epoch is not None and epoch == default_epoch:
        native["elements_basis"] = "default_elements_at_identical_epoch"
    elif epoch is not None:
        epoch_reasons.append("different_epochs_without_covariance_associated_elements")

    orbit_id = solution["orbit_id"]
    object_orbit_id = obj.get("orbit_id")
    if not isinstance(orbit_id, str) or not orbit_id.strip():
        epoch_reasons.append("orbit_solution_id_missing")
    elif object_orbit_id is not None and str(object_orbit_id) != orbit_id:
        epoch_reasons.append("object_and_orbit_solution_ids_disagree")
    if solution["source"] != "JPL":
        epoch_reasons.append("jpl_orbit_solution_source_unverified")
    if solution["reference_frame"] is None:
        epoch_reasons.append("reference_frame_unresolved")

    nominal = (associated if native["elements_basis"] == "covariance_associated_elements"
               else default_elements if native["elements_basis"] else None)
    parameters, parameter_reasons = _parameterization(labels, nominal, native["model_parameters"])
    native["parameters"] = parameters
    native["matrix_unit_rule"] = "C[i,j] has units parameter[i] × parameter[j]."
    reasons = epoch_reasons + parameter_reasons
    if diagnostics["status"] == "invalid_matrix":
        return finish("invalid_matrix", [diagnostics["reason"], *reasons])
    if epoch_reasons:
        return finish("epoch_unresolved", reasons)
    if parameter_reasons:
        return finish("unsupported_parameterization", reasons)
    if diagnostics["conditioning"] != "full_rank":
        return finish("available_validated", ["singular_or_near_singular_scaled_matrix"])
    return finish("available_validated", [])
