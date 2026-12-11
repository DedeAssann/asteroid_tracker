"""Acquire reproducible JPL Horizons Cartesian states for one verified object."""

import argparse
import csv
import io
import platform

from asteroid_tracker.cad_snapshot import read_cad_snapshot
from asteroid_tracker.config import load_config
from asteroid_tracker.horizons_cache import cache_location, get_vectors
from asteroid_tracker.horizons_diagnostics import diagnostics
from asteroid_tracker.horizons_request import (
    API_VERSION, DEFAULT_START, DEFAULT_STEP, DEFAULT_STOP, ENDPOINT, HorizonsError,
    effective_configuration,
)
from asteroid_tracker.paths import child_path, directories
from asteroid_tracker.profile_inputs import (
    ProfileInputError, cad_raw_verification, collect_encounters, load_enrichment, verify_object,
)
from asteroid_tracker.provenance import artifact_record, artifact_writer, atomic_write, json_bytes, sha256_bytes
from asteroid_tracker.sbdb_identity import designation

IMPLEMENTATION_VERSION = "0.4.1"


def _verified_identity(config, data_dir, output_dir, requested):
    frame, cad = read_cad_snapshot(config, data_dir)
    raw = cad_raw_verification(config, data_dir, cad)
    objects, normalized, enrichment, entries = load_enrichment(
        child_path(data_dir / "processed", "sbdb_objects.json"),
        child_path(output_dir, "sbdb_enrichment_summary.json"), cad,
    )
    des = designation(requested)
    if not des or des not in objects:
        raise ProfileInputError("designation_not_in_verified_sbdb_enrichment", designation=requested)
    matched = collect_encounters(frame, [des])
    obj = objects[des]
    _, verification = verify_object(
        child_path(data_dir / "raw", "sbdb"), des, obj, matched[des],
        entries[des] if entries is not None else None,
    )
    if raw.get("status") != "verified" or enrichment.get("status") != "verified":
        raise ProfileInputError("incomplete_upstream_provenance", cad=raw, sbdb=enrichment)
    return obj["identity"], {
        "cad": cad, "cad_raw": raw, "normalized_sbdb": normalized,
        "enrichment_summary": enrichment, "verified_sbdb_object": verification,
    }


def _normalized(parsed, receipt, configuration, identity, provenance):
    states = []
    for source in parsed["states"]:
        row = {
            "designation": identity["des"], "spkid": identity["spkid"],
            **source, "center": parsed["metadata"]["center"],
            "reference_plane": parsed["metadata"]["reference_plane"],
            "reference_system": parsed["metadata"]["reference_system"],
            "vector_kind": parsed["metadata"]["vector_kind"],
            "vector_corrections": parsed["metadata"]["vector_corrections"],
            "diagnostics": diagnostics(source),
        }
        states.append(row)
    return {
        "schema_version": 1,
        "software": {"implementation_version": IMPLEMENTATION_VERSION,
                     "python": platform.python_version(), "expected_horizons_api_version": API_VERSION},
        "identity": parsed["identity"],
        "identity_assessment": {
            "status": "verified_target_identity",
            "orbit_solution_equivalence": "not_established_across_services",
            "explanation": (
                "The verified SBDB SPK identifier selected one Horizons small body and the returned "
                "designation matched. This does not establish that both services used identical orbit solutions."
            ),
        },
        "orbit_solution_information": parsed["orbit_solution_information"],
        "requested_configuration": configuration, "returned_metadata": parsed["metadata"],
        "acquired_at_utc": receipt["acquired_at_utc"], "raw_response": receipt["raw"],
        "input_provenance": provenance, "states": states,
    }


