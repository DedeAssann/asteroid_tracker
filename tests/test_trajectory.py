"""Independent geometry and end-to-end, network-free trajectory tests."""

from decimal import Decimal as D
from hashlib import sha256
import json
from pathlib import Path
import socket
import subprocess
import sys
from urllib.parse import urlencode

import pytest

from asteroid_tracker import horizons_cache
from asteroid_tracker.horizons_parser import parse_response
from asteroid_tracker.horizons_request import (
    ENDPOINT, HorizonsError, earth_configuration, effective_configuration, query_for, request_metadata,
)
from asteroid_tracker.trajectory import compare, earth_query, minima, synchronize
from test_horizons import response_bytes
from test_object_profiles import api, archive

CFG = effective_configuration("2000001", "2026-01-01", "2026-01-03", "1 d")
GRID = CFG["time_selection"]


def table(earth=False):
    target = "Earth (399) {source: DE441}" if earth else None
    doc = json.loads(response_bytes(target=target))
    before, tail = doc["result"].split("$$SOE")
    after = tail.split("$$EOE")[1]
    # Rectilinear flyby with impact parameter 4 km, speed 3 km/day.
    lines = []
    for i in range(3):
        x = 0 if earth else 3*(i-1)
        lines.extend([f"{2461041+i}.500000000 = A.D. 2026-Jan-0{i+1} 00:00:00.0000 TDB",
                      f" X = {100+x} Y = {10 if earth else 14} Z = 50",
                      f" VX= {0 if earth else '3.472222222222222E-5'} VY= 2 VZ= 3"])
    doc["result"] = before.replace("Jan-02", "Jan-03") + "$$SOE\n" + "\n".join(lines) + "\n$$EOE" + after
    return json.dumps(doc).encode()


def pair():
    return parse_response(table(), "001", "2000001"), parse_response(table(True), "Earth", None)


@pytest.mark.parametrize("target", ["Earth-Moon Barycenter (3)", "Earth (3)", "Other Earth (399)"])
def test_major_identity(target):
    with pytest.raises(HorizonsError, match="earth_geocenter_mismatch"):
        parse_response(response_bytes(target=target), "Earth", None)


def test_targets(tmp_path):
    earth = earth_configuration(CFG)
    assert query_for(earth) == dict(query_for(CFG), COMMAND="'399'")
    assert horizons_cache.cache_location(tmp_path, earth) != horizons_cache.cache_location(tmp_path, CFG)
    with pytest.raises(HorizonsError, match="configuration_identity"):
        horizons_cache.get_vectors(tmp_path, "001", "2000002", CFG, offline=True)
    with pytest.raises(HorizonsError, match="target_identity"):
        parse_response(table(), "002", "2000001")


@pytest.mark.parametrize("key", ["units", "center", "time_type", "reference_system",
                                 "reference_plane", "vector_corrections"])
def test_frame_mismatch(key):
    a, b = pair()
    b["metadata"][key] = "wrong"
    with pytest.raises(HorizonsError, match="incompatible_metadata"):
        synchronize(a, b, GRID)


@pytest.mark.parametrize("order", [[0, 2], [0, 0, 2], [2, 1, 0]])
def test_bad_common_grid(order):
    a, b = pair()
    for p in (a, b):
        p["states"] = [p["states"][i] for i in order]
    with pytest.raises(HorizonsError, match="grid"):
        synchronize(a, b, GRID)


def test_decimal_epoch():
    a, b = pair()
    b["states"][0]["jd_tdb"] += "01"
    with pytest.raises(HorizonsError, match="epoch_mismatch"):
        synchronize(a, b, GRID)


def test_known_flyby():
    rows = synchronize(*pair(), GRID)
    assert [D(r["distance_km"]) for r in rows] == [5, 4, 5]
    first = rows[0]
    assert [D(first[f"r{k}_km"]) for k in "xyz"] == [-3, 4, 0]
    assert float(first["relative_speed_km_s"]) == pytest.approx(3/86400)
    assert float(first["radial_speed_km_s"]) == pytest.approx(-1/48000)
    assert float(first["distance_ld"]) == pytest.approx(5/384400)
    assert float(first["distance_au"]) == pytest.approx(5/149597870.7, abs=1e-20)
    result = minima(rows, "1 d")
    assert result["sampled_minimum"]["sample_index"] == 1
    assert result["local_minima"][0]["approach_then_recede"]
    a, b = pair()
    a["states"][1]["position_km"] = b["states"][1]["position_km"]
    assert synchronize(a, b, GRID)[1]["radial_speed_km_s"] is None


def test_between_samples_and_multiple():
    # r=(t,1,0), v=(1,0,0) at t=-1,+1. True minimum 1 is unsampled.
    rows = [{"distance_km": "1.41421356237", "g_km2_s": str(g)} for g in [-1, 1]]
    result = minima(rows, "2 s")
    assert result["sampled_minimum"]["window_limited"]
    assert result["negative_to_positive_g_intervals"] == [[0, 1]]
    assert result["refinement"]["status"] == "refinement_unavailable"
    many = [{"distance_km": str(d), "g_km2_s": "0"} for d in [5, 3, 4, 2, 5]]
    assert [c["index"] for c in minima(many, "1 h")["local_minima"]] == [1, 3]


