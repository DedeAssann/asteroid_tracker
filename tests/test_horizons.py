import json
from decimal import Decimal
from urllib.parse import parse_qs, urlsplit

import pytest

from asteroid_tracker import horizons_cache
from asteroid_tracker.horizons_diagnostics import MU_SUN_KM3_S2, diagnostics
from asteroid_tracker.horizons_parser import parse_response
from asteroid_tracker.horizons_request import (
    ENDPOINT, HorizonsError, effective_configuration, query_for, request_metadata, validate_selection,
)
from asteroid_tracker.provenance import sha256_bytes


def response_bytes(*, designation="001", x="1.000000000000000E+08", jd="2461041.500000000",
                   frame="Ecliptic of J2000.0", units="KM-S", target=None):
    target = target or f"{designation} Synthetic asteroid (A000 AA) {{source: JPL#1}}"
    result = f"""JPL/HORIZONS
Target body name: {target}
Center body name: Sun (10)                     {{source: DE441}}
Start time      : A.D. 2026-Jan-01 00:00:00.0000 TDB
Stop  time      : A.D. 2026-Jan-02 00:00:00.0000 TDB
Step-size       : 1440 minutes
Center geodetic : 0.0, 0.0, 0.0
Center cylindric: 0.0, 0.0, 0.0
Center radii    : 695700.0, 695700.0, 695700.0 km
Output units    : {units}
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
Reference frame : {frame}
Rec #: 1     Soln.date: 2026-Jan-01_00:00:00   # obs: 123 (2000-2025)
$$SOE
{jd} = A.D. 2026-Jan-01 00:00:00.0000 TDB
 X = {x} Y = 2.000000000000000E+08 Z = 3.000000000000000E+07
 VX= -1.000000000000000E+01 VY= 2.000000000000000E+01 VZ= 3.000000000000000E+00
$$EOE
Geometric state vectors have NO corrections or aberrations applied.
"""
    return json.dumps({"signature": {"version": "1.2", "source": "NASA/JPL Horizons API"},
                       "result": result}, separators=(",", ":")).encode()


def test_query_is_explicit_and_encodes_small_body_command():
    configuration = effective_configuration("2000001", "JD2461041.5", "JD2461043.5", "12 h")
    query = query_for(configuration)
    assert query["COMMAND"] == "'DES=2000001;'"
    assert query["EPHEM_TYPE"] == "'VECTORS'"
    assert query["VEC_TABLE"] == "'2'"
    assert query["VEC_CORR"] == "'NONE'"
    metadata = request_metadata(ENDPOINT + "?" + __import__("urllib.parse").parse.urlencode(query))
    assert "%3B" in metadata["final_url"]
    assert parse_qs(urlsplit(metadata["final_url"]).query)["COMMAND"] == ["'DES=2000001;'"]


def test_tdb_time_validation_and_size_limits():
    selected = validate_selection("JD2461041.500000000", "JD2461042.5", "1 h")
    assert selected["time_type"] == "TDB"
    assert selected["start"] == "JD2461041.500000000"
    with pytest.raises(HorizonsError, match="mixed_time_representations"):
        validate_selection("JD2461041.5", "2026-01-02", "1 d")
    with pytest.raises(HorizonsError, match="ambiguous_tdb_time_zone"):
        validate_selection("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z", "1 d")
    with pytest.raises(HorizonsError, match="requested_output_too_large"):
        validate_selection("2026-01-01", "2026-02-01", "1 m")


def test_strict_parser_preserves_digits_and_metadata():
    parsed = parse_response(response_bytes(), "001", "2000001")
    state = parsed["states"][0]
    assert state["jd_tdb"] == "2461041.500000000"
    assert state["position_km"]["x"] == "1.000000000000000E+08"
    assert state["velocity_km_s"]["vz"] == "3.000000000000000E+00"
    assert parsed["metadata"]["time_type"] == "TDB"
    assert parsed["metadata"]["vector_kind"] == "geometric"
    assert parsed["identity"]["requested_sbdb_spkid"] == "2000001"
    assert parsed["orbit_solution_information"]["solution_date"] == "2026-Jan-01_00:00:00"