def _csv_bytes(dataset):
    fields = [
        "designation", "spkid", "jd_tdb", "calendar_tdb", "x_km", "y_km", "z_km",
        "vx_km_s", "vy_km_s", "vz_km_s", "center", "reference_plane", "reference_system",
        "vector_kind", "vector_corrections", "radius_km", "speed_km_s", "hx_km2_s",
        "hy_km2_s", "hz_km2_s", "h_magnitude_km2_s", "specific_two_body_energy_km2_s2",
    ]
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
    writer.writeheader()
    for state in dataset["states"]:
        d, h = state["diagnostics"], state["diagnostics"]["specific_angular_momentum_km2_s"]
        writer.writerow({
            "designation": state["designation"], "spkid": state["spkid"],
            "jd_tdb": state["jd_tdb"], "calendar_tdb": state["calendar_tdb"],
            **{f"{name}_km": state["position_km"][name] for name in ("x", "y", "z")},
            **{f"{name}_km_s": state["velocity_km_s"][name] for name in ("vx", "vy", "vz")},
            "center": state["center"], "reference_plane": state["reference_plane"],
            "reference_system": state["reference_system"], "vector_kind": state["vector_kind"],
            "vector_corrections": state["vector_corrections"], "radius_km": d["radius_km"],
            "speed_km_s": d["speed_km_s"], "hx_km2_s": h["x"], "hy_km2_s": h["y"],
            "hz_km2_s": h["z"], "h_magnitude_km2_s": h["magnitude"],
            "specific_two_body_energy_km2_s2": d["specific_two_body_energy_km2_s2"],
        })
    return stream.getvalue().encode("utf-8")


def fetch_vectors(config, designation_value, *, start=DEFAULT_START, stop=DEFAULT_STOP,
                  step=DEFAULT_STEP, offline=False, refresh=False):
    if offline and refresh:
        raise ValueError("--offline and --refresh are mutually exclusive")
    data_dir, output_dir = directories(config)
    summary_path = child_path(output_dir, "horizons_vectors_summary.json")
    summary = {
        "schema_version": 1, "software_version": IMPLEMENTATION_VERSION,
        "service": {"name": "NASA/JPL Horizons API", "endpoint": ENDPOINT,
                    "expected_payload_api_version": API_VERSION},
        "mode": "offline" if offline else "refresh" if refresh else "prefer_cache",
        "objects": [], "errors": [],
    }
    with artifact_writer(summary_path):
        try:
            identity, provenance = _verified_identity(config, data_dir, output_dir, designation_value)
            configuration = effective_configuration(identity["spkid"], start, stop, step)
            parsed, receipt, acquisition = get_vectors(
                child_path(data_dir / "raw", "horizons"), identity["des"], identity["spkid"],
                configuration, offline=offline, refresh=refresh,
            )
            if parsed is None:
                raise HorizonsError("missing_offline_cache")
            dataset = _normalized(parsed, receipt, configuration, identity, provenance)
            normalized = json_bytes(dataset)
            key = sha256_bytes(normalized)
            destination = child_path(output_dir, "horizons")
            destination.mkdir(parents=True, exist_ok=True)
            artifacts = {}
            for suffix, content in (("json", normalized), ("csv", _csv_bytes(dataset))):
                path = destination / f"vectors-{key}.{suffix}"
                atomic_write(path, content)
                artifacts[suffix] = artifact_record(path, content)
            summary["objects"].append({
                "identity": identity, "status": "successful", "acquisition_status": acquisition,
                "configuration": configuration,
                "raw_response": artifact_record(cache_location(child_path(data_dir / "raw", "horizons"),
                                                               configuration),
                                                cache_location(child_path(data_dir / "raw", "horizons"),
                                                               configuration).read_bytes()),
                "state_count": len(dataset["states"]), "artifacts": artifacts,
            })
        except (OSError, ValueError, ProfileInputError, HorizonsError) as error:
            summary["errors"].append({"reason": getattr(error, "reason", "execution_failed"),
                                      **getattr(error, "details", {"detail": str(error)})})
        summary["status"] = "successful" if summary["objects"] and not summary["errors"] else "failed"
        atomic_write(summary_path, json_bytes(summary))
    return summary


def main():
    parser = argparse.ArgumentParser(description="Fetch JPL Horizons Cartesian vectors for a verified SBDB object")
    parser.add_argument("--config", default="configs/default.yaml")
    parser.add_argument("--designation", required=True)
    parser.add_argument("--start", default=DEFAULT_START, help="TDB timestamp or JD<number>")
    parser.add_argument("--stop", default=DEFAULT_STOP, help="TDB timestamp or JD<number>")
    parser.add_argument("--step", default=DEFAULT_STEP, help="positive integer followed by d, h, or m")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--offline", action="store_true")
    mode.add_argument("--refresh", action="store_true")
    args = parser.parse_args()
    report = fetch_vectors(load_config(args.config), args.designation, start=args.start, stop=args.stop,
                           step=args.step, offline=args.offline, refresh=args.refresh)
    print(report["status"])
    if report["status"] != "successful":
        parser.exit(1, "Horizons vector acquisition failed. See horizons_vectors_summary.json.\n")


if __name__ == "__main__":
    main()
