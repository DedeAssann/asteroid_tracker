"""Numerical, provenance and blocked-network regression tests for v0.3.2."""

from decimal import Decimal
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pytest

from asteroid_tracker.jpl_cad import acquire_close_approaches
from asteroid_tracker.object_profile import ELEMENTS, apsis_diagnostics
from asteroid_tracker.pipeline import run_pipeline
from asteroid_tracker.provenance import json_bytes
from test_asteroid_pipeline import SAMPLE as CAD
from test_provenance import _mock_download
from test_sbdb import SAMPLE as SBDB, mock_requests, raw

ROOT = Path(__file__).resolve().parents[1]


def api(script):
    return runpy.run_path(str(ROOT / f"scripts/{script}.py"))


def entries(**values):
    return {key: [
        {"value": value, "units": units, "availability": "available" if value is not None else "invalid"}
        for value, units in values.get(key, [])
    ] for key in ELEMENTS}


def test_decimal_diagnostics_against_independent_rational_reference():
    # 7/4 times (1 +/- 1/5) gives 7/5 and 21/10 exactly.
    data = entries(a=[("1.750000000000000", "au")], e=[("0.2000000000000000", None)],
                   q=[("1.399999999999999", "au")], ad=[("2.1", "au")])
    result = apsis_diagnostics(data)
    assert Decimal(result["q"]["derived_value"]) == Decimal("1.4")
    assert Decimal(result["ad"]["derived_value"]) == Decimal("2.1")
    assert Decimal(result["q"]["residual"]) == Decimal("1e-15")
    assert Decimal(result["ad"]["residual"]) == 0


@pytest.mark.parametrize(("inputs", "status"), [
    ({"a": [("2", "au")], "e": [("1", None)]}, "unbound_orbit"),
    ({"e": [("1", None)]}, "unbound_orbit"),
    ({"a": [("-2", "au")], "e": [("1.5", None)]}, "unbound_orbit"),
    ({"a": [("0", "au")], "e": [("0.2", None)]}, "invalid_elliptical_domain"),
    ({"a": [("2", "au")], "e": [("-0.2", None)]}, "invalid_elliptical_domain"),
    ({"a": [("2", "deg")], "e": [("0.2", None)]}, "incompatible_input_units"),
    ({"a": [("2", "au")], "e": [("0.2", "km")]}, "incompatible_input_units"),
    ({"a": [(None, "au")], "e": [("0.2", None)]}, "unavailable_inputs"),
    ({"a": [("2", "au"), ("3", "au")], "e": [("0.2", None)]}, "unavailable_inputs"),
])
def test_domain_and_input_units(inputs, status):
    result = apsis_diagnostics(entries(**inputs))
    assert result["status"] == status
    assert "ad" not in result and "q" not in result


def test_reported_unit_mismatch_and_missing_aphelion():
    result = apsis_diagnostics(entries(a=[("2", "au")], e=[("0.1", None)], q=[("1", "km")]))
    assert result["q"]["comparison_status"] == "incompatible_reported_units"
    assert result["q"]["residual"] is None
    assert result["ad"]["comparison_status"] == "missing"
    assert Decimal(result["ad"]["derived_value"]) == Decimal("2.2")


@pytest.fixture
def archive(tmp_path, monkeypatch):
    data = tmp_path / "archive with spaces"
    out = tmp_path / "outputs"
    monkeypatch.setenv("SCI_DATA_DIR", str(data))
    monkeypatch.setenv("SCI_OUTPUT_DIR", str(out))
    first = list(CAD["data"][0])
    first[0] = "001"
    second = first.copy()
    second[3] = "2030-Jan-11 10:00"
    other = first.copy()
    other[0] = "1"
    _mock_download(monkeypatch, dict(CAD, count=3, data=[first, other, second]))
    acquire_close_approaches({})
    run_pipeline({})
    sample = dict(SBDB, object=dict(SBDB["object"], kind="an", orbit_class={"code": "APO", "name": "Apollo"}))
    orbit = dict(sample["orbit"], n_obs_used="15", data_arc="200", condition_code="3")
    orbit["elements"] = [
        {"name": "a", "value": "1.750000000000000", "units": "au", "sigma": "0.01"},
        {"name": "e", "value": "0.2", "units": None},
        {"name": "q", "value": "1.399999999999999", "units": "au"},
        {"name": "ad", "value": "2.1", "units": "au"},
        {"name": "Q", "value": "999", "units": "au"},
        {"name": "ma", "value": "bad", "units": "deg"},
    ]
    sample["orbit"] = orbit
    mock_requests(monkeypatch, (200, raw(sample)))
    assert api("enrich_sbdb")["enrich"]({}, limit=1)["counts"]["successful"] == 1
    return data, out, sample


