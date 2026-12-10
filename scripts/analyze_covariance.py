"""Acquire and analyze native JPL covariance snapshots for verified SBDB objects."""

import argparse
from collections import Counter
import platform

import matplotlib
import numpy as np
import pandas as pd

from asteroid_tracker.cad_snapshot import read_cad_snapshot
from asteroid_tracker.config import load_config
from asteroid_tracker.covariance_analysis import analyze_covariance
from asteroid_tracker.covariance_plotting import heatmap
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.profile_inputs import (
    MAX_OBJECTS, ProfileInputError, cad_raw_verification, collect_encounters, load_enrichment, verify_object,
)
from asteroid_tracker.provenance import artifact_record, artifact_writer, atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.sbdb_cache import get_object
from asteroid_tracker.sbdb_identity import API_VERSION, SBDBError

SOFTWARE = {
    "implementation_version": "0.3.3", "python": platform.python_version(),
    "numpy": np.__version__, "matplotlib": matplotlib.__version__, "pandas": pd.__version__,
    "expected_sbdb_api_version": API_VERSION,
}


def _inputs(config, data_dir, output_dir, limit):
    frame, cad = read_cad_snapshot(config, data_dir)
    raw = cad_raw_verification(config, data_dir, cad)
    objects, normalized, receipt, entries = load_enrichment(
        child_path(data_dir / "processed", "sbdb_objects.json"),
        child_path(output_dir, "sbdb_enrichment_summary.json"), cad,
    )
    selected = list(objects)[:limit]
    provenance = {
        "cad_csv": cad, "cad_raw": raw, "normalized_sbdb": normalized,
        "normalized_sbdb_schema_version": 1, "enrichment_summary": receipt,
    }
    return objects, entries, collect_encounters(frame, selected), provenance


def _object_report(cache, obj, encounters, entry, provenance, offline, refresh):
    identity = {key: obj["identity"][key] for key in ("des", "spkid")}
    des = identity["des"]
    record = {
        "schema_version": 1, "software": SOFTWARE, "identity": identity,
        "input_provenance": provenance,
        "verified_enrichment_sbdb": None, "covariance_acquisition": None,
        "orbit_solution": None, "native_covariance": None,
        "derived_covariance_schema_version": 1, "derived_covariances": [],
    }
    try:
        _, upstream = verify_object(cache, des, obj, encounters, entry)
        record["verified_enrichment_sbdb"] = upstream
        payload, decision, receipt, acquisition = get_object(
            cache, des, offline=offline, refresh=refresh, covariance_spkid=identity["spkid"],
        )
    except (OSError, ProfileInputError, SBDBError) as error:
        reason = getattr(error, "reason", "cache_io_failure")
        record.update(status="incomplete_provenance", error={"reason": reason, **getattr(error, "details", {})},
                      readiness={"status": "unresolved", "reasons": [reason]})
        return record, "failed"
    record["covariance_acquisition"] = receipt
    if payload is None:
        record.update(status="unavailable", resolution=decision,
                      readiness={"status": "unresolved", "reasons": [decision["status"]]})
        return record, acquisition
    record.update(analyze_covariance(payload))
    prior = (obj.get("orbit") or {}).get("orbit_id")
    current = record["orbit_solution"]["orbit_id"]
    record["solution_comparison"] = {
        "enrichment_orbit_id": prior, "covariance_response_orbit_id": current,
        "status": "unknown" if prior is None or current is None else "same_id" if prior == current else "different_solution",
    }
    upstream_reasons = [provenance[key]["reason"] for key in ("cad_raw", "enrichment_summary")
                        if provenance[key]["status"] != "verified"]
    record["provenance_status"] = "incomplete" if upstream_reasons else "complete"
    if upstream_reasons:
        if record["status"] == "available_validated":
            record["status"] = "incomplete_provenance"
        record["readiness"] = {"status": "unresolved",
                               "reasons": [*record["readiness"]["reasons"], *upstream_reasons]}
    return record, acquisition


def run_covariance(config, *, limit=5, offline=False, refresh=False):
    if type(limit) is not int or not 1 <= limit <= MAX_OBJECTS:
        raise ValueError(f"--limit must be from 1 to {MAX_OBJECTS}")
    if offline and refresh:
        raise ValueError("--offline and --refresh are mutually exclusive")
    data_dir, output_dir = directories(config)
    cache = child_path(data_dir / "raw", "sbdb")
    target = child_path(output_dir, "covariance_analysis_summary.json")
    destination = child_path(output_dir, "covariance")
    inputs = {
        child_path(data_dir / "processed", "sbdb_objects.json"),
        child_path(output_dir, "sbdb_enrichment_summary.json"),
        child_path(data_dir / "processed", config.get("pipeline", {}).get("processed_csv", "cad_close_approaches.csv")),
        child_path(data_dir / "raw", config.get("pipeline", {}).get("raw_json", "cad_close_approaches.json")),
    }
    if target in inputs or any(destination in source.parents for source in inputs):
        raise ValueError("Covariance outputs conflict with input paths")
    summary = {
        "schema_version": 1, "software": SOFTWARE,
        "mode": "offline" if offline else "refresh" if refresh else "prefer_cache",
        "limit": limit, "objects": [], "dataset_errors": [],
    }
    with artifact_writer(target):
        try:
            objects, entries, matched, provenance = _inputs(config, data_dir, output_dir, limit)
        except (OSError, ValueError) as error:
            summary["dataset_errors"].append({
                "reason": getattr(error, "reason", "dataset_read_failed"),
                **getattr(error, "details", {"detail": str(error)}),
            })
        else:
            summary["input_provenance"] = provenance
            if matched:
                destination.mkdir(parents=True, exist_ok=True)
            for des, encounters in matched.items():
                record, mode = _object_report(cache, objects[des], encounters,
                                              entries[des] if entries is not None else None,
                                              provenance, offline, refresh)
                # Key scientific snapshots by their normalized bytes, retaining
                # previous artifacts even when a refresh changes the solution.
                content = json_bytes(record)
                key = sha256_bytes(content)
                files = {}
                for ext, data in (("json", content), ("png", heatmap(record))):
                    path = destination / f"covariance-{key}.{ext}"
                    atomic_write(path, data)
                    files[ext] = artifact_record(path, data)
                summary["objects"].append({
                    "identity": record["identity"], "status": record["status"], "acquisition_status": mode,
                    "covariance_acquisition": record["covariance_acquisition"],
                    "readiness": record["readiness"], "artifacts": files, "error": record.get("error"),
                })
        summary["counts"] = dict(Counter(item["status"] for item in summary["objects"]))
        atomic_write(target, json_bytes(summary))
    return summary


def main():
    parser = argparse.ArgumentParser(description="Analyze SBDB covariance at its native solution epoch")
    parser.add_argument("--config", default="configs/default.yaml")
    parser.add_argument("--limit", type=int, default=5)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--offline", action="store_true", help="Use verified local responses only")
    mode.add_argument("--refresh", action="store_true", help="Request and archive a fresh response")
    args = parser.parse_args()
    try:
        report = run_covariance(load_config(args.config), limit=args.limit, offline=args.offline, refresh=args.refresh)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Covariance analysis failed: {error}\n")
    print(report["counts"])
    if report["dataset_errors"] or any(row["acquisition_status"] == "failed" for row in report["objects"]):
        parser.exit(1, "Covariance analysis has input or acquisition errors. See covariance_analysis_summary.json.\n")


if __name__ == "__main__":
    main()
