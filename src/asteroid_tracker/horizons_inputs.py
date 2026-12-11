"""Shared verification of one small body against the exact upstream archive."""

from .cad_snapshot import read_cad_snapshot
from .paths import child_path
from .profile_inputs import (
    ProfileInputError, cad_raw_verification, collect_encounters, load_enrichment, verify_object,
)
from .sbdb_identity import designation


def verified_inputs(config, data_dir, output_dir, requested):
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
    return obj["identity"], matched[des], {
        "cad": cad, "cad_raw": raw, "normalized_sbdb": normalized,
        "enrichment_summary": enrichment, "verified_sbdb_object": verification,
    }
