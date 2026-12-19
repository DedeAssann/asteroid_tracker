"""Query-aware, historical cache for exact JPL Horizons response bytes."""

from contextlib import nullcontext
from pathlib import Path

from .horizons_client import request_vectors
from .horizons_parser import parse_response
from .horizons_request import (
    API_VERSION, MAJOR_BODIES, MAX_RESPONSE_BYTES, SOURCE, HorizonsError,
    configuration_key, request_matches,
)
from .paths import child_path
from .provenance import (
    SCHEMA_VERSION, artifact_record, artifact_writer, has_artifact_receipt,
    publish_artifact, read_receipt, recover_receipt, sha256_bytes, valid_utc_timestamp,
)

KIND = "horizons-vector-acquisition"
NAMESPACE = "vectors-v1"


def _raw_without_path(raw):
    return {key: raw[key] for key in ("sha256", "size_bytes")}


def _receipt_validator(configuration, designation, spkid):
    def validate(receipt):
        raw = receipt.get("raw") if isinstance(receipt, dict) else None
        return (
            isinstance(receipt, dict)
            and receipt.get("schema_version") == SCHEMA_VERSION
            and receipt.get("kind") == KIND and receipt.get("source") == SOURCE
            and receipt.get("api_version") == API_VERSION
            and receipt.get("download_status") == "new_acquisition"
            and valid_utc_timestamp(receipt.get("acquired_at_utc"))
            and receipt.get("requested_identity") == {"designation": designation, "spkid": spkid}
            and receipt.get("effective_configuration") == configuration
            and request_matches(receipt.get("request"), configuration)
            and isinstance(receipt.get("resolved_identity"), dict)
            and receipt["resolved_identity"].get("requested_sbdb_spkid") == spkid
            and isinstance(receipt.get("orbit_solution_information"), dict)
            and isinstance(raw, dict)
        )
    return validate


def _active_path(directory, configuration):
    return child_path(child_path(directory, NAMESPACE), configuration_key(configuration) + ".json")


def _archive_path(path, receipt):
    key = sha256_bytes((receipt["acquired_at_utc"] + ":" + receipt["raw"]["sha256"]).encode("utf-8"))
    return path.parent / "history" / path.stem / (key + ".json")


def _cached(path, configuration, designation, spkid, *, offline):
    with path.open("rb") as handle:
        content = handle.read(MAX_RESPONSE_BYTES + 1)
    if len(content) > MAX_RESPONSE_BYTES:
        raise HorizonsError("invalid_cache", integrity="response_too_large")
    validator = _receipt_validator(configuration, designation, spkid)
    verification = read_receipt(path, KIND, artifact_record(path, content), raw_validator=validator)
    if verification["status"] != "verified":
        raise HorizonsError("invalid_cache", integrity=verification["status"])
    parsed = parse_response(content, designation, spkid)
    receipt = verification["metadata"]
    if (
        parsed["identity"] != receipt["resolved_identity"]
        or parsed["orbit_solution_information"] != receipt["orbit_solution_information"]
    ):
        raise HorizonsError("invalid_cache", integrity="parsed_metadata_mismatch")
    if not offline:
        recover_receipt(path, KIND, verification)
    return parsed, receipt, "cache_hit"


def _archive_previous(path, configuration, designation, spkid):
    try:
        _, receipt, _ = _cached(path, configuration, designation, spkid, offline=False)
    except (FileNotFoundError, HorizonsError):
        return
    archive = _archive_path(path, receipt)
    with path.open("rb") as handle:
        content = handle.read(MAX_RESPONSE_BYTES + 1)
    if _raw_without_path(artifact_record(path, content)) != _raw_without_path(receipt["raw"]):
        raise HorizonsError("cache_changed_during_refresh")
    with artifact_writer(archive):
        publish_artifact(
            archive, content, KIND, receipt,
            raw_validator=_receipt_validator(configuration, designation, spkid),
            raw_size_limit=MAX_RESPONSE_BYTES,
        )


def get_vectors(directory, designation, spkid, configuration, *, offline=False, refresh=False):
    """Return parsed vectors and a verified receipt without touching other caches."""
    if offline and refresh:
        raise ValueError("Offline and refresh are mutually exclusive")
    target = configuration.get("target", {})
    if spkid is None:
        if designation not in MAJOR_BODIES or target != MAJOR_BODIES[designation]:
            raise HorizonsError("unsupported_major_body")
    elif target != {"lookup": "DES", "spkid": spkid, "command": f"DES={spkid};"}:
        raise HorizonsError("configuration_identity_mismatch")
    path = _active_path(Path(directory), configuration)
    validator = _receipt_validator(configuration, designation, spkid)
    with nullcontext() if offline else artifact_writer(path):
        if not refresh:
            if path.exists():
                return _cached(path, configuration, designation, spkid, offline=offline)
            if has_artifact_receipt(path, KIND):
                raise HorizonsError("invalid_cache", integrity="orphaned_receipt")
        if offline:
            return None, None, "missing_offline_cache"
        content, status, request, timestamp = request_vectors(configuration)
        if status != 200 or not request_matches(request, configuration):
            raise HorizonsError("request_metadata_mismatch")
        raw = artifact_record(path, content)
        try:
            parsed = parse_response(content, designation, spkid)
        except HorizonsError as error:
            error.details.update(response=_raw_without_path(raw), http_status=status)
            raise
        receipt = {
            "schema_version": SCHEMA_VERSION, "kind": KIND, "source": SOURCE,
            "api_version": API_VERSION, "download_status": "new_acquisition",
            "acquired_at_utc": timestamp,
            "requested_identity": {"designation": designation, "spkid": spkid},
            "effective_configuration": configuration, "request": request,
            "resolved_identity": parsed["identity"],
            "orbit_solution_information": parsed["orbit_solution_information"],
            "raw": raw,
        }
        if refresh and path.exists():
            _archive_previous(path, configuration, designation, spkid)
        publish_artifact(
            path, content, KIND, receipt, raw_validator=validator,
            raw_size_limit=MAX_RESPONSE_BYTES,
        )
        return parsed, receipt, "new_acquisition"


def cache_location(directory, configuration):
    """Expose the deterministic raw path for manifests and tests."""
    return _active_path(Path(directory), configuration)
