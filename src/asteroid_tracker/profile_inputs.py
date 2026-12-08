"""Offline profile input verification against CAD and SBDB receipts."""

import json
import re

from .cad_snapshot import MAX_CSV_BYTES
from .object_profile import CAD_UNITS
from .paths import child_path
from .provenance import artifact_record, read_receipt
from .sbdb_cache import read_cached_snapshot
from .sbdb_identity import SBDBError, designation
from .sbdb_normalization import normalize_object

MAX_OBJECTS = 50
MAX_MATCHED_ENCOUNTERS = 10_000
MAX_JSON_BYTES = 64 * 1024 * 1024


class ProfileInputError(ValueError):
    """Provide a stable reason and optional evidence in the manifest."""

    def __init__(self, reason, **details):
        super().__init__(reason)
        self.reason = reason
        self.details = details


def bounded_bytes(path, limit):
    with path.open("rb") as handle:
        content = handle.read(limit + 1)
    if len(content) > limit:
        raise ProfileInputError("input_size_limit", file=path.name, limit_bytes=limit)
    return content


def _json_object(content, label):
    try:
        value = json.loads(content)
    except (ValueError, RecursionError) as error:
        raise ProfileInputError(f"invalid_{label}_json") from error
    if not isinstance(value, dict) or type(value.get("schema_version")) is not int or value["schema_version"] != 1:
        raise ProfileInputError(f"unsupported_{label}_schema")
    return value


def _bytes_match(descriptor, actual):
    return isinstance(descriptor, dict) and all(descriptor.get(key) == actual[key]
                                                for key in ("sha256", "size_bytes"))


def cad_raw_verification(config, data_dir, cad):
    chain = cad["chain"]
    processing, acquisition = chain["processing"], chain["acquisition"]
    if processing["status"] != "verified":
        return {"status": "incomplete", "reason": "cad_processing_" + processing["status"]}
    snapshot = processing["metadata"]
    if acquisition["status"] != "verified_at_processing":
        return {"status": "incomplete", "reason": "cad_acquisition_" + acquisition["status"],
                "expected_raw": snapshot["raw"]}
    path = child_path(data_dir / "raw", config.get("pipeline", {}).get("raw_json", "cad_close_approaches.json"))
    try:
        raw = artifact_record(path, bounded_bytes(path, MAX_CSV_BYTES))
    except FileNotFoundError:
        return {"status": "incomplete", "reason": "cad_raw_missing", "expected_raw": snapshot["raw"]}
    if not _bytes_match(snapshot["raw"], raw):
        return {"status": "incomplete", "reason": "cad_raw_hash_mismatch", "raw": raw,
                "expected_raw": snapshot["raw"]}
    receipt = read_receipt(path, "acquisition", raw)
    if receipt["status"] != "verified":
        return {"status": "incomplete", "reason": "cad_raw_receipt_" + receipt["status"], "raw": raw}
    if receipt["metadata"] != snapshot["acquisition"]["metadata"]:
        return {"status": "incomplete", "reason": "cad_raw_receipt_differs_from_processing", "raw": raw}
    return {"status": "verified", "raw": raw, "receipt": receipt["receipt"]}


