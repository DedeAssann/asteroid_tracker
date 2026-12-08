"""Offline v0.3.1 integration and scientific-data regression tests."""

from copy import deepcopy
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pandas as pd
import pytest
import requests

from asteroid_tracker import sbdb_client
from asteroid_tracker.provenance import receipt_path
from asteroid_tracker.sbdb_cache import KIND, get_object
from asteroid_tracker.sbdb_identity import API_VERSION, SOURCE, SBDBError, resolve_response
from asteroid_tracker.sbdb_normalization import normalize_object

ROOT = Path(__file__).resolve().parents[1]
SIGNATURE = {"version": API_VERSION, "source": SOURCE}
SAMPLE = {
    "signature": SIGNATURE,
    "object": {"des": "001", "spkid": "2000001", "fullname": "Synthetic asteroid"},
    "orbit": {
        "orbit_id": "71", "epoch": "2461000.500000000", "cov_epoch": "2460880.5",
        "equinox": "J2000", "moid": "0.013", "soln_date": "2026-01-01",
        "elements": [{"name": "a", "value": "1.012345678901234", "sigma": "1.e-7", "units": "au"}],
    },
    "phys_par": [
        {"name": "H", "value": "-0.2", "sigma": None, "units": "mag"},
        {"name": "diameter", "value": "bad", "sigma": "-1", "units": "km"},
        {"name": "albedo", "value": None},
        {"name": "rot_per", "value": "Infinity", "units": "h"},
        {"name": "spec_B", "value": "S"},
        {"name": "H", "value": "22.1", "ref": "Other source"},
    ],
}


def raw(payload):
    return (" \n" + json.dumps(payload) + "\n ").encode()


@pytest.fixture
def cli():
    return runpy.run_path(str(ROOT / "scripts/enrich_sbdb.py"))


@pytest.fixture
def csv(tmp_path, monkeypatch):
    root = tmp_path / "data with spaces"
    source = root / "processed" / "cad_close_approaches.csv"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"des,h\n001,23\n,22\n 001 ,23\n2026 AB,21\n001,24\n")
    monkeypatch.setenv("SCI_DATA_DIR", str(root))
    monkeypatch.setenv("SCI_OUTPUT_DIR", str(tmp_path / "outputs"))
    return source


def mock_requests(monkeypatch, *results):
    pending = iter(results)
    calls = []

    def get(endpoint, **kwargs):
        calls.append((endpoint, kwargs))
        result = next(pending)
        if isinstance(result, Exception):
            raise result
        status, content = result
        response = requests.Response()
        response.status_code = status
        response._content = content
        response._content_consumed = True
        response.request = requests.Request("GET", endpoint, params=kwargs["params"]).prepare()
        return response

    monkeypatch.setattr(sbdb_client.requests, "get", get)
    return calls


def test_first_appearance_deduplication(cli):
    selected, info = cli["select_objects"](
        pd.DataFrame({"des": [" 001 ", "", "002", "001", "1", "nan", "*"]}), 2,
    )
    assert selected == [
        {"des": "001", "first_source_record": 1, "encounter_count": 2},
        {"des": "002", "first_source_record": 3, "encounter_count": 1},
    ]
    assert info["skipped_encounters"] == {"missing_designation": 2, "invalid_designation": 1}
    assert info["unselected_objects"] == 1
    assert cli["select_objects"](pd.DataFrame({"h": [23]}), 5)[1]["skipped_encounters"] == {
        "missing_designation": 1,
    }


@pytest.mark.parametrize(("http", "payload", "status"), [
    (200, SAMPLE, "verified"),
    (300, {"signature": SIGNATURE, "code": 300, "list": [{"pdes": "001"}, {"pdes": "002"}]}, "ambiguous"),
    (200, {"signature": SIGNATURE, "code": "300", "list": [{"pdes": "001"}]}, "ambiguous"),
    (200, {"signature": SIGNATURE, "message": "specified object was not found", "code": "200"}, "not_found"),
    (404, {"signature": SIGNATURE, "message": "specified object was not found"}, "not_found"),
    (200, dict(SAMPLE, object={"des": "1", "spkid": "2000001"}), "identity_mismatch"),
])
def test_resolution(http, payload, status):
    _, decision = resolve_response("001", raw(payload), http)
    assert decision["status"] == status


