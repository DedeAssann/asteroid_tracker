"""Per-designation SBDB cache built on the existing receipt publication protocol."""

from contextlib import nullcontext

from .paths import child_path
from .provenance import (
    SCHEMA_VERSION, artifact_record, artifact_writer, has_artifact_receipt, publish_artifact, read_receipt,
    recover_receipt, sha256_bytes, valid_utc_timestamp,
)
from .sbdb_client import ENDPOINT, MAX_RESPONSE_BYTES, query_for, request_metadata, request_object
from .sbdb_identity import API_VERSION, SOURCE, SBDBError, resolve_response

KIND = "sbdb-acquisition"
COVARIANCE_KIND = "sbdb-covariance-acquisition"
COVARIANCE_NAMESPACE = "covariance-vec-v1"


def _orbit_metadata(payload):
    orbit = payload.get("orbit") or {}
    cov = orbit.get("covariance")
    values = {key: orbit.get(key) for key in ("orbit_id", "soln_date", "epoch", "cov_epoch", "equinox")}
    values["covariance_epoch"] = cov.get("epoch") if isinstance(cov, dict) else None
    return {key: str(value) if type(value) in (str, int, float) else None for key, value in values.items()}


def _request_matches(request, des, covariance=False):
    if not isinstance(request, dict) or not isinstance(request.get("final_url"), str):
        return False
    pairs = request.get("parameters")
    expected = query_for(des, covariance=covariance)
    return (
        request["final_url"].startswith(ENDPOINT + "?")
        and request == request_metadata(request["final_url"], covariance=covariance)
        and isinstance(pairs, list) and len(pairs) == len(expected)
        and {pair["name"]: pair["value"] for pair in pairs} == expected
    )


def _receipt_validator(des, kind=KIND):
    def validate(receipt):
        return (
            isinstance(receipt, dict)
            and type(receipt.get("schema_version")) is int
            and receipt["schema_version"] == SCHEMA_VERSION
            and receipt.get("kind") == kind
            and receipt.get("source") == SOURCE
            and receipt.get("api_version") == API_VERSION
            and receipt.get("requested_designation") == des
            and receipt.get("download_status") == "new_acquisition"
            and valid_utc_timestamp(receipt.get("acquired_at_utc"))
            and _request_matches(receipt.get("request"), des, kind == COVARIANCE_KIND)
            and isinstance(receipt.get("identity_resolution"), dict)
            and receipt["identity_resolution"].get("status") == "verified"
        )
    return validate


def _cached_object(path, des, validator, offline, kind=KIND):
    with path.open("rb") as handle:
        content = handle.read(MAX_RESPONSE_BYTES + 1)
    if len(content) > MAX_RESPONSE_BYTES:
        raise SBDBError("invalid_cache", integrity="response_too_large")
    verification = read_receipt(path, kind, artifact_record(path, content), raw_validator=validator)
    if verification["status"] != "verified":
        raise SBDBError("invalid_cache", integrity=verification["status"])
    receipt = verification["metadata"]
    try:
        payload, decision = resolve_response(des, content, preserve_decimals=kind == COVARIANCE_KIND)
    except SBDBError as error:
        raise SBDBError("invalid_cache", integrity=error.reason) from error
    if decision != receipt["identity_resolution"]:
        raise SBDBError("invalid_cache", integrity="identity_metadata_mismatch")
    if kind == COVARIANCE_KIND and (
        receipt.get("response_schema") != "sbdb-1.3-cov-vec"
        or receipt.get("orbit_solution") != _orbit_metadata(payload)
        or receipt.get("requested_spkid") != decision["returned_identifiers"]["spkid"]
    ):
        raise SBDBError("invalid_cache", integrity="covariance_metadata_mismatch")
    if not offline:
        recover_receipt(path, kind, verification)
    return payload, decision, receipt, "cache_hit"


def _active_path(directory, des):
    return directory / (sha256_bytes(des.encode("utf-8")) + ".json")


def _archive_path(path, receipt):
    key = sha256_bytes(
        (receipt["acquired_at_utc"] + ":" + receipt["raw"]["sha256"]).encode("utf-8"),
    )
    return path.parent / "history" / path.stem / (key + ".json")


