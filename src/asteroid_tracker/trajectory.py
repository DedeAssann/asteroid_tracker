"""Pure, sampled Earth-relative geometry. No integration or interpolation."""

from collections import Counter
from datetime import date
from decimal import Decimal as D, localcontext
from urllib.parse import parse_qs, urlsplit

from .horizons_request import HorizonsError, normalize_step, normalize_time
from .jpl_cad import DEFAULT_ENDPOINT
from .object_profile import CAD_UNITS, cad_encounter
from .pipeline import AU_KM, LUNAR_DISTANCE_KM

AU, LD = D(str(AU_KM)), D(str(LUNAR_DISTANCE_KM))
DAY = D(86400)
# Gregorian ordinal 1 starts at JD 1721425.5.
ORIGIN = D("1721424.5") + date(1800, 1, 1).toordinal()


def _relative(a, b):
    def difference(field, names):
        return [D(a[field][k]) - D(b[field][k]) for k in names]

    r = difference("position_km", ("x", "y", "z"))
    v = difference("velocity_km_s", ("vx", "vy", "vz"))
    distance = sum(x*x for x in r).sqrt()
    speed = sum(x*x for x in v).sqrt()
    g = sum(x*y for x, y in zip(r, v))
    return {
        "jd_tdb": a["jd_tdb"], "calendar_tdb": a["calendar_tdb"],
        **{f"r{k}_km": str(x) for k, x in zip("xyz", r)},
        **{f"rv{k}_km_s": str(x) for k, x in zip("xyz", v)},
        "distance_km": str(distance), "distance_au": str(distance/AU),
        "distance_ld": str(distance/LD), "relative_speed_km_s": str(speed),
        "radial_speed_km_s": str(g/distance) if distance else None,
        "g_km2_s": str(g),
    }


def synchronize(asteroid, earth, selection):
    """Both inputs have passed the individual v0.4.1 frame and identity checks."""
    for key in ("center", "reference_plane", "reference_system", "units", "time_type",
                "vector_kind", "vector_corrections", "table_format"):
        if asteroid["metadata"][key] != earth["metadata"][key]:
            raise HorizonsError("incompatible_metadata", field=key)
    count = selection["estimated_maximum_points"]
    if any(len(p["states"]) != count for p in (asteroid, earth)):
        raise HorizonsError("incomplete_grid", expected=count)
    start = normalize_time(selection["start"])
    step = normalize_step(selection["step"])[1]
    result = []
    with localcontext() as ctx:
        ctx.prec = 40
        first = start.comparable / DAY + (ORIGIN if start.kind == "calendar_tdb" else 0)
        for i, (a, b) in enumerate(zip(asteroid["states"], earth["states"])):
            jd = D(a["jd_tdb"])
            if jd != D(b["jd_tdb"]) or a["calendar_tdb"] != b["calendar_tdb"]:
                raise HorizonsError("epoch_mismatch", index=i)
            # Allow one printed JD digit against the ideal grid only, never between bodies.
            if abs(jd - (first + i*step/DAY)) > D("1e-9"):
                raise HorizonsError("unexpected_grid_epoch", index=i)
            result.append(_relative(a, b))
    return result


def minima(rows, step):
    distances = [D(row["distance_km"]) for row in rows]
    g = [D(row["g_km2_s"]) for row in rows]
    smallest = min(distances)
    ties = [i for i, d in enumerate(distances) if d == smallest]
    i = ties[0]
    boundary = 0 in ties or len(rows)-1 in ties
    candidates = []
    for k in range(1, len(rows)-1):
        if distances[k] < min(distances[k-1], distances[k+1]):
            candidates.append({"index": k, "neighbors": [k-1, k+1],
                               "approach_then_recede": g[k-1] < 0 < g[k+1]})
    return {
        "sampled_minimum": {**rows[i], "sample_index": i, "tied_indices": ties,
                            "sampling_step": step, "window_limited": boundary,
                            "at_boundary": i in (0, len(rows)-1)},
        "local_minima": candidates,
        "negative_to_positive_g_intervals": [[k, k+1] for k in range(len(rows)-1)
                                             if g[k] < 0 < g[k+1]],
        "refinement": {"status": "refinement_unavailable", "reason": "sampled_grid_only"},
    }


def earth_query(request):
    """Only infer the body from a verified, unambiguous original and final query."""
    url = urlsplit(request["final_url"])
    return (request.get("endpoint") == DEFAULT_ENDPOINT
            and url.scheme == "https" and url.netloc == "ssd-api.jpl.nasa.gov"
            and url.path == "/cad.api"
            and parse_qs(url.query, keep_blank_values=True).get("body") == ["Earth"]
            and [p["value"] for p in request["parameters"] if p["name"] == "body"] == ["Earth"])


def compare(encounters, inferred, rows, candidates, hashes):
    """Match only mutually unique events strictly inside adjacent-sample brackets."""
    times = [D(row["jd_tdb"]) for row in rows]
    events = []
    for number, row in encounters:
        event = cad_encounter(number, row)
        values = event["values"]
        body = values["body"]
        event.update(horizons_sha256=hashes, solution="solution_equivalence_not_established")
        events.append(event)
        if body != "Earth" and not (body is None and inferred):
            event["status"] = "earth_not_established"
            continue
        event["body_evidence"] = "cad_row" if body else "verified_earth_query"
        if values["jd"] is None:
            event["status"] = "missing_or_invalid_epoch"
            continue
        t = D(values["jd"])
        if not times[0] < t < times[-1]:
            event["status"] = "outside_or_at_sample_window_boundary"
            continue
        event["indices"] = [c["index"] for c in candidates if c["approach_then_recede"]
                            and times[c["index"]-1] < t < times[c["index"]+1]]
    uses = Counter(i for e in events for i in e.get("indices", []))
    for event in events:
        if "status" in event:
            continue
        indices = event["indices"]
        if not indices:
            event["status"] = "no_bracketed_candidate"
        elif len(indices) != 1 or uses[indices[0]] != 1:
            event["status"] = "ambiguous"
        else:
            i = indices[0]
            values = event["values"]
            with localcontext() as ctx:
                ctx.prec = 40
                delta = None
                if values["dist"] is not None:
                    delta = str(D(rows[i]["distance_km"]) - D(values["dist"]) * AU)
                event.update(
                    status="matched_sample", sample_index=i,
                    sample_minus_cad_seconds=str((times[i] - D(values["jd"])) * DAY),
                    sample_minus_cad_km=delta,
                )
    return {"units": CAD_UNITS, "bounds": "CAD-only reported 3-sigma distances", "events": events}
