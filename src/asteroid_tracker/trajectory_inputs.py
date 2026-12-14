"""Single acquisition and verification path for analysis and offline replay."""

from .horizons_cache import get_vectors
from .horizons_inputs import verified_inputs
from .horizons_request import HorizonsError, earth_configuration, effective_configuration
from .paths import child_path
from .trajectory import AU, LD, compare, earth_query, minima, synchronize

VERSION = "0.4.2"


def trajectory_inputs(config, designation, start, stop, step, offline, refresh, data, output, acquisitions, *,
                      orbit_profile=None):
    identity, encounters, provenance = verified_inputs(config, data, output, designation, orbit_profile=orbit_profile)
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
        acquisitions[name] = status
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
    return dataset, tables
