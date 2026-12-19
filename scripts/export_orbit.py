"""Verify the latest trajectory and both active caches without network access."""

import argparse
import json
from pathlib import Path

from asteroid_tracker.config import load_config
from asteroid_tracker.horizons_request import effective_configuration
from asteroid_tracker.lunar import acquire_lunar, portable_receipt
from asteroid_tracker.paths import ROOT, child_path, directories
from asteroid_tracker.profile_inputs import bounded_bytes
from asteroid_tracker.provenance import atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.trajectory_inputs import VERSION, trajectory_inputs


def export(config, destination, *, with_moon=False, fetch_moon=False, lunar_window=None):
    if destination.suffix != ".json":
        raise ValueError("Choose a .json destination")
    data, output = directories(config)
    report = json.loads(bounded_bytes(output / "trajectory_analysis_summary.json", 4 << 20))
    if (report["status"], report["schema_version"], report["software_version"]) != ("successful", 1, VERSION):
        raise ValueError("Expected successful v0.4.2 analysis")
    artifacts = report["artifacts"]
    if set(artifacts) != {"json", "csv", "speed", "distance"}:
        raise ValueError("Incomplete trajectory manifest")
    root = child_path(output, "trajectories")
    for name, descriptor in artifacts.items():
        suffix = name if name in ("json", "csv") else "png"
        digest = descriptor["sha256"]
        path = child_path(root, f"{name}-{digest}.{suffix}")
        if path != Path(descriptor["path"]) or len(digest) != 64:
            raise ValueError(f"Unexpected {name} reference")
        content = bounded_bytes(path, 32 << 20)
        if sha256_bytes(content) != digest or len(content) != descriptor["size_bytes"]:
            raise ValueError(f"Failed {name} integrity check")

    # Reconstruct the entire scientific JSON from independently verified inputs.
    grid = report["sources"]["asteroid"]["receipt"]["effective_configuration"]["time_selection"]
    orbit_profile = {}
    dataset, tables = trajectory_inputs(config, report["designation"], grid["start"], grid["stop"],
                                       grid["step"], True, False, data, output, {}, orbit_profile=orbit_profile)
    if sha256_bytes(json_bytes(dataset)) != artifacts["json"]["sha256"]:
        raise ValueError("Offline replay differs from saved trajectory")
    for key in ("sources", "sampled_minimum", "local_minima", "negative_to_positive_g_intervals", "refinement"):
        if report[key] != dataset[key]:
            raise ValueError(f"Inconsistent summary field {key}")
    if len(dataset["relative_states"]) != report["sample_count"]:
        raise ValueError("Incorrect sample count")

    identity = dataset["identity"]
    cad_acquisition = dataset["input_provenance"]["cad"]["chain"]["processing"][
        "metadata"]["acquisition"]["metadata"]
    result = {
        "schema": 1, "kind": "horizons", "exporter": "0.4.5",
        "designation": identity["des"], "spkid": identity["spkid"],
        "center": "Sun (10)", "frame": "Ecliptic of J2000.0", "system": "ICRF",
        "corrections": "NONE", "units": "KM-S", "time": "TDB",
        "trajectory_sha256": artifacts["json"]["sha256"],
        "cad_sha256": dataset["input_provenance"]["cad"]["sha256"],
        "sampled_minimum": dataset["sampled_minimum"], "cad_comparison": dataset["cad_comparison"],
        "limitations": "Nominal geometric samples only. Sampling and orbit solutions limit comparisons.",
        "sources": {}, "samples": [], "orbital_profile": orbit_profile or None,
        "cad_source": {
            "sha256": dataset["input_provenance"]["cad_raw"]["raw"]["sha256"],
            "acquired_at_utc": cad_acquisition["acquired_at_utc"],
            "request": cad_acquisition["request"],
        },
    }
    for body, source in dataset["sources"].items():
        receipt = source["receipt"]
        # Exclude machine-local paths and unrelated upstream records.
        result["sources"][body] = portable_receipt(receipt)
    for i, row in enumerate(dataset["relative_states"]):
        sample = {k: row[k] for k in ("jd_tdb", "calendar_tdb", "distance_km",
                                      "distance_ld", "relative_speed_km_s")}
        for body, table in tables.items():
            position = table["states"][i]["position_km"]
            sample[body] = [position[k] for k in "xyz"]
        result["samples"].append(sample)
    if with_moon or fetch_moon or lunar_window is not None:
        configuration = dataset["sources"]["asteroid"]["receipt"]["effective_configuration"]
        longer = effective_configuration(identity["spkid"], *lunar_window) if lunar_window is not None else None
        result["lunar"] = acquire_lunar(data / "raw" / "horizons", configuration, tables,
                                        allow_download=fetch_moon, longer=longer)
    encoded = json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
    if len(encoded) > 8 << 20:
        raise ValueError("Export exceeds 8 MiB")
    destination.parent.mkdir(exist_ok=True, parents=True)
    atomic_write(destination, encoded)
    digest = sha256_bytes(encoded)
    atomic_write(destination.with_suffix(".sha256"), digest.encode("ascii"))
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="configs/default.yaml")
    parser.add_argument("--output", type=Path, default=ROOT / "web/public/orbit.json")
    parser.add_argument("--with-moon", action="store_true", help="Require a verified cached lunar ephemeris")
    parser.add_argument("--fetch-moon", action="store_true",
                        help="Allow acquisition of missing lunar reference states and independent Earth states")
    parser.add_argument("--lunar-window", nargs=3, metavar=("START", "STOP", "STEP"),
                        help="Include an independent Earth/Moon arc, for example 30 days at a 2 h step")
    args = parser.parse_args()
    try:
        print("Orbit export SHA-256", export(load_config(args.config), args.output,
                                             with_moon=args.with_moon, fetch_moon=args.fetch_moon,
                                             lunar_window=args.lunar_window))
    except (KeyError, TypeError, OSError, ValueError, ArithmeticError) as error:
        parser.exit(1, f"Export refused: {error}\n")
