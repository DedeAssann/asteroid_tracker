"""Offline v0.3.3 mathematics, identity, epoch, cache and CLI regression tests."""

from copy import deepcopy
from decimal import Decimal
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pytest

from asteroid_tracker.covariance_analysis import analyze_covariance
from asteroid_tracker.covariance_math import diagnose_matrix, reconstruct_vector
from asteroid_tracker.provenance import receipt_path
from asteroid_tracker.sbdb_cache import COVARIANCE_KIND, get_object, read_cached_snapshot
from asteroid_tracker.sbdb_identity import SBDBError
from test_object_profiles import archive
from test_sbdb import SAMPLE, mock_requests, raw

ROOT = Path(__file__).resolve().parents[1]
LABELS = ["e", "q", "tp", "node", "peri", "i"]
ELEMENTS = [
    {"name": name, "value": value, "units": unit}
    for name, value, unit in [
        ("e", "0.12", None), ("q", "0.98", "au"), ("tp", "2461002.5", "TDB"),
        ("om", "34", "deg"), ("w", "166", "deg"), ("i", "12", "deg"),
    ]
]


def payload():
    item = deepcopy(SAMPLE)
    item["object"].update(kind="au", orbit_id="81")
    item["orbit"].update(orbit_id="81", source="JPL", soln_date="2026-01-03",
                         epoch="2461000.5", cov_epoch="2460996.5", elements=deepcopy(ELEMENTS))
    vector = ["1" if row == column else "0" for column in range(6) for row in range(column + 1)]
    item["orbit"]["covariance"] = {
        "labels": LABELS.copy(), "data": vector, "epoch": "2460996.5",
        "elements": [dict(row, value="0.13") if row["name"] == "e" else row for row in ELEMENTS],
    }
    return item


def diagnostics(labels, vector):
    return diagnose_matrix(reconstruct_vector(labels, vector))


def test_column_major_triangular_order_2_by_2():
    assert reconstruct_vector(["a", "b"], ["4", "3", "9"]) == [
        [Decimal(4), Decimal(3)], [Decimal(3), Decimal(9)],
    ]
    report = diagnostics(["a", "b"], ["4", "3", "9"])
    assert report["correlation"] == [[1, 0.5], [0.5, 1]]
    assert report["scaled_eigenvalues"] == pytest.approx([0.5, 1.5])
    assert report["scaled_condition_number"] == pytest.approx(3)