@pytest.mark.parametrize(("content", "error"), [
    (b"{", "malformed_payload"),
    (b"[]", "malformed_signature"),
    (raw(dict(SAMPLE, signature={"version": "2.0"})), "api_version_mismatch"),
    (raw(dict(SAMPLE, object={"des": "001"})), "malformed_object_identity"),
    (raw(dict(SAMPLE, list=[])), "malformed_candidate_list"),
    (raw(dict(SAMPLE, orbit=[])), "malformed_orbit"),
    (raw(dict(SAMPLE, phys_par={})), "malformed_physical_parameters"),
])
def test_malformed_responses(content, error):
    with pytest.raises(SBDBError, match=error):
        resolve_response("001", content)


def test_normalization_keeps_source_precision_epoch_and_nulls():
    _, decision = resolve_response("001", raw(SAMPLE))
    obj = normalize_object(SAMPLE, {"des": "001"}, {"identity_resolution": decision})
    assert obj["orbit"]["epoch"] == "2461000.500000000"
    assert obj["orbit"]["reference_frame"]["equinox"] == "J2000"
    assert obj["orbit"]["metadata_units"]["epoch"] == "JD TDB"
    assert obj["orbit"]["elements"][0]["value"] == "1.012345678901234"
    assert [row["value"] for row in obj["physical_parameters"]] == ["-0.2", None, None, None, "S", "22.1"]
    assert obj["physical_parameters"][1]["sigma_availability"] == "invalid"
    assert obj["availability"]["physical_parameters"]["status"] == "partial"
    empty = normalize_object({"object": SAMPLE["object"]}, {}, {"identity_resolution": decision})
    assert empty["orbit"] is None and empty["physical_parameters"] is None
    assert empty["availability"]["physical_parameters"]["status"] == "missing"


def test_cache_exact_bytes_refresh_and_offline(tmp_path, monkeypatch):
    changed = deepcopy(SAMPLE)
    changed["orbit"]["epoch"] = "2461100.5"
    calls = mock_requests(monkeypatch, (200, raw(SAMPLE)), (503, b"down"), (200, raw(changed)))
    _, decision, first, status = get_object(tmp_path, "001")
    assert status == "new_acquisition" and decision["status"] == "verified"
    path = Path(first["raw"]["path"])
    receipt = receipt_path(path, KIND)
    initial_receipt = receipt.read_bytes()
    assert path.read_bytes() == raw(SAMPLE)
    assert first["raw"]["sha256"] == sha256(raw(SAMPLE)).hexdigest()
    assert first["raw"]["size_bytes"] == len(raw(SAMPLE))
    assert first["requested_designation"] == "001"
    assert first["identity_resolution"]["returned_identifiers"]["spkid"] == "2000001"
    assert calls[0][1]["params"] == {"des": "001", "phys-par": "1", "full-prec": "1"}
    assert calls[0][1]["timeout"] == (5, 10)
    assert get_object(tmp_path, "001", offline=True)[2:] == (first, "cache_hit")
    assert get_object(tmp_path, "001")[3] == "cache_hit"
    assert receipt.read_bytes() == initial_receipt and len(calls) == 1
    with pytest.raises(SBDBError, match="http_failure"):
        get_object(tmp_path, "001", refresh=True)
    assert receipt.read_bytes() == initial_receipt and path.read_bytes() == raw(SAMPLE)
    assert get_object(tmp_path, "001", refresh=True)[2]["raw"]["sha256"] != first["raw"]["sha256"]
    archives = (tmp_path / "history" / path.stem).glob("*.json")
    archived = next(path for path in archives if not path.name.endswith(f".{KIND}.json"))
    assert archived.read_bytes() == raw(SAMPLE)
    assert receipt_path(archived, KIND).read_bytes() == initial_receipt
    assert len(calls) == 3


