"""Pair two independently verified Horizons acquisitions on one TDB grid."""

import argparse
import csv
from decimal import DecimalException
from io import StringIO

from asteroid_tracker.config import load_config
from asteroid_tracker.horizons_request import HorizonsError
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.provenance import artifact_record, artifact_writer, atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.trajectory_inputs import VERSION, trajectory_inputs
from asteroid_tracker.trajectory_plotting import plots


def artifacts(dataset, root):
    root.mkdir(parents=True, exist_ok=True)
    rows = dataset["relative_states"]
    stream = StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    document = json_bytes(dataset)
    payloads = {"json": document, "csv": stream.getvalue().encode(),
                **dict(plots(rows, dataset["identity"]["des"], dataset["sampled_minimum"]))}
    outputs = {}
    for name, content in payloads.items():
        suffix = name if name in ("json", "csv") else "png"
        path = child_path(root, f"{name}-{sha256_bytes(content)}.{suffix}")
        if path.exists():
            if path.read_bytes() != content:
                raise HorizonsError("derived_hash_mismatch", artifact=name)
        else:
            atomic_write(path, content)
        outputs[name] = artifact_record(path, content)
    return outputs


def analyze(config, designation, start, stop, step, offline=False, refresh=False):
    data, output = directories(config)
    manifest = child_path(output, "trajectory_analysis_summary.json")
    report = {"schema_version": 1, "software_version": VERSION, "status": "failed",
              "mode": "offline" if offline else "refresh" if refresh else "prefer_cache",
              "designation": designation, "acquisitions": {}}
    with artifact_writer(manifest):
        try:
            dataset, _ = trajectory_inputs(config, designation, start, stop, step, offline,
                                           refresh, data, output, report["acquisitions"])
            files = artifacts(dataset, child_path(output, "trajectories"))
            report.update(status="successful", artifacts=files, sources=dataset["sources"],
                          sample_count=len(dataset["relative_states"]))
            for key in ("sampled_minimum", "local_minima", "negative_to_positive_g_intervals", "refinement"):
                report[key] = dataset[key]
        except (OSError, ValueError, DecimalException) as exc:
            report["error"] = {"reason": getattr(exc, "reason", str(exc)),
                               "details": getattr(exc, "details", {})}
        atomic_write(manifest, json_bytes(report))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="configs/default.yaml")
    for option in ("designation", "start", "stop", "step"):
        parser.add_argument("--" + option, required=True)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--offline", action="store_true")
    modes.add_argument("--refresh", action="store_true")
    args = vars(parser.parse_args())
    result = analyze(load_config(args.pop("config")), **args)
    if result["status"] != "successful":
        parser.exit(1, f"Trajectory failed: {result['error']}\n")
    print("Sampled minimum:", result["sampled_minimum"])


if __name__ == "__main__":
    main()