@pytest.mark.parametrize("size", [6, 8, 12])
def test_distinct_entries_reconstruct_larger_matrices(size):
    labels = [str(i) for i in range(size)]
    matrix = reconstruct_vector(labels, [str(i) for i in range(size * (size + 1) // 2)])
    assert matrix[0][-1] == matrix[-1][0] == Decimal(size * (size - 1) // 2)
    assert matrix[size - 2][-1] == Decimal(size * (size + 1) // 2 - 2)
    assert matrix[-1][-1] == Decimal(size * (size + 1) // 2 - 1)
    assert matrix[1][2] == matrix[2][1] == Decimal(4)


def test_scaling_works_for_mixed_units_and_extreme_marginals():
    # Variances are 4*10^-600 and 9*10^600, so the geometric mean is 6.
    report = diagnostics(["au_parameter", "degree_parameter"], ["4e-600", "3", "9e600"])
    assert report["correlation"][0][1] == pytest.approx(0.5)


def test_zero_variance_and_singular_psd():
    zero = diagnostics(["a", "b"], ["0", "0", "9"])
    assert zero["zero_variance_indices"] == [0]
    assert zero["correlation"] == [[None, None], [None, 1]]
    assert zero["numerical_rank"] == 1
    assert diagnostics(["a", "b"], ["0", "1e-20", "9"])["reason"] == "zero_variance_has_nonzero_covariance"
    singular = diagnostics(["a", "b"], ["1", "1", "1"])
    assert singular["conditioning"] == "singular_or_near_singular"
    assert singular["scaled_eigenvalues"] == pytest.approx([0, 2])


def test_indefinite_and_roundoff_are_distinguished():
    report = diagnostics(["a", "b", "c"], ["1", "-0.75", "1", "-0.75", "-0.75", "1"])
    assert report["status"] == "invalid_matrix"
    assert report["scaled_eigenvalues"] == pytest.approx([-0.5, 1.75, 1.75])
    assert report["correlation"] is None
    almost = diagnostics(["a", "b"], ["1", "1.000000000000001", "1"])
    assert almost["status"] == "available_validated"
    assert almost["roundoff_negative_eigenvalue"]
    assert almost["correlation"][0][1] > 1
    assert diagnostics(["a", "b"], ["-1e-30", "0", "1"])["reason"] == "negative_source_variance"


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "", "word", [[1]], True])
def test_malformed_numeric_entries(bad):
    with pytest.raises(ValueError, match="invalid_covariance_entry"):
        reconstruct_vector(["a", "b"], ["1", bad, "1"])


def test_label_uniqueness_and_triangular_length():
    with pytest.raises(ValueError, match="invalid_covariance_labels"):
        reconstruct_vector(["a", "a"], ["1", "0", "1"])
    with pytest.raises(ValueError, match="invalid_triangular_vector_length"):
        reconstruct_vector(["a", "b"], ["1", "0"])


def test_native_epoch_and_mixed_units_from_documented_names():
    data = analyze_covariance(payload())
    assert data["status"] == "available_validated"
    assert data["readiness"]["status"] == "native_inputs_verified"
    native = data["native_covariance"]
    assert native["epoch_jd_tdb"] == "2460996.5"
    assert native["elements_basis"] == "covariance_associated_elements"
    assert [row["covariance_unit"] for row in native["parameters"]] == ["1", "au", "d", "deg", "deg", "deg"]
    assert native["parameters"][3]["source_name"] == "om"
    assert native["parameters"][0]["nominal"]["value"] == "0.13"
    assert data["orbit_solution"]["default_elements"][0]["value"] == "0.12"
    assert data["derived_covariances"] == []


def test_epoch_mismatch_cannot_use_unrelated_nominal_elements():
    item = payload()
    cov = item["orbit"]["covariance"]
    del cov["elements"]
    result = analyze_covariance(item)
    assert result["status"] == "epoch_unresolved"
    assert result["native_covariance"]["elements_basis"] is None
    cov["epoch"] = item["orbit"]["epoch"]
    assert analyze_covariance(item)["status"] == "epoch_unresolved"  # inconsistent cov_epoch
    item["orbit"]["cov_epoch"] = cov["epoch"] + "0"  # same decimal epoch despite formatting
    result = analyze_covariance(item)
    assert result["status"] == "available_validated"
    assert result["native_covariance"]["elements_basis"] == "default_elements_at_identical_epoch"


def test_unavailable_and_unsupported_parameterization():
    item = payload()
    cov = item["orbit"]["covariance"]
    item["orbit"]["covariance"] = None
    assert analyze_covariance(item)["status"] == "unavailable"
    item["orbit"]["covariance"] = cov
    cov["labels"].append("A2")
    cov["data"] += ["0"] * 6 + ["1"]
    item["orbit"]["model_pars"] = [{"name": "A2", "kind": "EST", "value": "2e-15", "units": "au/d^2"}]
    report = analyze_covariance(item)
    assert report["status"] == "unsupported_parameterization"
    assert report["native_covariance"]["diagnostics"]["status"] == "available_validated"
    assert report["native_covariance"]["parameters"][-1]["covariance_unit"] == "au/d^2"
    assert len(report["native_covariance"]["matrix"]) == 7


def test_covariance_cache_namespace_identity_and_historical_snapshot(tmp_path, monkeypatch):
    prior = payload()
    updated = deepcopy(prior)
    updated["object"]["orbit_id"] = updated["orbit"]["orbit_id"] = "82"
    wrong = deepcopy(prior)
    wrong["object"]["spkid"] = "222"
    calls = mock_requests(monkeypatch, (200, raw(SAMPLE)), (200, raw(prior)),
                          (200, raw(wrong)), (200, raw(updated)))
    *_, ordinary, _ = get_object(tmp_path, "001")
    *_, first, _ = get_object(tmp_path, "001", covariance_spkid="2000001")
    assert calls[1][1]["params"] == {"des": "001", "cov": "vec", "full-prec": "1"}
    assert first["raw"]["sha256"] == sha256(raw(prior)).hexdigest()
    assert first["orbit_solution"]["orbit_id"] == "81"
    assert ordinary["raw"]["path"] != first["raw"]["path"]
    with pytest.raises(SBDBError, match="covariance_identity_mismatch"):
        get_object(tmp_path, "001", covariance_spkid="2000001", refresh=True)
    assert get_object(tmp_path, "001", covariance_spkid="2000001", offline=True)[2:] == (first, "cache_hit")
    *_, current, _ = get_object(tmp_path, "001", covariance_spkid="2000001", refresh=True)
    assert current["orbit_solution"]["orbit_id"] == "82"
    historical, location = read_cached_snapshot(tmp_path, "001", first, covariance=True)
    assert location == "history" and historical["orbit"]["orbit_id"] == "81"
    assert Path(ordinary["raw"]["path"]).read_bytes() == raw(SAMPLE)

    path = Path(current["raw"]["path"])
    receipt = receipt_path(path, COVARIANCE_KIND)
    original_receipt = receipt.read_bytes()
    receipt.write_bytes(b"malformed")
    with pytest.raises(SBDBError, match="invalid_cache") as error:
        get_object(tmp_path, "001", covariance_spkid="2000001", offline=True)
    assert error.value.details["integrity"] == "invalid_metadata"
    receipt.write_bytes(original_receipt)
    path.write_bytes(b"altered")
    with pytest.raises(SBDBError, match="invalid_cache") as error:
        get_object(tmp_path, "001", covariance_spkid="2000001", offline=True)
    assert error.value.details["integrity"] == "hash_mismatch"
    assert len(calls) == 4


def test_unquoted_number_keeps_all_source_digits(tmp_path, monkeypatch):
    item = payload()
    item["orbit"]["covariance"]["data"][0] = "replace"
    content = raw(item).replace(b'"replace"', b"0.123456789012345678901")
    mock_requests(monkeypatch, (200, content))
    source, *_ = get_object(tmp_path, "001", covariance_spkid="2000001")
    native = analyze_covariance(source)["native_covariance"]
    assert native["source_vector"][0] == "0.123456789012345678901"
    assert native["matrix"][0][0] == "0.123456789012345678901"


def test_cli_offline_repeatability_with_network_blocked(archive, tmp_path, monkeypatch):
    data, out, _ = archive
    script = runpy.run_path(str(ROOT / "scripts/analyze_covariance.py"))
    assert script["run_covariance"]({}, offline=True)["counts"] == {"unavailable": 1}
    mock_requests(monkeypatch, (200, raw(payload())))
    online = script["run_covariance"]({})
    entry = online["objects"][0]
    assert entry["status"] == "available_validated"
    assert entry["acquisition_status"] == "new_acquisition"
    file = Path(entry["artifacts"]["json"]["path"])
    online_bytes = file.read_bytes()
    assert json.loads(online_bytes)["solution_comparison"]["status"] == "different_solution"
    assert Path(entry["artifacts"]["png"]["path"]).read_bytes().startswith(b"\x89PNG")
    prior = {path: sha256(path.read_bytes()).hexdigest() for path in data.rglob("*") if path.is_file()}
    (tmp_path / "sitecustomize.py").write_text(
        "import socket\n"
        "def blocked(*args, **kwargs):\n"
        "    raise AssertionError('Network access was attempted')\n"
        "socket.socket.connect = socket.socket.connect_ex = socket.create_connection = blocked\n",
        encoding="utf-8",
    )
    env = dict(os.environ, PYTHONPATH=os.pathsep.join((str(tmp_path), str(ROOT / "src"))))
    manifest = out / "covariance_analysis_summary.json"
    runs = []
    for _ in range(2):
        subprocess.run([sys.executable, "manage.py", "analyze-covariance", "--current", "--offline"],
                       cwd=ROOT, env=env, check=True)
        runs.append(manifest.read_bytes())
    assert runs[0] == runs[1]
    assert json.loads(runs[0])["objects"][0]["acquisition_status"] == "cache_hit"
    assert file.read_bytes() == online_bytes
    assert prior == {path: sha256(path.read_bytes()).hexdigest() for path in prior}


def test_incomplete_cad_provenance_cannot_claim_readiness(archive, monkeypatch):
    data, _, _ = archive
    (data / "raw/cad_close_approaches.json").unlink()
    mock_requests(monkeypatch, (200, raw(payload())))
    result = runpy.run_path(str(ROOT / "scripts/analyze_covariance.py"))["run_covariance"]({})
    entry = result["objects"][0]
    assert entry["status"] == "incomplete_provenance"
    assert entry["readiness"] == {"status": "unresolved", "reasons": ["cad_raw_missing"]}
