"""Select CAD objects and publish local SBDB enrichment and diagnostics."""

import argparse
from collections import Counter
from io import BytesIO
import platform

import pandas as pd
import requests

from asteroid_tracker.config import load_config
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.provenance import (
    analysis_input_provenance, artifact_record, artifact_writer, atomic_write, json_bytes,
)
from asteroid_tracker.sbdb_cache import get_object
from asteroid_tracker.sbdb_identity import API_VERSION, SBDBError, designation
from asteroid_tracker.sbdb_normalization import normalize_object

SCHEMA_VERSION = 1
MAX_OBJECTS = 50
MAX_CSV_BYTES = 32 * 1024 * 1024
MAX_DESIGNATION_LENGTH = 128


def select_objects(frame, limit):
    """Count encounters by original designation before applying the object limit."""
    objects = {}
    skipped = Counter()
    for row, raw in enumerate(frame.get("des", [None] * len(frame)), start=1):
        des = designation(raw)
        if des is None:
            skipped["missing_designation"] += 1
        elif len(des) > MAX_DESIGNATION_LENGTH or not des.isprintable() or "*" in des or "?" in des:
            skipped["invalid_designation"] += 1
        elif des in objects:
            objects[des]["encounter_count"] += 1
        else:
            objects[des] = {"des": des, "first_source_record": row, "encounter_count": 1}
    selected = list(objects.values())[:limit]
    return selected, {
        "encounter_count": len(frame),
        "designation_column_present": "des" in frame,
        "unique_eligible_designations": len(objects),
        "skipped_encounters": dict(skipped),
        "unselected_objects": len(objects) - len(selected),
    }


def _cad_input(config, data_dir):
    filename = config.get("pipeline", {}).get("processed_csv", "cad_close_approaches.csv")
    path = child_path(data_dir / "processed", filename)
    with path.open("rb") as handle:
        content = handle.read(MAX_CSV_BYTES + 1)
    if len(content) > MAX_CSV_BYTES:
        raise ValueError(f"CAD CSV exceeds the {MAX_CSV_BYTES}-byte limit")
    try:
        frame = pd.read_csv(BytesIO(content), dtype=str, keep_default_na=False)
    except pd.errors.EmptyDataError:
        frame = pd.DataFrame()
    return frame, analysis_input_provenance(
        path, content, frame, "1-based data record excluding header",
    )


def enrich(config, *, limit=5, offline=False, refresh=False):
    if type(limit) is not int or not 1 <= limit <= MAX_OBJECTS:
        raise ValueError(f"Limit must be an integer from 1 to {MAX_OBJECTS}")
    if offline and refresh:
        raise ValueError("Offline and refresh are mutually exclusive")
    data_dir, output_dir = directories(config)
    frame, input_provenance = _cad_input(config, data_dir)
    selected, selection_stats = select_objects(frame, limit)
    cache = child_path(data_dir / "raw", "sbdb")
    normalized_path = child_path(data_dir / "processed", "sbdb_objects.json")
    summary_path = child_path(output_dir, "sbdb_enrichment_summary.json")
    if normalized_path.as_posix() == input_provenance["processed_csv"]:
        raise ValueError("Configured CAD CSV conflicts with the SBDB output path")
    objects, decisions = [], []
    software = {
        "implementation_version": "0.3.1", "python": platform.python_version(),
        "pandas": pd.__version__, "requests": requests.__version__,
        "expected_sbdb_api_version": API_VERSION,
    }
    # Keep one output generation together when two instances target the same data directory.
    with artifact_writer(normalized_path):
        for item in selected:
            try:
                payload, decision, receipt, acquisition = get_object(
                    cache, item["des"], offline=offline, refresh=refresh,
                )
            except (SBDBError, OSError) as error:
                details = ({"reason": error.reason, **error.details} if isinstance(error, SBDBError)
                           else {"reason": "cache_io_failure", "exception": type(error).__name__})
                decisions.append({**item, "status": "failed", "identity_resolution": None,
                                  "acquisition_status": "failed", **details})
                continue
            entry = {
                **item, "status": "successful" if decision["status"] == "verified" else "unresolved",
                "identity_resolution": decision, "acquisition_status": acquisition,
                "sbdb_response": receipt,
            }
            if entry["status"] == "successful":
                obj = normalize_object(payload, item, receipt)
                objects.append(obj)
                entry["availability"] = obj["availability"]
            decisions.append(entry)
        normalized = {
            "schema_version": SCHEMA_VERSION, "software": software,
            "cad_csv_sha256": input_provenance["sha256"], "objects": objects,
        }
        content = json_bytes(normalized)
        status_counts = Counter(entry["status"] for entry in decisions)
        summary = {
            "schema_version": SCHEMA_VERSION,
            "software": software,
            "mode": "offline" if offline else "refresh" if refresh else "prefer_cache",
            "limit": limit,
            "selection": selection_stats,
            "counts": {
                "selected": len(selected),
                **{status: status_counts[status] for status in ("successful", "unresolved", "failed")},
                "cached": sum(entry["acquisition_status"] == "cache_hit" for entry in decisions),
            },
            "cad_input_provenance": input_provenance,
            "normalized_output": artifact_record(normalized_path, content),
            "objects": decisions,
        }
        summary_path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(normalized_path, content)
        atomic_write(summary_path, json_bytes(summary))
    return summary


def main():
    parser = argparse.ArgumentParser(description="Enrich selected CAD objects with cached or live JPL SBDB data")
    parser.add_argument("--config", default="configs/default.yaml")
    parser.add_argument("--limit", type=int, default=5, help=f"Unique designations, from 1 to {MAX_OBJECTS}")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--offline", action="store_true", help="Use verified caches only")
    mode.add_argument("--refresh", action="store_true", help="Explicitly request fresh data for each selected object")
    args = parser.parse_args()
    try:
        result = enrich(load_config(args.config), limit=args.limit, offline=args.offline, refresh=args.refresh)
    except (OSError, ValueError) as error:
        parser.exit(1, f"SBDB enrichment failed: {error}\n")
    print(result["counts"])


if __name__ == "__main__":
    main()
