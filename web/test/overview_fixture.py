"""Generate clearly synthetic, temporary schema-valid overview browser fixtures.

These two states are NOT observations and must NEVER be shipped as JPL data.
Run in an isolated CI checkout only; this writes web/public/catalogue.json.
"""
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path

public = Path(__file__).resolve().parents[1] / "public"
base = json.loads((public / "demo.json").read_text())
entries = []
for number, shift in ((900001, 0), (900002, 15_000_000)):
    doc = deepcopy(base)
    doc.update(
        kind="horizons",
        designation=f"SYNTHETIC TEST {number}",
        spkid=str(number),
        trajectory_sha256="a" * 64,
        cad_sha256="b" * 64,
        limitations="SYNTHETIC TEST FIXTURE ONLY. No JPL ephemeris or prediction.",
    )
    if shift:
        for sample in doc["samples"]:
            sample["asteroid"][0] = str(float(sample["asteroid"][0]) + shift)
    sources = {}
    for body, command, identity in (
        ("earth", "399", "Earth"),
        ("asteroid", f"DES={number};", doc["designation"]),
    ):
        sources[body] = {
            "source": "NASA/JPL Horizons API",
            "raw": {"sha256": "c" * 64},
            "acquired_at_utc": "2026-01-01T00:00:00Z",
            "requested_identity": {
                "designation": identity,
                "spkid": None if body == "earth" else str(number),
            },
            "resolved_identity": {
                "horizons_command": command,
                "horizons_resolved_target":
                    "Earth (399)" if body == "earth" else identity,
            },
            "effective_configuration": {
                "target": {"command": command},
                "time_selection": {"estimated_maximum_points": len(doc["samples"])},
                "center": "500@10",
                "reference_plane": "ECLIPTIC",
                "reference_system": "ICRF",
                "time_type": "TDB",
                "output_units": "KM-S",
                "vector_corrections": "NONE",
            },
        }
    doc["sources"] = sources
    if number == 900001:
        # Explicitly fabricated lunar samples for UI testing only. These are
        # never presented as genuine Horizons acquisitions or published assets.
        moon_source = deepcopy(sources["earth"])
        moon_source["requested_identity"]["designation"] = "Moon"
        moon_source["resolved_identity"]["horizons_command"] = "301"
        moon_source["resolved_identity"]["horizons_resolved_target"] = "Moon (301)"
        moon_source["effective_configuration"]["target"]["command"] = "301"
        moon_source["raw"]["sha256"] = "d" * 64
        lunar_samples = []
        for i, sample in enumerate(doc["samples"]):
            earth = list(map(float, sample["earth"]))
            theta = 2 * math.pi * i / 14
            relative = [384400 * math.cos(theta), 384400 * math.sin(theta), 0.0]
            lunar_samples.append({
                "jd_tdb": sample["jd_tdb"],
                "position_km": [str(x + y) for x, y in zip(earth, relative)],
                "geocentric_km": list(map(str, relative)),
                "earth_moon_km": "384400",
                "asteroid_moon_km": "500000",
            })
        # A separate, short and visibly rotating arc tests the combined-motion guide.
        arc = deepcopy(lunar_samples[:16])
        for row in arc:
            row.pop("asteroid_moon_km", None)
        earth_arc_source = deepcopy(sources["earth"])
        moon_arc_source = deepcopy(moon_source)
        for source in (earth_arc_source, moon_arc_source):
            source["effective_configuration"]["time_selection"]["estimated_maximum_points"] = len(arc)
        doc["lunar"] = {
            "schema": 1,
            "source": moon_source,
            "samples": lunar_samples,
            "independent_arc": {"earth_source": earth_arc_source,
                                "moon_source": moon_arc_source, "samples": arc},
        }
    raw = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    digest = sha256(raw).hexdigest()
    dataset_path = public / "datasets" / (digest + ".json")
    dataset_path.parent.mkdir(parents=True, exist_ok=True)
    dataset_path.write_bytes(raw)
    entries.append({
        "designation": doc["designation"], "spkid": str(number),
        "first_jd_tdb": doc["samples"][0]["jd_tdb"],
        "last_jd_tdb": doc["samples"][-1]["jd_tdb"],
        "sample_count": len(doc["samples"]),
        "sha256": digest, "path": "datasets/" + digest + ".json",
        "sources": {
            body: {key: sources[body][key] for key in ("source", "acquired_at_utc")}
            for body in ("earth", "asteroid")
        },
        "features": {"cad_encounters": False, "orbital_profile": False, "lunar": number == 900001},
    })
raw = json.dumps({"schema": 1, "entries": entries},
                 separators=(",", ":"), ensure_ascii=False).encode("utf-8")
(public / "catalogue.json").write_bytes(raw)
(public / "catalogue.sha256").write_text(sha256(raw).hexdigest())
print("Synthetic browser fixtures only:", len(entries))

