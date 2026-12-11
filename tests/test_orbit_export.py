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