def _profile(report):
    return json.loads(Path(report["profiles"][0]["artifacts"]["json"]["path"]).read_bytes())


def test_horizons_vector_command_uses_verified_archive_and_writes_schemas(archive, monkeypatch):
    from asteroid_tracker.horizons_request import ENDPOINT, query_for, request_metadata
    from test_horizons import response_bytes

    def acquire(configuration):
        from urllib.parse import urlencode
        request = request_metadata(ENDPOINT + "?" + urlencode(query_for(configuration)))
        return response_bytes(), 200, request, "2026-01-01T00:00:00.000000+00:00"

    monkeypatch.setattr("asteroid_tracker.horizons_cache.request_vectors", acquire)
    report = api("fetch_vectors")["fetch_vectors"]({}, "001")
    assert report["status"] == "successful"
    row = report["objects"][0]
    assert {key: row["identity"][key] for key in ("des", "spkid")} == {
        "des": "001", "spkid": "2000001",
    }
    assert row["state_count"] == 1
    dataset = json.loads(Path(row["artifacts"]["json"]["path"]).read_bytes())
    assert dataset["identity_assessment"]["orbit_solution_equivalence"] == "not_established_across_services"
    assert dataset["states"][0]["jd_tdb"] == "2461041.500000000"
    header = Path(row["artifacts"]["csv"]["path"]).read_text(encoding="utf-8").splitlines()[0]
    assert "vx_km_s" in header and "specific_two_body_energy_km2_s2" in header

    offline = api("fetch_vectors")["fetch_vectors"]({}, "001", offline=True)
    assert offline["status"] == "successful"
    assert offline["objects"][0]["acquisition_status"] == "cache_hit"


def test_complete_profile_and_exact_repeated_encounters(archive):
    report = api("profile_objects")["run_profiles"]({}, selected="001")
    assert report["counts"] == {"generated": 1, "rejected": 0, "complete": 1, "incomplete": 0}
    profile = _profile(report)
    assert profile["object"]["des"] == "001"
    assert profile["orbit_solution"]["epoch"] == "2461000.500000000"
    assert profile["orbit_solution"]["frame"]["system"] == "IAU76/80"
    assert profile["orbit_solution"]["quality"]["n_obs_used"]["value"] == "15"
    elements = profile["orbit_solution"]["elements"]
    assert elements["a"]["source_entries"][0]["sigma"] == "0.01"
    assert elements["ma"]["source_entries"][0]["source_value"] == "bad"
    assert elements["ma"]["source_entries"][0]["value"] is None
    assert elements["n"]["availability"] == "missing"
    assert elements["ad"]["source_entries"][0]["value"] == "2.1"
    assert [row["source_record"] for row in profile["cad_encounters"]["records"]] == [1, 3]
    assert profile["cad_encounters"]["records"][1]["values"]["cd"] == "2030-Jan-11 10:00"
    assert profile["cad_encounters"]["units"]["cd"] == "calendar TDB"
    assert profile["physical_properties"]["entries"][1]["value"] is None
    assert profile["provenance"]["sbdb_snapshot"]["receipt"]["requested_designation"] == "001"
    md = Path(report["profiles"][0]["artifacts"]["md"]["path"]).read_text(encoding="utf-8")
    assert "Derived apsis checks" in md and "2030-Jan-11 10:00" in md


def test_snapshot_mismatch_refuses_entire_output(archive):
    data, _, _ = archive
    csv = data / "processed/cad_close_approaches.csv"
    csv.write_bytes(csv.read_bytes() + b"\n")
    report = api("profile_objects")["run_profiles"]({})
    assert report["dataset_errors"][0]["reason"] == "cad_sbdb_snapshot_mismatch"
    assert not report["profiles"]