def test_cad():
    rows = synchronize(*pair(), GRID)
    candidates = minima(rows, "1 d")["local_minima"]
    event = {"jd": "2461042.25", "orbit_id": "older", "dist": "0.001", "dist_min": "0.0009"}
    def check(*events, inferred=True):
        return compare(list(enumerate(events)), inferred, rows, candidates, {})["events"]
    one = check(event)[0]
    assert one["solution"] == "solution_equivalence_not_established"
    assert D(one["sample_minus_cad_seconds"]) == 21600
    assert D(one["sample_minus_cad_km"]) == D("-149593.8707")
    assert check(event, inferred=False)[0]["status"] == "earth_not_established"
    assert check(dict(event, body="Mars"))[0]["status"] == "earth_not_established"
    assert check(dict(event, body="Earth", jd="2461040"))[0]["status"].startswith("outside")
    assert all(e["status"] == "ambiguous" for e in check(event, event))
    req = {"endpoint": "https://ssd-api.jpl.nasa.gov/cad.api", "parameters": [{"name": "body", "value": "Earth"}],
           "final_url": "https://ssd-api.jpl.nasa.gov/cad.api?body=Earth"}
    assert earth_query(req)
    req["final_url"] += "&body=Mars"
    assert not earth_query(req)


def test_archive_replay(archive, monkeypatch):
    data, out, _ = archive
    monkeypatch.setattr(socket, "socket", lambda *a: pytest.fail("network"))
    calls = []
    def acquire(cfg):
        calls.append(cfg)
        req = request_metadata(ENDPOINT + "?" + urlencode(query_for(cfg)))
        return table(cfg == earth_configuration(CFG)), 200, req, "2026-01-01T00:00:00.000000+00:00"
    monkeypatch.setattr(horizons_cache, "request_vectors", acquire)
    analyze = api("analyze_trajectory")["analyze"]
    args = ({}, "001", GRID["start"], GRID["stop"], GRID["step"])
    assert analyze(*args, offline=True)["error"]["reason"] == "missing_offline_cache"
    first = analyze(*args)
    assert first["status"] == "successful", first
    assert calls == [CFG, earth_configuration(CFG)]
    replay = analyze(*args, offline=True)
    assert replay["artifacts"] == first["artifacts"]
    assert replay == analyze(*args, offline=True)
    assert len(calls) == 2
    for item in first["artifacts"].values():
        assert sha256(Path(item["path"]).read_bytes()).hexdigest() == item["sha256"]
    subprocess.run([sys.executable, "manage.py", "analyze-trajectory", "--current",
                    "--designation", "001", "--start", GRID["start"], "--stop", GRID["stop"],
                    "--step", GRID["step"], "--offline"], check=True, cwd=Path(__file__).resolve().parents[1])
    assert json.loads((out / "trajectory_analysis_summary.json").read_bytes()) == replay
    assert analyze(*args, refresh=True)["status"] == "successful"
    assert calls == [CFG, earth_configuration(CFG)] * 2
    history = data / "raw/horizons/vectors-v1/history"
    archived = {sha256(p.read_bytes()).hexdigest() for p in history.rglob("*.json")}
    assert all(s["receipt"]["raw"]["sha256"] in archived for s in first["sources"].values())
    csv = Path(first["artifacts"]["csv"]["path"])
    csv.write_bytes(b"bad")
    assert analyze(*args, offline=True)["error"]["reason"] == "derived_hash_mismatch"
    raw = Path(first["sources"]["earth"]["receipt"]["raw"]["path"])
    assert sha256(raw.read_bytes()).hexdigest() == first["sources"]["earth"]["receipt"]["raw"]["sha256"]
    raw.write_bytes(b"bad")
    assert analyze(*args, offline=True)["error"]["reason"] == "invalid_cache"


def test_noncentral_solar_site():
    data = table(True).replace(b"Start time", b"Center-site name: Observatory\\nStart time")
    with pytest.raises(HorizonsError, match="center_site_mismatch"):
        parse_response(data, "Earth", None)


def test_partial_day_grid_and_shift():
    a, b = pair()
    grid = effective_configuration("2000001", "JD2461041.5", "JD2461041.6", "1 h")["time_selection"]
    for p in (a, b):
        p["states"][1]["jd_tdb"] = "2461041.541666667"
        p["states"][2]["jd_tdb"] = "2461041.583333333"
    assert len(synchronize(a, b, grid)) == 3
    for p in (a, b):
        p["states"][1]["jd_tdb"] = "2461041.541666677"
    with pytest.raises(HorizonsError, match="unexpected_grid"):
        synchronize(a, b, grid)
