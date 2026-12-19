"""Publish an offline catalogue of independently exported Horizons windows."""

import argparse
from decimal import Decimal
import json
from pathlib import Path
import re

from asteroid_tracker.paths import ROOT
from asteroid_tracker.profile_inputs import bounded_bytes
from asteroid_tracker.provenance import atomic_write, json_bytes, sha256_bytes


def catalogue(inputs, output):
    if not 1 <= len(inputs) <= 100:
        raise ValueError("Provide 1 to 100 verified exports")
    entries, files, identities = [], {}, set()
    for path in inputs:
        content = bounded_bytes(path, 8 << 20)
        digest = sha256_bytes(content)
        if bounded_bytes(path.with_suffix(".sha256"), 128).decode("ascii").strip() != digest:
            raise ValueError(f"Export checksum mismatch: {path.name}")
        doc = json.loads(content)
        spkid, designation = doc["spkid"], doc["designation"]
        if (doc["schema"] != 1 or doc["kind"] != "horizons" or not re.fullmatch(r"[0-9]+", spkid)
                or not designation.strip()):
            raise ValueError("Expected a verified Horizons export")
        samples = doc["samples"]
        if not 1 <= len(samples) <= 1000:
            raise ValueError("Invalid sample count")
        first, last = samples[0]["jd_tdb"], samples[-1]["jd_tdb"]
        times = [Decimal(row["jd_tdb"]) for row in samples]
        if not all(t.is_finite() for t in times) or any(a >= b for a, b in zip(times, times[1:])):
            raise ValueError("Invalid sample epochs")
        identity = (spkid, first, last)
        if identity in identities:
            raise ValueError(f"Duplicate catalogue window: {designation}, {first}–{last}")
        identities.add(identity)
        sources = {body: {key: doc["sources"][body][key] for key in ("source", "acquired_at_utc")}
                   for body in ("earth", "asteroid")}
        features = {"cad_encounters": bool(doc.get("cad_comparison", {}).get("events")),
                    "orbital_profile": bool(doc.get("orbital_profile")),
                    "lunar": bool(doc.get("lunar"))}
        file = f"datasets/{digest}.json"
        files[file] = content
        entries.append(dict(designation=designation, spkid=spkid, first_jd_tdb=first,
                            last_jd_tdb=last, sample_count=len(samples), sources=sources,
                            features=features, path=file, sha256=digest))
    # Write immutable datasets first so a partial publish leaves the old index usable.
    for file, content in files.items():
        path = output / file
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(path, content)
    entries.sort(key=lambda e: (e["designation"].casefold(), e["spkid"], Decimal(e["first_jd_tdb"])))
    manifest = json_bytes({"schema": 1, "entries": entries})
    atomic_write(output / "catalogue.json", manifest)
    digest = sha256_bytes(manifest)
    atomic_write(output / "catalogue.sha256", digest.encode("ascii"))
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exports", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, default=ROOT / "web/public")
    args = parser.parse_args()
    try:
        print("Catalogue SHA-256", catalogue(args.exports, args.output))
    except (OSError, ValueError, TypeError, KeyError, ArithmeticError) as error:
        parser.exit(1, f"Catalogue refused: {error}\n")
