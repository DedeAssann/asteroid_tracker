"""Verified lunar ephemerides and sampled distances in the Orbit Explorer."""


from .horizons_cache import get_vectors
from .horizons_request import HorizonsError, earth_configuration, moon_configuration
from .trajectory import synchronize


def portable_receipt(receipt):
    """Keep provenance while omitting the local filesystem path."""
    return {**receipt, "raw": {key: receipt["raw"][key] for key in ("sha256", "size_bytes")}}


def _get(cache, body, configuration, allow_download):
    table, receipt, _ = get_vectors(cache, body, None, configuration, offline=not allow_download)
    if table is None:
        raise HorizonsError("missing_offline_cache", target=body)
    return table, portable_receipt(receipt)


def lunar_samples(moon, earth, configuration, asteroid=None):
    """Pair exact JD TDB epochs using the same metadata checks as encounter analysis."""
    grid = configuration["time_selection"]
    earth_moon = synchronize(moon, earth, grid)
    asteroid_moon = synchronize(asteroid, moon, grid) if asteroid is not None else None
    samples = []
    for i, (state, relative) in enumerate(zip(moon["states"], earth_moon)):
        row = {
            "jd_tdb": state["jd_tdb"],
            "position_km": [state["position_km"][axis] for axis in "xyz"],
            "geocentric_km": [relative[f"r{axis}_km"] for axis in "xyz"],
            "earth_moon_km": relative["distance_km"],
        }
        if asteroid_moon is not None:
            row["asteroid_moon_km"] = asteroid_moon[i]["distance_km"]
        samples.append(row)
    return samples


def acquire_lunar(cache, configuration, tables, allow_download=False, longer=None):
    """Acquire one matched window and optionally an independent Earth/Moon arc."""
    moon_config = moon_configuration(configuration)
    moon, receipt = _get(cache, "Moon", moon_config, allow_download)
    result = {
        "schema": 1,
        "source": receipt,
        "samples": lunar_samples(moon, tables["earth"], moon_config, tables["asteroid"]),
    }
    if longer is not None:
        moon_config = moon_configuration(longer)
        earth, earth_receipt = _get(cache, "Earth", earth_configuration(longer), allow_download)
        moon, moon_receipt = _get(cache, "Moon", moon_config, allow_download)
        result["independent_arc"] = {
            "earth_source": earth_receipt,
            "moon_source": moon_receipt,
            "samples": lunar_samples(moon, earth, moon_config),
        }
    return result