def test_invalid_cache_and_receipt_detected(tmp_path, monkeypatch):
    calls = mock_requests(monkeypatch, (200, raw(SAMPLE)))
    *_, metadata, _ = get_object(tmp_path, "001")
    path = Path(metadata["raw"]["path"])
    receipt = receipt_path(path, KIND)
    path.write_bytes(b"changed")
    for offline in (False, True):
        with pytest.raises(SBDBError, match="invalid_cache") as error:
            get_object(tmp_path, "001", offline=offline)
        assert error.value.details["integrity"] == "hash_mismatch"

    path.write_bytes(raw(SAMPLE))
    metadata["identity_resolution"]["returned_identifiers"]["spkid"] = "99999"
    receipt.write_text(json.dumps(metadata), encoding="utf-8")
    with pytest.raises(SBDBError, match="invalid_cache") as error:
        get_object(tmp_path, "001")
    assert error.value.details["integrity"] == "identity_metadata_mismatch"
    path.unlink()
    with pytest.raises(SBDBError, match="invalid_cache") as error:
        get_object(tmp_path, "001", offline=True)
    assert error.value.details["integrity"] == "orphaned_receipt"
    assert len(calls) == 1


def test_response_limits_and_network_error(tmp_path, monkeypatch):
    mock_requests(monkeypatch, (200, b"x" * (sbdb_client.MAX_RESPONSE_BYTES + 1)),
                  requests.Timeout("timeout"))
    with pytest.raises(SBDBError, match="response_too_large"):
        get_object(tmp_path, "001")
    with pytest.raises(SBDBError, match="network_failure"):
        get_object(tmp_path, "001")
    assert list(tmp_path.iterdir()) == []


def test_real_cli_offline_repeatability_and_prior_outputs(cli, csv, tmp_path, monkeypatch):
    mock_requests(monkeypatch, (200, raw(SAMPLE)), (200, b"invalid JSON"))
    output = Path(os.environ["SCI_OUTPUT_DIR"])
    output.mkdir()
    prior = output / "analysis_summary.json"
    prior.write_bytes(b"existing analysis")
    original_csv = csv.read_bytes()
    result = cli["enrich"]({})
    assert result["counts"] == {"selected": 2, "successful": 1, "unresolved": 0, "failed": 1, "cached": 0}
    assert result["objects"][1]["reason"] == "malformed_payload"
    assert result["cad_input_provenance"]["chain"]["status"] == "incomplete"
    normalized = csv.parent / "sbdb_objects.json"
    normalized_online = normalized.read_bytes()

    (tmp_path / "sitecustomize.py").write_text(
        "import socket\n"
        "def blocked(*args, **kwargs):\n"
        "    raise AssertionError('Network access was attempted')\n"
        "socket.socket.connect = socket.socket.connect_ex = socket.create_connection = blocked\n",
        encoding="utf-8",
    )
    env = dict(os.environ, PYTHONPATH=os.pathsep.join((str(tmp_path), str(ROOT / "src"))))
    summary_path = output / "sbdb_enrichment_summary.json"
    reports = []
    for _ in range(2):
        subprocess.run([sys.executable, "manage.py", "enrich-sbdb", "--current", "--offline"],
                       cwd=ROOT, env=env, check=True)
        reports.append(summary_path.read_bytes())
    assert reports[0] == reports[1]
    summary = json.loads(reports[0])
    assert summary["counts"] == {"selected": 2, "successful": 1, "unresolved": 1, "failed": 0, "cached": 1}
    assert summary["objects"][0]["acquisition_status"] == "cache_hit"
    assert summary["objects"][1]["identity_resolution"]["status"] == "missing_cache"
    assert summary["cad_input_provenance"]["sha256"] == sha256(original_csv).hexdigest()
    assert summary["normalized_output"]["sha256"] == sha256(normalized_online).hexdigest()
    assert normalized.read_bytes() == normalized_online
    assert prior.read_bytes() == b"existing analysis"
    assert csv.read_bytes() == original_csv


def test_interrupted_receipt_recovers_without_network(tmp_path, monkeypatch):
    calls = mock_requests(monkeypatch, (200, raw(SAMPLE)))
    replace = Path.replace

    def interrupt(self, target):
        if target.name.endswith(f".{KIND}.json"):
            raise OSError("receipt publication interrupted")
        return replace(self, target)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "replace", interrupt)
        with pytest.raises(OSError, match="publication interrupted"):
            get_object(tmp_path, "001")
    path = next(tmp_path.glob("*.json"))
    receipt = receipt_path(path, KIND)
    assert not receipt.exists()
    assert get_object(tmp_path, "001", offline=True)[3] == "cache_hit"
    assert not receipt.exists()
    assert get_object(tmp_path, "001")[3] == "cache_hit"
    assert receipt.exists()
    assert len(calls) == 1