def test_changed_normalization_or_identity_cannot_pass_even_without_summary(archive):
    data, out, _ = archive
    path = data / "processed/sbdb_objects.json"
    (out / "sbdb_enrichment_summary.json").unlink()
    obj = json.loads(path.read_bytes())
    obj["objects"][0]["identity"]["spkid"] = "99999"
    path.write_bytes(json_bytes(obj))
    report = api("profile_objects")["run_profiles"]({})
    assert report["rejected_objects"][0]["reason"] == "normalized_object_differs_from_verified_raw"


def test_incomplete_receipts_report_specific_reasons(archive):
    data, out, _ = archive
    (out / "sbdb_enrichment_summary.json").unlink()
    (data / "raw/cad_close_approaches.json").unlink()
    report = api("profile_objects")["run_profiles"]({})
    assert report["profiles"][0]["provenance_reasons"] == ["cad_raw_missing", "sbdb_enrichment_summary_missing"]
    assert _profile(report)["provenance"]["status"] == "incomplete"


def test_existing_enrichment_manifest_hash_mismatch_rejects(archive):
    data, _, _ = archive
    path = data / "processed/sbdb_objects.json"
    path.write_bytes(path.read_bytes() + b"\n")
    report = api("profile_objects")["run_profiles"]({})
    assert report["dataset_errors"][0]["reason"] == "sbdb_enrichment_summary_hash_mismatch"


def test_corrupted_sbdb_bytes_rejected_and_archived_version_verified(archive, monkeypatch):
    data, _, sample = archive
    from asteroid_tracker.sbdb_cache import get_object

    updated = dict(sample, orbit=dict(sample["orbit"], epoch="2461200.5"))
    mock_requests(monkeypatch, (200, raw(updated)))
    get_object(data / "raw/sbdb", "001", refresh=True)
    report = api("profile_objects")["run_profiles"]({})
    assert _profile(report)["provenance"]["sbdb_snapshot"]["cache_location"] == "history"
    history = data / "raw/sbdb/history"
    target = next(path for path in history.rglob("*.json") if not path.name.endswith(".sbdb-acquisition.json"))
    target.write_bytes(b"corrupted")
    report = api("profile_objects")["run_profiles"]({})
    assert report["rejected_objects"][0]["locations"] == {
        "active": "receipt_differs_from_normalized_snapshot", "history": "hash_mismatch",
    }


def test_empty_dataset(tmp_path, monkeypatch):
    monkeypatch.setenv("SCI_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SCI_OUTPUT_DIR", str(tmp_path / "outputs"))
    mock_requests(monkeypatch)
    csv = tmp_path / "data/processed/cad_close_approaches.csv"
    csv.parent.mkdir(parents=True)
    csv.write_bytes(b"")
    api("enrich_sbdb")["enrich"]({}, offline=True)
    report = api("profile_objects")["run_profiles"]({})
    assert not report["dataset_errors"]
    assert report["counts"]["generated"] == 0


def test_offline_cli_is_deterministic_and_does_not_change_sources(archive, tmp_path):
    data, out, _ = archive
    paths = [path for path in data.rglob("*") if path.is_file()] + [out / "sbdb_enrichment_summary.json"]
    before = {path: sha256(path.read_bytes()).hexdigest() for path in paths}
    (tmp_path / "sitecustomize.py").write_text(
        "import socket\n"
        "def blocked(*args, **kwargs):\n"
        "    raise AssertionError('Network access was attempted')\n"
        "socket.socket.connect = socket.socket.connect_ex = socket.create_connection = blocked\n",
        encoding="utf-8",
    )
    env = dict(os.environ, PYTHONPATH=os.pathsep.join((str(tmp_path), str(ROOT / "src"))))
    manifest = out / "object_profiles_summary.json"
    runs = []
    for _ in range(2):
        subprocess.run([sys.executable, "manage.py", "profile-objects", "--current",
                        "--offline", "--designation", "001"], cwd=ROOT, env=env, check=True)
        profiles = list((out / "object_profiles").iterdir())
        runs.append([manifest.read_bytes(), *(path.read_bytes() for path in sorted(profiles))])
    assert runs[0] == runs[1]
    assert before == {path: sha256(path.read_bytes()).hexdigest() for path in paths}
