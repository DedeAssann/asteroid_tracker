"""Offline analytic checks and a synthetic archive for browser validation."""

from copy import deepcopy
from decimal import Decimal
import json
import re
from urllib.parse import urlencode

import pytest

from asteroid_tracker import horizons_cache
from asteroid_tracker.horizons_parser import parse_response
from asteroid_tracker.horizons_request import (
    ENDPOINT, HorizonsError, earth_configuration, moon_configuration, query_for, request_metadata,
)
from asteroid_tracker.lunar import lunar_samples
from test_object_profiles import api, archive
from test_trajectory import CFG, GRID, pair, table


def moon_bytes():
    raw = table(True).decode().replace("Earth (399)", "Moon (301)")
    return raw.encode()


@pytest.mark.parametrize("target", ["Earth (399)", "Earth-Moon Barycenter (3)", "Moon (399)"])
def test_moon_identity_rejects_other_centers(target):
    raw = moon_bytes().replace(b"Moon (301)", target.encode())
    with pytest.raises(HorizonsError, match="moon_identity_mismatch"):
        parse_response(raw, "Moon", None)


def test_lunar_request_and_analytical_distances(tmp_path):
    configuration = moon_configuration(CFG)
    assert query_for(configuration) == dict(query_for(CFG), COMMAND="'301'")
    assert horizons_cache.cache_location(tmp_path, configuration) != horizons_cache.cache_location(
        tmp_path, earth_configuration(CFG))
    moon = parse_response(moon_bytes(), "Moon", None)
    assert moon["identity"]["horizons_command"] == "301"
    asteroid, earth = pair()
    for state in moon["states"]:
        # Relative Moon vector (0, 0, 12) and middle asteroid (0, 4, 0).
        state["position_km"]["z"] = "62"
    rows = lunar_samples(moon, earth, configuration, asteroid)
    assert rows[1]["geocentric_km"] == ["0", "0", "12"]
    assert Decimal(rows[1]["earth_moon_km"]) == 12
    assert float(rows[1]["asteroid_moon_km"]) == pytest.approx(160 ** 0.5)
    # First sample adds the 3 km x-offset, making a 5–12–13 triangle.
    assert Decimal(rows[0]["asteroid_moon_km"]) == 13


@pytest.mark.parametrize(("damage", "reason"), [
    ("epoch", "epoch_mismatch"), ("length", "incomplete_grid"),
    ("units", "incompatible_metadata"), ("reference_plane", "incompatible_metadata"),
    ("vector_corrections", "incompatible_metadata"),
])
def test_bad_lunar_grid(damage, reason):
    asteroid, earth = pair()
    moon = deepcopy(earth)
    if damage == "epoch":
        moon["states"][1]["jd_tdb"] += "01"
    elif damage == "length":
        moon["states"].pop()
    else:
        moon["metadata"][damage] = "incorrect"
    with pytest.raises(HorizonsError, match=reason):
        lunar_samples(moon, earth, moon_configuration(CFG), asteroid)


def test_lunar_export_offline_and_catalogued(archive, monkeypatch, tmp_path):
    data, _, _ = archive
    requests = []

    def acquire(config):
        command = config["target"]["command"]
        requests.append(command)
        if command == "301":
            payload = moon_bytes()
            for position in (b"385300 Y = -80000 Z = 60000", b"363000 Y = 90000 Z = 75000", b"300000 Y = 225000 Z = 83000"):
                payload = payload.replace(b"100 Y = 10 Z = 50", position, 1)
        elif command == "399":
            payload = table(True)
        else:
            payload = table().replace(b"97 Y = 14 Z = 50", b"-380000 Y = -60000 Z = -120000")
            payload = payload.replace(b"100 Y = 14 Z = 50", b"-180000 Y = 50000 Z = 30000")
            payload = payload.replace(b"103 Y = 14 Z = 50", b"60000 Y = 140000 Z = 180000")
        # Put the mocked encounter near 1 au so the Sun stays outside the
        # comparison view. Translation leaves all analytic distances unchanged.
        payload = re.sub(rb" X = (-?\d+)(?= Y =)",
                         lambda match: b" X = " + str(int(match[1]) + 149597870).encode(),
                         payload)
        if config["time_selection"]["step"] == "2 d":
            payload = re.sub(rb"2461042\.500000000[^\\]*\\n X = [^\\]*\\n VX= [^\\]*\\n", b"", payload)
        metadata = request_metadata(ENDPOINT + "?" + urlencode(query_for(config)))
        return payload, 200, metadata, "2026-01-01T00:00:00.000000+00:00"

    monkeypatch.setattr(horizons_cache, "request_vectors", acquire)
    report = api("analyze_trajectory")["analyze"]({}, "001", GRID["start"], GRID["stop"], GRID["step"])
    assert report["status"] == "successful"
    export = api("export_orbit")["export"]
    path = tmp_path / "orbit.json"
    assert export({}, path)
    assert "lunar" not in json.loads(path.read_bytes())
    original = path.read_bytes()
    with pytest.raises(HorizonsError, match="missing_offline_cache"):
        export({}, path, with_moon=True)
    assert path.read_bytes() == original
    digest = export({}, path, fetch_moon=True,
                    lunar_window=("2026-01-01", "2026-01-03", "2 d"))
    assert requests == ["DES=2000001;", "399", "301", "399", "301"]
    monkeypatch.setattr(horizons_cache, "request_vectors", lambda *_: pytest.fail("unexpected network"))
    assert export({}, path, with_moon=True,
                  lunar_window=("2026-01-01", "2026-01-03", "2 d")) == digest
    document = json.loads(path.read_bytes())
    lunar = document["lunar"]
    assert lunar["schema"] == 1
    assert lunar["source"]["raw"]["sha256"]
    assert lunar["independent_arc"]["earth_source"]["resolved_identity"]["horizons_command"] == "399"
    assert len(lunar["samples"]) == 3
    assert len(lunar["independent_arc"]["samples"]) == 2
    assert lunar["samples"][0]["jd_tdb"] == document["samples"][0]["jd_tdb"]
    public = tmp_path / "public"
    api("catalogue_orbits")["catalogue"]([path], public)
    assert json.loads((public / "catalogue.json").read_bytes())["entries"][0]["features"]["lunar"]
    cache = horizons_cache.cache_location(data / "raw" / "horizons", moon_configuration(CFG))
    cache.write_bytes(b"corrupt")
    with pytest.raises(HorizonsError, match="invalid_cache"):
        export({}, path, with_moon=True)
