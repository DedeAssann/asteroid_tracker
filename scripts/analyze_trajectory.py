"""Pair two independently verified Horizons acquisitions on one TDB grid."""

import argparse
import csv
from decimal import DecimalException
from io import StringIO

from asteroid_tracker.config import load_config
from asteroid_tracker.horizons_cache import get_vectors
from asteroid_tracker.horizons_inputs import verified_inputs
from asteroid_tracker.horizons_request import HorizonsError, earth_configuration, effective_configuration
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.provenance import artifact_record, artifact_writer, atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.trajectory import AU, LD, compare, earth_query, minima, synchronize
from asteroid_tracker.trajectory_plotting import plots

VERSION = "0.4.2"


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
            identity, encounters, provenance = verified_inputs(config, data, output, designation)
            cfg = effective_configuration(identity["spkid"], start, stop, step)
            selection = cfg["time_selection"]
            sources, tables, hashes = {}, {}, {}
            for name, des, spk, query in [
                ("asteroid", identity["des"], identity["spkid"], cfg),
                ("earth", "Earth", None, earth_configuration(cfg)),
            ]:
                parsed, receipt, status = get_vectors(
                    child_path(data / "raw", "horizons"), des, spk, query,
                    offline=offline, refresh=refresh,
                )
                report["acquisitions"][name] = status
                if parsed is None:
                    raise HorizonsError("missing_offline_cache", target=name)
                tables[name] = parsed
                sources[name] = {"receipt": receipt, "verified_metadata": parsed["metadata"]}
                hashes[name] = receipt["raw"]["sha256"]
            rows = synchronize(tables["asteroid"], tables["earth"], selection)
            geometry = minima(rows, selection["step"])
            request = provenance["cad"]["chain"]["processing"]["metadata"]["acquisition"]["metadata"]["request"]
            cad = compare(encounters, earth_query(request), rows, geometry["local_minima"], hashes)
            dataset = {
                "schema_version": 1, "software_version": VERSION, "identity": identity,
                "input_provenance": provenance, "sources": sources, "relative_states": rows,
                "convention": "asteroid minus Earth center, geometric, exact paired JD TDB",
                "decimal_precision": 40, "km_per_au": str(AU), "km_per_ld": str(LD),
                "radial_null_reason": "undefined at zero distance",
                "cad_comparison": cad, **geometry,
            }
            files = artifacts(dataset, child_path(output, "trajectories"))
            report.update(status="successful", artifacts=files, sources=sources,
                          sample_count=len(rows), **geometry)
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