@pytest.mark.parametrize("content,reason", [
    (response_bytes(target="999 Wrong object"), "target_identity_mismatch"),
    (response_bytes(frame="ICRF"), "reference_frame_mismatch"),
    (response_bytes(units="AU-D"), "unit_mismatch"),
    (response_bytes().replace(b"$$EOE", b""), "missing_or_ambiguous_ephemeris_markers"),
    (response_bytes().replace(b" VX=", b" BAD="), "malformed_vector_row"),
])
def test_parser_rejects_mismatch_and_truncation(content, reason):
    with pytest.raises(HorizonsError) as caught:
        parse_response(content, "001", "2000001")
    assert caught.value.reason == reason


@pytest.mark.parametrize("message,reason", [
    ("Matching small-bodies: 2", "ambiguous_target"),
    ("No matches found", "target_not_found"),
])
def test_service_target_failures(message, reason):
    content = json.dumps({"signature": {"version": "1.2", "source": "NASA/JPL Horizons API"},
                          "error": message}).encode()
    with pytest.raises(HorizonsError) as caught:
        parse_response(content, "001", "2000001")
    assert caught.value.reason == reason


def test_diagnostics_against_independent_axis_example():
    state = {"position_km": {"x": "100000000", "y": "0", "z": "0"},
             "velocity_km_s": {"vx": "0", "vy": "30", "vz": "0"}}
    result = diagnostics(state)
    assert Decimal(result["radius_km"]) == Decimal("100000000")
    assert Decimal(result["speed_km_s"]) == Decimal("30")
    assert Decimal(result["specific_angular_momentum_km2_s"]["z"]) == Decimal("3000000000")
    expected = Decimal("450") - MU_SUN_KM3_S2 / Decimal("100000000")
    assert Decimal(result["specific_two_body_energy_km2_s2"]) == expected


def test_cache_is_query_aware_repeatable_and_refreshes_with_history(tmp_path, monkeypatch):
    first, second = response_bytes(), response_bytes(x="1.100000000000000E+08")
    calls = []

    def acquire(configuration):
        calls.append(configuration)
        content = first if len(calls) == 1 else second
        query = query_for(configuration)
        url = ENDPOINT + "?" + __import__("urllib.parse").parse.urlencode(query)
        return content, 200, request_metadata(url), f"2026-01-0{len(calls)}T00:00:00.000000+00:00"

    monkeypatch.setattr(horizons_cache, "request_vectors", acquire)
    config = effective_configuration("2000001")
    parsed, receipt, status = horizons_cache.get_vectors(tmp_path, "001", "2000001", config)
    assert status == "new_acquisition" and receipt["raw"]["sha256"] == sha256_bytes(first)
    again, _, status = horizons_cache.get_vectors(tmp_path, "001", "2000001", config)
    assert status == "cache_hit" and again == parsed and len(calls) == 1
    refreshed, new_receipt, status = horizons_cache.get_vectors(
        tmp_path, "001", "2000001", config, refresh=True,
    )
    assert status == "new_acquisition" and refreshed != parsed
    assert new_receipt["raw"]["sha256"] == sha256_bytes(second)
    history = [path for path in (tmp_path / "vectors-v1" / "history").rglob("*.json")
               if not path.name.endswith(f".{horizons_cache.KIND}.json")]
    assert len(history) == 1 and history[0].read_bytes() == first
    other = effective_configuration("2000001", step="12 h")
    assert horizons_cache.cache_location(tmp_path, other) != horizons_cache.cache_location(tmp_path, config)


def test_offline_never_calls_network_and_detects_hash_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(horizons_cache, "request_vectors",
                        lambda configuration: pytest.fail("network must remain blocked"))
    config = effective_configuration("2000001")
    parsed, receipt, status = horizons_cache.get_vectors(
        tmp_path, "001", "2000001", config, offline=True,
    )
    assert (parsed, receipt, status) == (None, None, "missing_offline_cache")

    def acquire(configuration):
        query = query_for(configuration)
        url = ENDPOINT + "?" + __import__("urllib.parse").parse.urlencode(query)
        return response_bytes(), 200, request_metadata(url), "2026-01-01T00:00:00.000000+00:00"

    monkeypatch.setattr(horizons_cache, "request_vectors", acquire)
    horizons_cache.get_vectors(tmp_path, "001", "2000001", config)
    path = horizons_cache.cache_location(tmp_path, config)
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(HorizonsError) as caught:
        horizons_cache.get_vectors(tmp_path, "001", "2000001", config, offline=True)
    assert caught.value.reason == "invalid_cache"