def load_enrichment(path, summary_path, cad):
    content = bounded_bytes(path, MAX_JSON_BYTES)
    artifact = artifact_record(path, content)
    normalized = _json_object(content, "normalized_sbdb")
    expected = normalized.get("cad_csv_sha256")
    if not isinstance(expected, str) or re.fullmatch(r"[a-f0-9]{64}", expected) is None:
        raise ProfileInputError("invalid_normalized_cad_digest")
    if expected != cad["sha256"]:
        raise ProfileInputError("cad_sbdb_snapshot_mismatch", expected=expected,
                                actual=cad["sha256"])
    software = normalized.get("software")
    if not isinstance(software, dict) or software.get("implementation_version") != "0.3.1":
        raise ProfileInputError("unsupported_sbdb_normalization_version")
    objects = normalized.get("objects")
    if not isinstance(objects, list) or len(objects) > MAX_OBJECTS:
        raise ProfileInputError("invalid_sbdb_objects_list", limit=MAX_OBJECTS)
    by_designation, spkids = {}, set()
    for item in objects:
        identity = item.get("identity") if isinstance(item, dict) else None
        des = designation(identity.get("des")) if isinstance(identity, dict) else None
        spkid = identity.get("spkid") if isinstance(identity, dict) else None
        if (
            not des or len(des) > 128 or des != identity["des"]
            or not isinstance(spkid, str) or not spkid.isascii() or not spkid.isdecimal()
        ):
            raise ProfileInputError("invalid_normalized_identity")
        if des in by_designation or spkid in spkids:
            raise ProfileInputError("duplicate_normalized_identity", des=des, spkid=spkid)
        by_designation[des] = item
        spkids.add(spkid)
    try:
        summary_content = bounded_bytes(summary_path, MAX_JSON_BYTES)
    except FileNotFoundError:
        return by_designation, artifact, {"status": "incomplete", "reason": "sbdb_enrichment_summary_missing"}, None
    summary = _json_object(summary_content, "sbdb_enrichment_summary")
    if not _bytes_match(summary.get("normalized_output"), artifact):
        raise ProfileInputError("sbdb_enrichment_summary_hash_mismatch", actual=artifact)
    summary_cad = summary.get("cad_input_provenance")
    if not _bytes_match(summary_cad, cad) or summary.get("software") != software:
        raise ProfileInputError("sbdb_enrichment_summary_input_mismatch")
    entries = summary.get("objects")
    if not isinstance(entries, list) or len(entries) > MAX_OBJECTS or any(not isinstance(row, dict) for row in entries):
        raise ProfileInputError("invalid_sbdb_enrichment_summary_objects")
    successes = {row.get("des"): row for row in entries
                 if row.get("status") == "successful" and isinstance(row.get("des"), str)}
    if (len(successes) != sum(row.get("status") == "successful" for row in entries)
            or successes.keys() != by_designation.keys()):
        raise ProfileInputError("sbdb_enrichment_summary_identity_set_mismatch")
    return by_designation, artifact, {
        "status": "verified", "schema_version": summary["schema_version"],
        "artifact": artifact_record(summary_path, summary_content),
    }, successes


def collect_encounters(frame, selected):
    if len(frame) and "des" not in frame:
        raise ProfileInputError("cad_designation_column_missing")
    matched = {des: [] for des in selected}
    columns = ["des", *CAD_UNITS]
    total = 0
    for index, values in enumerate(frame.reindex(columns=columns).itertuples(index=False, name=None), start=1):
        des = designation(values[0])
        if des in matched:
            total += 1
            if total > MAX_MATCHED_ENCOUNTERS:
                raise ProfileInputError("matched_encounter_limit_exceeded", limit=MAX_MATCHED_ENCOUNTERS)
            matched[des].append((index, dict(zip(CAD_UNITS, values[1:]))))
    return matched


def verify_object(directory, des, obj, encounters, summary_entry):
    """Validate selection, receipt, raw identity and scientific normalization."""
    if not encounters:
        raise ProfileInputError("no_exact_cad_encounters")
    selection = {"des": des, "first_source_record": encounters[0][0], "encounter_count": len(encounters)}
    if obj.get("cad") != selection:
        raise ProfileInputError("normalized_cad_selection_mismatch", expected=selection)
    receipt = obj.get("sbdb_acquisition")
    if not isinstance(receipt, dict):
        raise ProfileInputError("invalid_embedded_sbdb_receipt")
    if summary_entry is not None and (
        summary_entry.get("sbdb_response") != receipt
        or summary_entry.get("identity_resolution") != receipt.get("identity_resolution")
        or any(summary_entry.get(key) != value for key, value in selection.items())
    ):
        raise ProfileInputError("enrichment_summary_object_mismatch")
    try:
        payload, location = read_cached_snapshot(directory, des, receipt)
    except SBDBError as error:
        raise ProfileInputError(error.reason, **error.details) from error
    if normalize_object(payload, selection, receipt) != obj:
        raise ProfileInputError("normalized_object_differs_from_verified_raw")
    return payload, {"status": "verified", "cache_location": location, "receipt": receipt}
