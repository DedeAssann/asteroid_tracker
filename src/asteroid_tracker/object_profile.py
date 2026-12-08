"""Scientific interpretation and encounter association without file or network I/O."""

from decimal import localcontext
import math

from .sbdb_identity import designation
from .sbdb_normalization import _decimal

ELEMENTS = {
    "a": "Semi-major axis", "e": "Eccentricity", "i": "Inclination",
    "om": "Longitude of ascending node", "w": "Argument of perihelion",
    "ma": "Mean anomaly", "q": "Perihelion distance", "ad": "Aphelion distance",
    "per": "Orbital period", "n": "Mean motion",
}
CAD_UNITS = {
    "cd": "calendar TDB", "jd": "JD TDB", "dist": "au", "dist_min": "au",
    "dist_max": "au", "v_rel": "km/s", "v_inf": "km/s", "body": None, "orbit_id": None,
}
QUALITY_KEYS = ("data_arc", "n_obs_used", "n_del_obs_used", "n_dop_obs_used",
                "condition_code", "rms", "soln_date", "cov_epoch")
NOTES = (
    "Orbital elements describe an osculating solution at its epoch.",
    "The SBDB solution and historical CAD encounter solution may differ.",
    "Earth MOID is a geometric minimum separation between orbits, with no encounter date or impact probability.",
    "Orbit quality indicators describe the fit and observing history. They do not quantify encounter probabilities.",
    "Physical parameters are SBDB catalogue entries. No model values are substituted for missing entries.",
)


def _number(value):
    number = _decimal(value)
    # JPL reports at most 16 significant digits. Avoid evaluating pathological
    # exponents or strings outside the range needed for this diagnostic.
    if number is not None and abs(number.adjusted()) <= 1000:
        return number
    return None


def _unique_parameter(rows):
    if len(rows) != 1:
        return None, "missing" if not rows else "duplicate_source_parameter"
    row = rows[0]
    value = _number(row["value"])
    if value is not None:
        return value, "available"
    return None, row["availability"] if row["value"] is None else "invalid"


def apsis_diagnostics(elements):
    """Compare two-body geometric identities using decimal arithmetic."""
    axes, a_state = _unique_parameter(elements["a"])
    ecc, e_state = _unique_parameter(elements["e"])
    if ecc is not None:
        if elements["e"][0]["units"] not in (None, "1"):
            return {"status": "incompatible_input_units"}
        if ecc >= 1:
            return {"status": "unbound_orbit"}
    if axes is None or ecc is None:
        return {"status": "unavailable_inputs", "input_availability": {"a": a_state, "e": e_state}}
    unit = elements["a"][0]["units"]
    if unit not in {"au", "km", "m"}:
        return {"status": "incompatible_input_units"}
    if axes <= 0 or ecc < 0:
        return {"status": "invalid_elliptical_domain"}
    with localcontext() as context:
        context.prec = 50
        results = {"status": "calculated", "decimal_precision": context.prec,
                   "residual_convention": "calculated minus reported"}
        for name, formula, computed in (
            ("q", "a * (1 - e)", axes * (1 - ecc)),
            ("ad", "a * (1 + e)", axes * (1 + ecc)),
        ):
            reported, status = _unique_parameter(elements[name])
            residual = None
            if reported is not None:
                if elements[name][0]["units"] != unit:
                    status = "incompatible_reported_units"
                elif reported <= 0:
                    status = "invalid_reported_distance"
                else:
                    status = "compared"
                    residual = str(computed - reported)
            results[name] = {
                "formula": formula, "unit": unit, "derived_value": str(computed),
                "reported_value": str(reported) if reported is not None else None,
                "reported_unit": elements[name][0]["units"] if len(elements[name]) == 1 else None,
                "comparison_status": status, "residual": residual,
            }
    return results


def _source_scalar(value):
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    return value if type(value) in (str, int, float, bool) else None


def _original_parameters(normalized, source):
    """Preserve raw source values alongside validated normalized values."""
    usable = [row for row in (source or []) if isinstance(row, dict) and designation(row.get("name"))]
    return [
        {**row, "source_value": _source_scalar(original.get("value")),
         "source_sigma": _source_scalar(original.get("sigma"))}
        for row, original in zip(normalized or [], usable)
    ]


def cad_encounter(record_number, row):
    values, states = {}, {}
    for name in CAD_UNITS:
        text = designation(row.get(name))
        number = _number(text)
        if name in {"jd", "dist", "dist_min", "dist_max", "v_rel", "v_inf"} and text is not None:
            valid = number is not None and number >= 0
            values[name], states[name] = (text, "available") if valid else (None, "invalid")
        else:
            values[name], states[name] = text, "missing" if text is None else "available"
    return {"source_record": record_number, "values": values, "availability": states}


def make_profile(normalized, raw, encounters, provenance, software):
    orbit = normalized.get("orbit")
    orbit_metadata = orbit or {}
    element_rows = _original_parameters(orbit_metadata.get("elements"), (raw.get("orbit") or {}).get("elements"))
    elements = {name: [row for row in element_rows if row["name"] == name] for name in ELEMENTS}
    frame = None
    # SBDB's primary small-body orbit section documents the IAU76/80 ecliptic.
    # An unrecognized object kind or absent source equinox leaves frame unknown.
    if normalized["identity"].get("kind") in {"an", "au", "cn", "cu"} and orbit_metadata.get("equinox"):
        frame = orbit_metadata["reference_frame"]
    return {
        "schema_version": 1, "software": software,
        "object": normalized["identity"],
        "orbit_solution": None if orbit is None else {
            "orbit_id": orbit.get("orbit_id"), "soln_date": orbit.get("soln_date"),
            "solution_date_time_basis": "JPL Pacific local time",
            "epoch": orbit.get("epoch"), "epoch_unit": "JD TDB",
            "equinox": orbit.get("equinox"), "frame": frame,
            "orbit_class": normalized["identity"].get("orbit_class"),
            "elements": {name: {"meaning": label, "availability": "reported" if elements[name] else "missing",
                                "source_entries": elements[name]} for name, label in ELEMENTS.items()},
            "quality": {name: {"value": orbit.get(name), "units": orbit["metadata_units"].get(name)}
                        for name in QUALITY_KEYS},
            "earth_moid": {"value": orbit.get("moid"), "units": "au"},
        },
        "derived_apsis_checks": apsis_diagnostics(elements),
        "physical_properties": {
            "source": "SBDB catalogue",
            "entries": _original_parameters(normalized.get("physical_parameters"), raw.get("phys_par"))
            if normalized.get("physical_parameters") is not None else None,
            "availability": normalized["availability"]["physical_parameters"],
        },
        "cad_encounters": {
            "association": "exact trimmed primary designation", "count": len(encounters),
            "units": CAD_UNITS, "distance_bounds": "JPL 3-sigma",
            "records": [cad_encounter(number, row) for number, row in encounters],
        },
        "provenance": provenance, "interpretation": list(NOTES),
    }
