"""Offline publication against synthetic v0.4.2 archives."""

import json
from pathlib import Path
import socket
from urllib.parse import urlencode

import pytest

from asteroid_tracker.horizons_request import ENDPOINT, query_for, request_metadata
from asteroid_tracker.provenance import sha256_bytes
from test_object_profiles import api, archive
from test_trajectory import GRID, table


@pytest.fixture
def publication(archive, monkeypatch, tmp_path):
    def acquire(cfg):
        req = request_metadata(ENDPOINT + "?" + urlencode(query_for(cfg)))
        return table(cfg["target"]["command"] == "399"), 200, req, "2026-01-01T00:00:00.000000+00:00"

    monkeypatch.setattr("asteroid_tracker.horizons_cache.request_vectors", acquire)
    report = api("analyze_trajectory")["analyze"]({}, "001", GRID["start"], GRID["stop"], GRID["step"])
    assert report["status"] == "successful"
    monkeypatch.setattr(socket, "socket", lambda *a: pytest.fail("unexpected network"))
    monkeypatch.setattr("asteroid_tracker.horizons_cache.request_vectors", lambda *a: pytest.fail("HTTP"))
    return report, archive[1] / "trajectory_analysis_summary.json", tmp_path / "orbit.json"


def test_replay(publication):
    report, _, path = publication
    export = api("export_orbit")["export"]
    digest = export({}, path)
    assert digest == sha256_bytes(path.read_bytes()) == export({}, path)
    assert path.with_suffix(".sha256").read_text() == digest
    doc = json.loads(path.read_bytes())
    assert doc["designation"] == "001" and doc["spkid"] == "2000001"
    assert doc["samples"][0]["earth"] == ["100", "10", "50"]
    assert doc["samples"][0]["asteroid"] == ["97", "14", "50"]
    assert doc["samples"][0]["jd_tdb"] == "2461041.500000000"
    assert doc["trajectory_sha256"] == report["artifacts"]["json"]["sha256"]
    assert "path" not in doc["sources"]["earth"]["raw"]


@pytest.mark.parametrize("damage", ["earth", "asteroid", "csv", "json", "units", "center", "time"])
def test_fail_closed(publication, damage):
    report, manifest, path = publication
    path.write_bytes(b"previous")
    if damage in ("earth", "asteroid"):
        Path(report["sources"][damage]["receipt"]["raw"]["path"]).write_bytes(b"bad")
    elif damage in ("csv", "json"):
        Path(report["artifacts"][damage]["path"]).write_bytes(b"bad")
    else:
        report["sources"]["earth"]["verified_metadata"][damage] = "wrong"
        manifest.write_text(json.dumps(report))
    with pytest.raises(ValueError):
        api("export_orbit")["export"]({}, path)
    assert path.read_bytes() == b"previous"


def test_catalogue_checks_exports_and_preserves_independent_coverage(publication, tmp_path):
    _, _, first = publication
    api("export_orbit")["export"]({}, first)
    first_doc = json.loads(first.read_bytes())
    assert first_doc["cad_source"]["sha256"]
    assert first_doc["orbital_profile"]["source"]["sha256"]

    # A second deterministic fixture uses a distinct object, Earth/SBDB identity
    # references, and a shorter grid. Neither dataset is used as a live ephemeris.
    doc = json.loads(first.read_bytes())
    doc.update(designation="Synthetic 002", spkid="2000002", samples=doc["samples"][1:])
    receipt = doc["sources"]["asteroid"]
    receipt["requested_identity"].update(designation=doc["designation"], spkid=doc["spkid"])
    receipt["resolved_identity"]["horizons_command"] = "DES=2000002;"
    receipt["effective_configuration"]["target"]["command"] = "DES=2000002;"
    for source in doc["sources"].values():
        source["effective_configuration"]["time_selection"]["estimated_maximum_points"] = 2
    doc["sampled_minimum"]["sample_index"] -= 1
    doc["cad_comparison"]["events"] = [
        {"source_record": 1, "body_evidence": "cad_row",
         "values": {"jd": "2461043.4", "cd": "Mock encounter", "dist": "0.001", "orbit_id": "test"}},
        {"source_record": 2, "body_evidence": "cad_row",
         "values": {"jd": "2461045.4", "cd": "Mock outside encounter", "dist": "0.002"}},
    ]
    second = tmp_path / "second.json"
    second.write_text(json.dumps(doc))
    second.with_suffix(".sha256").write_text(sha256_bytes(second.read_bytes()))

    publish = api("catalogue_orbits")["catalogue"]
    target = tmp_path / "public"
    digest = publish([second, first], target)
    manifest = target / "catalogue.json"
    assert digest == publish([first, second], target) == sha256_bytes(manifest.read_bytes())
    entries = json.loads(manifest.read_bytes())["entries"]
    assert [row["spkid"] for row in entries] == ["2000001", "2000002"]
    assert entries[0]["first_jd_tdb"] != entries[1]["first_jd_tdb"]
    for entry in entries:
        assert sha256_bytes((target / entry["path"]).read_bytes()) == entry["sha256"]
    with pytest.raises(ValueError, match="Duplicate"):
        publish([first, first], target)
    second.write_bytes(b"corrupt")
    with pytest.raises(ValueError, match="checksum"):
        publish([first, second], target)
    assert sha256_bytes(manifest.read_bytes()) == digest
