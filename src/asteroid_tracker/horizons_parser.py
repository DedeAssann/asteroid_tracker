"""Strict parser for JSON-wrapped JPL Horizons vector ephemerides."""

from decimal import Decimal, InvalidOperation
import json
import re

from .horizons_request import API_VERSION, SOURCE, HorizonsError

_NUMBER = r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?"
_EPOCH = re.compile(rf"^({_NUMBER})\s*=\s*(.*?)\s+TDB\s*$")
_POSITION = re.compile(rf"^\s*X\s*=\s*({_NUMBER})\s+Y\s*=\s*({_NUMBER})\s+Z\s*=\s*({_NUMBER})\s*$")
_VELOCITY = re.compile(rf"^\s*VX\s*=\s*({_NUMBER})\s+VY\s*=\s*({_NUMBER})\s+VZ\s*=\s*({_NUMBER})\s*$")


def _line_value(text, label):
    matches = re.findall(rf"(?m)^{re.escape(label)}\s*:\s*(.*?)\s*$", text)
    if len(matches) != 1:
        raise HorizonsError("missing_or_ambiguous_header", field=label)
    return matches[0].strip()


def _clean_target(value):
    match = re.fullmatch(r"(.*?)(?:\s+\{source:\s*(.*?)\})?", value)
    return match.group(1).strip(), match.group(2).strip() if match and match.group(2) else None


def _designation_matches(requested, resolved):
    requested = " ".join(requested.split())
    resolved = " ".join(resolved.split())
    pattern = rf"(?<![A-Za-z0-9]){re.escape(requested)}(?![A-Za-z0-9])"
    return re.search(pattern, resolved, re.IGNORECASE) is not None


def _solution_information(text):
    matches = re.findall(
        r"(?m)^Rec\s*#:\s*([^\s]+).*?Soln\.date:\s*([^\s]+).*?#\s*obs:\s*([^\r\n]+)$", text,
    )
    if len(matches) > 1:
        raise HorizonsError("ambiguous_solution_information")
    if not matches:
        return {"record_number": None, "solution_date": None, "observation_summary": None}
    record, date, observations = matches[0]
    return {"record_number": record, "solution_date": date, "observation_summary": observations.strip()}


def _decimal_text(value, field):
    try:
        number = Decimal(value)
    except InvalidOperation as error:
        raise HorizonsError("invalid_vector_number", field=field, value=value) from error
    if not number.is_finite():
        raise HorizonsError("nonfinite_vector_number", field=field)
    return value


