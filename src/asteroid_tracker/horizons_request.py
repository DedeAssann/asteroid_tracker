"""Validated, explicit requests to the documented JPL Horizons API."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

ENDPOINT = "https://ssd.jpl.nasa.gov/api/horizons.api"
SOURCE = "NASA/JPL Horizons API"
# The public API currently advertises 1.2 in its JSON signature.  The web
# documentation has its own, independently versioned 1.3 change log.
API_VERSION = "1.2"
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
MAX_POINTS = 1000
MAX_SPAN_DAYS = Decimal("366")
DEFAULT_START = "2026-01-01 00:00:00"
DEFAULT_STOP = "2026-01-08 00:00:00"
DEFAULT_STEP = "1 d"

_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
_STEP = re.compile(r"([1-9][0-9]*)\s*(d|h|m)", re.IGNORECASE)
_SPKID = re.compile(r"[0-9]+")


class HorizonsError(ValueError):
    """Failure with a stable machine-readable reason."""

    def __init__(self, reason, **details):
        super().__init__(reason)
        self.reason = reason
        self.details = details


@dataclass(frozen=True)
class TimeValue:
    text: str
    kind: str
    comparable: Decimal


def _calendar_seconds(value):
    try:
        parsed = datetime.fromisoformat(value.replace("T", " "))
    except ValueError as error:
        raise HorizonsError("invalid_tdb_time", value=value) from error
    if parsed.tzinfo is not None:
        raise HorizonsError("ambiguous_tdb_time_zone", value=value)
    if parsed.year < 1800 or parsed.year > 2200:
        raise HorizonsError("time_out_of_supported_range", value=value)
    fraction = (".%06d" % parsed.microsecond).rstrip("0") if parsed.microsecond else ""
    text = parsed.strftime("%Y-%m-%d %H:%M:%S") + fraction
    origin = datetime(1800, 1, 1)
    delta = parsed - origin
    seconds = Decimal(delta.days * 86400 + delta.seconds) + Decimal(parsed.microsecond) / Decimal(1_000_000)
    return TimeValue(text=text, kind="calendar_tdb", comparable=seconds)


def normalize_time(value):
    """Normalize an explicit TDB calendar timestamp or a ``JD<number>`` value."""
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise HorizonsError("invalid_tdb_time", value=value)
    if value.upper().startswith("JD"):
        number = value[2:].strip()
        if not _NUMBER.fullmatch(number):
            raise HorizonsError("invalid_jd_tdb", value=value)
        try:
            jd = Decimal(number)
        except InvalidOperation as error:
            raise HorizonsError("invalid_jd_tdb", value=value) from error
        if not Decimal("2300000") <= jd <= Decimal("2600000"):
            raise HorizonsError("jd_tdb_out_of_supported_range", value=value)
        return TimeValue(text="JD" + number, kind="jd_tdb", comparable=jd * Decimal(86400))
    return _calendar_seconds(value)


def normalize_step(value):
    if not isinstance(value, str):
        raise HorizonsError("invalid_step", value=value)
    match = _STEP.fullmatch(value.strip())
    if not match:
        raise HorizonsError("invalid_step", value=value)
    count, unit = int(match.group(1)), match.group(2).lower()
    seconds = Decimal(count) * {"d": Decimal(86400), "h": Decimal(3600), "m": Decimal(60)}[unit]
    return f"{count} {unit}", seconds


def validate_selection(start, stop, step):
    start_value, stop_value = normalize_time(start), normalize_time(stop)
    if start_value.kind != stop_value.kind:
        raise HorizonsError("mixed_time_representations")
    step_text, step_seconds = normalize_step(step)
    span = stop_value.comparable - start_value.comparable
    if span <= 0:
        raise HorizonsError("invalid_time_interval")
    if span > MAX_SPAN_DAYS * Decimal(86400):
        raise HorizonsError("time_interval_too_large", maximum_days=str(MAX_SPAN_DAYS))
    points = int(span // step_seconds) + 1
    if points > MAX_POINTS:
        raise HorizonsError("requested_output_too_large", estimated_points=points, maximum=MAX_POINTS)
    return {
        "start": start_value.text, "stop": stop_value.text, "step": step_text,
        "time_type": "TDB", "estimated_maximum_points": points,
    }


def effective_configuration(spkid, start=DEFAULT_START, stop=DEFAULT_STOP, step=DEFAULT_STEP):
    if not isinstance(spkid, str) or _SPKID.fullmatch(spkid) is None:
        raise HorizonsError("invalid_spkid", spkid=spkid)
    selection = validate_selection(start, stop, step)
    return {
        "target": {"lookup": "DES", "spkid": spkid, "command": f"DES={spkid};"},
        "center": "500@10", "ephemeris_type": "VECTORS", "make_ephemeris": True,
        "reference_plane": "ECLIPTIC", "reference_system": "ICRF", "output_units": "KM-S",
        "time_type": "TDB", "vector_corrections": "NONE", "vector_table": "2",
        "vector_labels": True, "vector_delta_t": False, "csv_format": False,
        "calendar_type": "GREGORIAN", "time_digits": "FRACSEC", "object_data": True,
        "time_selection": selection,
    }


EARTH = {"lookup": "major_body", "command": "399"}
MOON = {"lookup": "major_body", "command": "301"}
MAJOR_BODIES = {"Earth": EARTH, "Moon": MOON}


def moon_configuration(configuration):
    """Reuse the exact grid and frame options for the lunar center."""
    return {**configuration, "target": MOON.copy()}


def earth_configuration(configuration):
    """Retain every grid and frame option, changing only the target."""
    return {**configuration, "target": EARTH.copy()}


def query_for(configuration):
    time = configuration["time_selection"]
    return {
        "format": "json", "COMMAND": "'" + configuration["target"]["command"] + "'",
        "OBJ_DATA": "'YES'", "MAKE_EPHEM": "'YES'", "EPHEM_TYPE": "'VECTORS'",
        "CENTER": "'500@10'", "START_TIME": "'" + time["start"] + "'",
        "STOP_TIME": "'" + time["stop"] + "'", "STEP_SIZE": "'" + time["step"] + "'",
        "TIME_TYPE": "'TDB'", "REF_PLANE": "'ECLIPTIC'", "REF_SYSTEM": "'ICRF'",
        "OUT_UNITS": "'KM-S'", "VEC_CORR": "'NONE'", "VEC_TABLE": "'2'",
        "VEC_LABELS": "'YES'", "VEC_DELTA_T": "'NO'", "CSV_FORMAT": "'NO'",
        "CAL_TYPE": "'GREGORIAN'", "TIME_DIGITS": "'FRACSEC'",
    }


def request_metadata(url):
    parts = urlsplit(url)
    allowed = set(query_for(effective_configuration("1")))
    pairs = [(key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True) if key in allowed]
    endpoint = urlunsplit((parts.scheme, parts.netloc.rsplit("@", 1)[-1], parts.path, "", ""))
    return {
        "endpoint": endpoint, "final_url": endpoint + "?" + urlencode(pairs),
        "sanitized_url": endpoint + "?" + urlencode(pairs),
        "parameters": [{"name": key, "value": value} for key, value in pairs],
    }


def request_matches(request, configuration):
    if not isinstance(request, dict) or not isinstance(request.get("final_url"), str):
        return False
    expected = query_for(configuration)
    pairs = request.get("parameters")
    return (
        request["final_url"].startswith(ENDPOINT + "?")
        and request == request_metadata(request["final_url"])
        and isinstance(pairs, list) and len(pairs) == len(expected)
        and {pair["name"]: pair["value"] for pair in pairs} == expected
    )


def configuration_key(configuration):
    encoded = json.dumps(configuration, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    from .provenance import sha256_bytes
    return sha256_bytes(encoded)


