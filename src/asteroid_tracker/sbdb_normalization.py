"""Normalize source values while retaining their precision, names and units."""

from decimal import Decimal, InvalidOperation
import re

from .sbdb_identity import designation

TEXT_PHYSICAL_FIELDS = {"spec_B", "spec_T", "extent"}
POSITIVE_PHYSICAL_FIELDS = {"diameter", "rot_per", "density", "GM"}
ORBIT_TEXT_FIELDS = (
    "orbit_id", "source", "producer", "soln_date", "first_obs", "last_obs",
    "equinox", "cd_epoch", "not_valid_before", "not_valid_after", "pe_used", "sb_used",
)
ORBIT_NUMBER_FIELDS = {
    "epoch": "JD TDB", "cov_epoch": "JD TDB", "moid": "au", "moid_jup": "au",
    "data_arc": "d", "condition_code": None, "rms": None, "n_obs_used": None,
    "n_del_obs_used": None, "n_dop_obs_used": None, "t_jup": None,
}


def _decimal(value):
    if type(value) not in (str, int, float):
        return None
    text = str(value).strip()
    if not re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", text):
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _value(value, *, name=None, physical=False, uncertainty=False):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None, "missing"
    if physical and not uncertainty and name in TEXT_PHYSICAL_FIELDS:
        if isinstance(value, str) and designation(value):
            return value, "available"
        return None, "invalid"
    number = _decimal(value)
    if (
        number is None
        or (uncertainty and number < 0)
        or (physical and not uncertainty and name in POSITIVE_PHYSICAL_FIELDS and number <= 0)
        or (physical and not uncertainty and name == "albedo" and number < 0)
    ):
        return None, "invalid"
    # Preserve the source's full-precision text instead of rounding to float.
    return str(value).strip(), "available"


def _parameters(rows, *, physical=False):
    if not isinstance(rows, list):
        return None, {"status": "missing" if rows is None else "invalid",
                      "available_values": 0, "missing_values": 0, "invalid_values": 0,
                      "invalid_rows": 0}
    parameters = []
    counts = {"available_values": 0, "missing_values": 0, "invalid_values": 0, "invalid_rows": 0}
    for row in rows:
        name = designation(row.get("name")) if isinstance(row, dict) else None
        if name is None:
            counts["invalid_rows"] += 1
            continue
        value, state = _value(row.get("value"), name=name, physical=physical)
        sigma, sigma_state = _value(row.get("sigma"), uncertainty=True)
        counts[state + "_values"] += 1
        parameters.append({
            "name": name, "value": value, "sigma": sigma,
            "availability": state, "sigma_availability": sigma_state,
            **{key: designation(row.get(key)) for key in ("units", "title", "label", "ref", "notes", "desc")},
        })
    if not rows:
        status = "missing"
    elif counts["available_values"] == len(rows):
        status = "available"
    elif counts["available_values"]:
        status = "partial"
    elif counts["invalid_values"] or counts["invalid_rows"]:
        status = "invalid"
    else:
        status = "missing"
    return parameters if rows else None, {"status": status, **counts}


def normalize_object(payload, selection, receipt):
    """Report one identity and its SBDB snapshot, independent of cache-hit status."""
    obj = payload["object"]
    source_orbit = payload.get("orbit")
    orbit_data = source_orbit or {}
    elements, element_counts = _parameters(orbit_data.get("elements"))
    physical, physical_counts = _parameters(payload.get("phys_par"), physical=True)
    metadata = {key: designation(orbit_data.get(key)) for key in ORBIT_TEXT_FIELDS}
    for key in ORBIT_NUMBER_FIELDS:
        metadata[key], _ = _value(orbit_data.get(key))
    orbit_class = obj.get("orbit_class")
    return {
        "cad": selection,
        "identity": {
            **receipt["identity_resolution"]["returned_identifiers"],
            **{key: designation(obj.get(key)) for key in ("fullname", "shortname", "kind", "prefix")},
            "neo": obj.get("neo") if type(obj.get("neo")) is bool else None,
            "orbit_class": {key: designation(orbit_class.get(key)) for key in ("name", "code")}
            if isinstance(orbit_class, dict) else None,
        },
        "orbit": None if source_orbit is None else {
            **metadata,
            "reference_frame": {
                "center": "Sun", "plane": "ecliptic", "system": "IAU76/80",
                "equinox": metadata["equinox"],
            },
            "metadata_units": ORBIT_NUMBER_FIELDS,
            "elements": elements,
        },
        "physical_parameters": physical,
        "availability": {
            "orbit": "available" if any(value is not None for value in metadata.values()) or elements
            else "missing",
            "orbit_epoch": metadata["epoch"] is not None,
            "reference_equinox": metadata["equinox"] is not None,
            "orbit_elements": element_counts,
            "physical_parameters": physical_counts,
        },
        "sbdb_acquisition": receipt,
    }
