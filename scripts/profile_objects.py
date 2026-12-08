"""Generate offline profiles and publish their deterministic manifest."""

import argparse
import platform

import pandas as pd

from asteroid_tracker.cad_snapshot import read_cad_snapshot
from asteroid_tracker.config import load_config
from asteroid_tracker.object_profile import make_profile
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.profile_inputs import (
    ProfileInputError, cad_raw_verification, collect_encounters, load_enrichment, verify_object,
)
from asteroid_tracker.profile_rendering import render_markdown
from asteroid_tracker.provenance import artifact_record, artifact_writer, atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.sbdb_identity import designation

SOFTWARE = {"implementation_version": "0.3.2", "python": platform.python_version(), "pandas": pd.__version__}


def _prepare(config, data_dir, enrichment_path, selected, report):
    try:
        frame, cad = read_cad_snapshot(config, data_dir)
    except FileNotFoundError as error:
        raise ProfileInputError("cad_csv_missing") from error
    report["cad_csv"] = cad
    report["cad_raw"] = cad_raw_verification(config, data_dir, cad)
    normalized_path = child_path(data_dir / "processed", "sbdb_objects.json")
    try:
        objects, normalized, receipt, entries = load_enrichment(normalized_path, enrichment_path, cad)
    except FileNotFoundError as error:
        raise ProfileInputError("normalized_sbdb_missing") from error
    report["normalized_sbdb"] = normalized
    report["enrichment_summary"] = receipt
    if selected is not None and selected not in objects:
        raise ProfileInputError("designation_not_enriched", designation=selected)
    matched = collect_encounters(frame, objects if selected is None else [selected])
    return objects, entries, matched


def _write_profile(profile, directory):
    identity = profile["object"]
    key = sha256_bytes(json_bytes([identity["des"], identity["spkid"]]))
    artifacts = {}
    for extension, content in (
        ("json", json_bytes(profile)), ("md", render_markdown(profile).encode("utf-8")),
    ):
        target = directory / f"object-{key}.{extension}"
        atomic_write(target, content)
        artifacts[extension] = artifact_record(target, content)
    return artifacts


def run_profiles(config, *, selected=None):
    data_dir, output_dir = directories(config)
    summary_path = child_path(output_dir, "object_profiles_summary.json")
    enrichment_path = child_path(output_dir, "sbdb_enrichment_summary.json")
    profile_dir = child_path(output_dir, "object_profiles")
    cache = child_path(data_dir / "raw", "sbdb")
    pipeline = config.get("pipeline", {})
    input_paths = {
        child_path(data_dir / "processed", pipeline.get("processed_csv", "cad_close_approaches.csv")),
        child_path(data_dir / "raw", pipeline.get("raw_json", "cad_close_approaches.json")),
        child_path(data_dir / "processed", "sbdb_objects.json"),
        enrichment_path,
    }
    if summary_path in input_paths or any(profile_dir in source.parents for source in input_paths):
        raise ProfileInputError("profile_output_conflicts_with_input")

    report = {"schema_version": 1, "software": SOFTWARE, "mode": "offline",
              "requested_designation": selected, "profiles": [], "rejected_objects": [],
              "dataset_errors": []}
    with artifact_writer(summary_path):
        try:
            objects, entries, matched = _prepare(config, data_dir, enrichment_path, selected, report)
        except ProfileInputError as error:
            report["dataset_errors"].append({"reason": error.reason, **error.details})
        except (OSError, ValueError) as error:
            report["dataset_errors"].append({"reason": "input_read_failed", "detail": str(error)})
        else:
            reasons = [report[key]["reason"] for key in ("cad_raw", "enrichment_summary")
                       if report[key]["status"] != "verified"]
            if matched:
                profile_dir.mkdir(parents=True, exist_ok=True)
            for des, encounters in matched.items():
                try:
                    raw, snapshot = verify_object(cache, des, objects[des], encounters,
                                                  entries[des] if entries is not None else None)
                except ProfileInputError as error:
                    report["rejected_objects"].append({"des": des, "reason": error.reason, **error.details})
                    continue
                except OSError as error:
                    report["rejected_objects"].append({
                        "des": des, "reason": "sbdb_cache_read_failed", "detail": str(error),
                    })
                    continue
                provenance = {
                    "status": "incomplete" if reasons else "complete", "reasons": reasons,
                    "cad_csv": report["cad_csv"], "cad_raw": report["cad_raw"],
                    "normalized_sbdb": report["normalized_sbdb"],
                    "normalized_sbdb_schema_version": 1,
                    "enrichment_summary": report["enrichment_summary"], "sbdb_snapshot": snapshot,
                }
                profile = make_profile(objects[des], raw, encounters, provenance, SOFTWARE)
                artifacts = _write_profile(profile, profile_dir)
                report["profiles"].append({
                    "des": des, "spkid": profile["object"]["spkid"], "encounter_count": len(encounters),
                    "provenance_status": provenance["status"], "provenance_reasons": reasons,
                    "artifacts": artifacts,
                })
        report["counts"] = {
            "generated": len(report["profiles"]), "rejected": len(report["rejected_objects"]),
            "complete": sum(row["provenance_status"] == "complete" for row in report["profiles"]),
            "incomplete": sum(row["provenance_status"] == "incomplete" for row in report["profiles"]),
        }
        atomic_write(summary_path, json_bytes(report))
    return report


def main():
    parser = argparse.ArgumentParser(description="Generate scientific object profiles from local CAD and SBDB data")
    parser.add_argument("--config", default="configs/default.yaml")
    parser.add_argument("--offline", action="store_true", help="Explicitly request offline mode (always used)")
    parser.add_argument("--designation", help="Exact designation, or omit to profile every enriched object")
    args = parser.parse_args()
    selected = designation(args.designation)
    if args.designation is not None and selected is None:
        parser.error("--designation requires a nonempty identifier")
    try:
        report = run_profiles(load_config(args.config), selected=selected)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Profile generation failed: {error}\n")
    print(report["counts"])
    if report["dataset_errors"] or report["rejected_objects"]:
        parser.exit(1, "Input verification rejected one or more records. See object_profiles_summary.json.\n")


if __name__ == "__main__":
    main()