def parse_response(content, requested_designation, requested_spkid):
    """Validate identity, frame and table structure while retaining source digits."""
    try:
        envelope = json.loads(content)
    except (UnicodeDecodeError, ValueError, RecursionError) as error:
        raise HorizonsError("malformed_json_envelope") from error
    if not isinstance(envelope, dict):
        raise HorizonsError("malformed_json_envelope")
    signature = envelope.get("signature")
    if not isinstance(signature, dict):
        raise HorizonsError("malformed_signature")
    if signature.get("source") != SOURCE:
        raise HorizonsError("unexpected_source")
    if signature.get("version") != API_VERSION:
        raise HorizonsError("api_version_mismatch", advertised_version=signature.get("version"))
    if "error" in envelope:
        result = envelope.get("result")
        message = " ".join(value for value in (str(envelope["error"]), result)
                           if isinstance(value, str))
        lowered = message.casefold()
        if "matching small-bodies" in lowered or "multiple major-bodies match" in lowered:
            reason = "ambiguous_target"
        elif "no matches found" in lowered or "no matching record" in lowered:
            reason = "target_not_found"
        else:
            reason = "horizons_service_error"
        raise HorizonsError(reason, service_message=str(envelope["error"]))
    result = envelope.get("result")
    if not isinstance(result, str):
        raise HorizonsError("missing_text_ephemeris")
    if result.count("$$SOE") != 1 or result.count("$$EOE") != 1:
        raise HorizonsError("missing_or_ambiguous_ephemeris_markers")
    before, remainder = result.split("$$SOE", 1)
    table, after = remainder.split("$$EOE", 1)
    if "$$SOE" in after or "$$EOE" in before:
        raise HorizonsError("ambiguous_ephemeris_markers")

    target_text, target_source = _clean_target(_line_value(before, "Target body name"))
    center_text, center_source = _clean_target(_line_value(before, "Center body name"))
    if requested_spkid is None:
        if requested_designation == "Moon":
            if target_text != "Moon (301)":
                raise HorizonsError("moon_identity_mismatch", resolved_target=target_text)
        elif requested_designation != "Earth" or target_text != "Earth (399)":
            raise HorizonsError("earth_geocenter_mismatch", resolved_target=target_text)
    elif not _designation_matches(requested_designation, target_text):
        raise HorizonsError("target_identity_mismatch", resolved_target=target_text)
    if re.search(r"(?m)^Center-site name\s*:", before):
        if _line_value(before, "Center-site name") != "BODY CENTER":
            raise HorizonsError("center_site_mismatch")
    if center_text != "Sun (10)":
        raise HorizonsError("center_mismatch", returned=center_text)
    if _line_value(before, "Output units") != "KM-S":
        raise HorizonsError("unit_mismatch")
    if _line_value(before, "Output type") != "GEOMETRIC cartesian states":
        raise HorizonsError("correction_mismatch")
    if not _line_value(before, "Output format").startswith("2 (position and velocity"):
        raise HorizonsError("vector_table_mismatch")
    if _line_value(before, "Reference frame") != "Ecliptic of J2000.0":
        raise HorizonsError("reference_frame_mismatch")
    for label in ("Start time", "Stop  time"):
        if not _line_value(before, label).endswith(" TDB"):
            raise HorizonsError("time_scale_mismatch", field=label)
    if "Geometric state vectors have NO corrections or aberrations applied." not in after:
        raise HorizonsError("correction_metadata_missing")

    lines = [line.rstrip() for line in table.splitlines() if line.strip()]
    if not lines or len(lines) % 3:
        raise HorizonsError("truncated_vector_table")
    states, prior = [], None
    for index in range(0, len(lines), 3):
        epoch_match = _EPOCH.fullmatch(lines[index].strip())
        position_match = _POSITION.fullmatch(lines[index + 1])
        velocity_match = _VELOCITY.fullmatch(lines[index + 2])
        if not epoch_match or not position_match or not velocity_match:
            raise HorizonsError("malformed_vector_row", row=index // 3 + 1)
        jd = _decimal_text(epoch_match.group(1), "jd_tdb")
        jd_number = Decimal(jd)
        if prior is not None and jd_number <= prior:
            raise HorizonsError("non_increasing_epochs", row=index // 3 + 1)
        prior = jd_number
        values = [*_POSITION.fullmatch(lines[index + 1]).groups(), *_VELOCITY.fullmatch(lines[index + 2]).groups()]
        values = [_decimal_text(value, field) for value, field in zip(values, ("x", "y", "z", "vx", "vy", "vz"))]
        states.append({
            "jd_tdb": jd, "calendar_tdb": epoch_match.group(2).strip(),
            "position_km": dict(zip(("x", "y", "z"), values[:3])),
            "velocity_km_s": dict(zip(("vx", "vy", "vz"), values[3:])),
        })

    solution = _solution_information(before)
    if requested_spkid is None:
        identity = {
            "horizons_command": "301" if requested_designation == "Moon" else "399",
            "horizons_resolved_target": target_text,
            "horizons_target_source": target_source,
            "verification": "exact_moon_center_301" if requested_designation == "Moon" else "exact_earth_geocenter_399",
        }
    else:
        identity = {
            "requested_designation": requested_designation, "requested_sbdb_spkid": requested_spkid,
            "horizons_command": f"DES={requested_spkid};", "horizons_resolved_target": target_text,
            "horizons_target_source": target_source,
            "verification": "unique_spkid_query_and_exact_designation_in_resolved_target",
        }
    return {
        "api_signature": {"source": signature["source"], "version": signature["version"]},
        "identity": identity, "orbit_solution_information": solution,
        "metadata": {
            "center": "Sun (10)", "center_source": center_source,
            "reference_plane": "Ecliptic of J2000.0", "reference_system": "ICRF",
            "units": {"position": "km", "velocity": "km/s", "epoch": "JD TDB"},
            "vector_corrections": "NONE", "vector_kind": "geometric",
            "table_format": "2 (position and velocity)", "time_type": "TDB",
            "start_returned": _line_value(before, "Start time"),
            "stop_returned": _line_value(before, "Stop  time"),
            "step_returned": _line_value(before, "Step-size"),
        },
        "states": states,
    }