def read_cached_snapshot(directory, des, expected, *, covariance=False):
    """Verify the exact normalized receipt against active or archived raw bytes."""
    kind = COVARIANCE_KIND if covariance else KIND
    if covariance:
        directory = child_path(directory, COVARIANCE_NAMESPACE)
    validator = _receipt_validator(des, kind)
    raw = expected.get("raw") if isinstance(expected, dict) else None
    if not validator(expected) or not isinstance(raw, dict):
        raise SBDBError("invalid_embedded_sbdb_receipt")
    digest = raw.get("sha256")
    if not isinstance(digest, str) or len(digest) != 64:
        raise SBDBError("invalid_embedded_sbdb_digest")
    active = _active_path(directory, des)
    failures = {}
    for location, path in (("active", active), ("history", _archive_path(active, expected))):
        try:
            payload, _, receipt, _ = _cached_object(path, des, validator, offline=True, kind=kind)
        except FileNotFoundError:
            failures[location] = "raw_missing"
        except SBDBError as error:
            failures[location] = error.details.get("integrity", error.reason)
        else:
            if receipt == expected:
                return payload, location
            failures[location] = "receipt_differs_from_normalized_snapshot"
    raise SBDBError("sbdb_snapshot_unverified", locations=failures)


def _archive_previous(path, des, validator, kind):
    """Retain the last verified acquisition when committing a fresh snapshot."""
    try:
        _, _, receipt, _ = _cached_object(path, des, validator, offline=False, kind=kind)
    except SBDBError:
        # An explicit refresh may replace a damaged cache, which is not an archive.
        return
    archive = _archive_path(path, receipt)
    with path.open("rb") as handle:
        content = handle.read(MAX_RESPONSE_BYTES + 1)
    actual = raw_without_path(artifact_record(path, content))
    if actual != raw_without_path(receipt["raw"]):
        raise SBDBError("cache_changed_during_refresh")
    with artifact_writer(archive):
        publish_artifact(archive, content, kind, receipt, raw_validator=validator,
                         raw_size_limit=MAX_RESPONSE_BYTES)


def get_object(directory, des, *, offline=False, refresh=False, covariance_spkid=None):
    """Resolve and archive one object. Failed refreshes preserve prior bytes."""
    if offline and refresh:
        raise ValueError("Offline and refresh are mutually exclusive")
    covariance = covariance_spkid is not None
    kind = COVARIANCE_KIND if covariance else KIND
    if covariance:
        directory = child_path(directory, COVARIANCE_NAMESPACE)
    path = _active_path(directory, des)
    validator = _receipt_validator(des, kind)
    # Offline reuse is read-only. Pending receipts can still verify a snapshot.
    with nullcontext() if offline else artifact_writer(path):
        if not refresh:
            if path.exists():
                result = _cached_object(path, des, validator, offline, kind)
                if covariance and result[2]["requested_spkid"] != covariance_spkid:
                    raise SBDBError("covariance_identity_mismatch")
                return result
            if has_artifact_receipt(path, kind):
                raise SBDBError("invalid_cache", integrity="orphaned_receipt")
        if offline:
            return None, {"status": "missing_cache"}, None, "cache_miss"
        content, status, request, timestamp = request_object(des, covariance=covariance)
        if not _request_matches(request, des, covariance):
            raise SBDBError("request_metadata_mismatch")
        raw = artifact_record(path, content)
        try:
            payload, decision = resolve_response(des, content, status, preserve_decimals=covariance)
        except SBDBError as error:
            error.details.update(response=raw_without_path(raw), http_status=status)
            raise
        if decision["status"] != "verified":
            return None, decision, {"raw": raw_without_path(raw), "acquired_at_utc": timestamp,
                                    "http_status": status}, "not_cached"
        receipt = {
            "schema_version": SCHEMA_VERSION, "kind": kind, "source": SOURCE,
            "api_version": API_VERSION, "requested_designation": des,
            "download_status": "new_acquisition", "acquired_at_utc": timestamp,
            "request": request, "identity_resolution": decision, "raw": raw,
        }
        if covariance:
            if decision["returned_identifiers"]["spkid"] != covariance_spkid:
                raise SBDBError("covariance_identity_mismatch", returned=decision["returned_identifiers"],
                                response=raw_without_path(raw))
            receipt.update(response_schema="sbdb-1.3-cov-vec", requested_spkid=covariance_spkid,
                           orbit_solution=_orbit_metadata(payload))
        if refresh and path.exists():
            _archive_previous(path, des, validator, kind)
        publish_artifact(path, content, kind, receipt, raw_validator=validator,
                         raw_size_limit=MAX_RESPONSE_BYTES)
        return payload, decision, receipt, "new_acquisition"


def raw_without_path(raw):
    return {key: raw[key] for key in ("sha256", "size_bytes")}
