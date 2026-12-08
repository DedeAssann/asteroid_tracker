"""Conservative identity resolution for individual JPL SBDB responses."""

import json
import re

API_VERSION = "1.3"
SOURCE = "NASA/JPL Small-Body Database (SBDB) API"


class SBDBError(ValueError):
    """Failure with a stable machine-readable reason."""

    def __init__(self, reason, **details):
        super().__init__(reason)
        self.reason = reason
        self.details = details


def designation(value):
    """Preserve catalog text without numeric coercion or alias matching."""
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    if trimmed.casefold() in {"", "na", "n/a", "nan", "none", "null"}:
        return None
    return trimmed


def resolve_response(requested, content, http_status=200, *, preserve_decimals=False):
    """Return the raw parsed object and an explicit resolution decision."""
    try:
        payload = json.loads(content, parse_float=str if preserve_decimals else None)
    except (ValueError, RecursionError) as error:
        raise SBDBError("malformed_payload") from error
    signature = payload.get("signature") if isinstance(payload, dict) else None
    if not isinstance(signature, dict):
        raise SBDBError("malformed_signature")
    if signature.get("version") != API_VERSION:
        raise SBDBError("api_version_mismatch", advertised_version=(
            signature["version"] if isinstance(signature.get("version"), str) else None))
    if signature.get("source") != SOURCE:
        raise SBDBError("unexpected_source")

    code = str(payload.get("code", http_status))
    message = payload.get("message")
    if http_status == 300 or code == "300" or "list" in payload:
        candidates = payload.get("list")
        if not isinstance(candidates, list) or not candidates or "object" in payload:
            raise SBDBError("malformed_candidate_list")
        names = [designation(row.get("pdes")) if isinstance(row, dict) else None for row in candidates]
        if None in names:
            raise SBDBError("malformed_candidate_list")
        return payload, {"status": "ambiguous", "candidate_designations": names}
    if "object" not in payload and isinstance(message, str) and (
        "not found" in message.casefold() or "no matching object" in message.casefold()
    ) and code in {"200", "404"}:
        return payload, {"status": "not_found"}

    obj = payload.get("object")
    if code != "200" or http_status != 200 or not isinstance(obj, dict) or message is not None:
        raise SBDBError("malformed_payload")
    returned = designation(obj.get("des"))
    spkid = obj.get("spkid")
    if returned is None or not isinstance(spkid, str) or not re.fullmatch(r"[0-9]+", spkid):
        raise SBDBError("malformed_object_identity")
    identity = {"des": returned, "spkid": spkid}
    if returned != requested:
        return payload, {"status": "identity_mismatch", "returned_identifiers": identity}
    if payload.get("orbit") is not None and not isinstance(payload["orbit"], dict):
        raise SBDBError("malformed_orbit")
    if payload.get("phys_par") is not None and not isinstance(payload["phys_par"], list):
        raise SBDBError("malformed_physical_parameters")
    return payload, {"status": "verified", "rule": "exact_trimmed_primary_designation",
                     "returned_identifiers": identity}
