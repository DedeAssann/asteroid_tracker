"""Render readable Markdown from a scientific profile."""

from html import escape


def _cell(value):
    if value is None:
        return "—"
    return escape(str(value)).replace("|", "&#124;").replace("\n", " ").replace("\r", " ")


def _table(headers, rows):
    return [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join("---" for _ in headers) + " |",
        *("| " + " | ".join(_cell(value) for value in row) + " |" for row in rows),
    ]


def _param_rows(rows):
    for row in rows:
        yield (row["name"], row["value"], row["units"], row["sigma"], row["availability"], row["ref"])


def render_markdown(profile):
    identity = profile["object"]
    lines = [
        f"# {_cell(identity['fullname'] or identity['des'])}", "",
        f"Primary designation **{_cell(identity['des'])}**, SPK ID **{_cell(identity['spkid'])}**.", "",
        "An em dash marks an unavailable value.", "",
        "## Orbit solution", "",
    ]
    orbit = profile["orbit_solution"]
    if orbit is None:
        lines.extend(["Orbit solution unavailable.", ""])
    else:
        frame = orbit["frame"]
        frame_description = " / ".join(frame[key] for key in ("center", "plane", "system")) if frame else None
        orbit_class = orbit["orbit_class"] or {}
        lines += _table(("Field", "Value"), (
            ("Orbit ID", orbit["orbit_id"]), ("Orbit class", orbit_class.get("name") or orbit_class.get("code")),
            ("Osculation epoch (JD TDB)", orbit["epoch"]), ("Equinox", orbit["equinox"]),
            ("Reference frame", frame_description),
            ("Solution date (JPL Pacific local time)", orbit["soln_date"]),
            ("Earth MOID (au)", orbit["earth_moid"]["value"]),
        ))
        lines += [""] + _table(("Source field", "Value", "Units", "1σ", "Availability", "Reference"), (
            row for name, element in orbit["elements"].items()
            for row in (_param_rows(element["source_entries"]) if element["source_entries"]
                        else [(name, None, None, None, "missing", None)])
        ))
        lines += ["", "### Solution quality", ""] + _table(("Field", "Value", "Units"), (
            (key, entry["value"], entry["units"]) for key, entry in orbit["quality"].items()
        ))
        lines.append("")
    checks = profile["derived_apsis_checks"]
    lines += ["## Derived apsis checks", "", f"Status **{_cell(checks['status'])}**.", ""]
    if checks["status"] == "calculated":
        lines += _table(("Field", "Formula", "Derived", "Units", "Reported", "Reported units",
                         "Calculated − reported", "Comparison"), (
            (name, check["formula"], check["derived_value"], check["unit"], check["reported_value"],
             check["reported_unit"], check["residual"], check["comparison_status"])
            for name in ("q", "ad") for check in [checks[name]]
        )) + [""]
    lines += ["Residuals describe numerical differences and carry no observational uncertainty threshold.",
              "", "## SBDB physical properties", ""]
    physical = profile["physical_properties"]
    if physical["entries"]:
        lines += _table(("Source field", "Value", "Units", "1σ", "Availability", "Reference"),
                        _param_rows(physical["entries"]))
    else:
        lines.append("Physical entries unavailable.")
    lines += ["", "## CAD encounters", ""]
    lines += _table(("Source row", "Date (TDB)", "JD TDB", "Body", "Orbit ID", "Distance (au)",
                     "3σ lower (au)", "3σ upper (au)", "Relative (km/s)", "Infinity (km/s)"), (
        (row["source_record"], *(row["values"][key] for key in (
            "cd", "jd", "body", "orbit_id", "dist", "dist_min", "dist_max", "v_rel", "v_inf",
        ))) for row in profile["cad_encounters"]["records"]
    ))
    prov = profile["provenance"]
    receipt = prov["sbdb_snapshot"]["receipt"]
    lines += ["", "## Provenance", "", f"Chain status **{_cell(prov['status'])}**.", ""]
    lines += _table(("Input", "SHA-256"), (
        ("CAD CSV", prov["cad_csv"]["sha256"]),
        ("Raw CAD", prov["cad_raw"].get("raw", {}).get("sha256")),
        ("Normalized SBDB", prov["normalized_sbdb"]["sha256"]),
        ("Enrichment summary", prov["enrichment_summary"].get("artifact", {}).get("sha256")),
        ("Raw SBDB", receipt["raw"]["sha256"]),
    ))
    lines += ["", f"SBDB acquisition time **{_cell(receipt['acquired_at_utc'])}**.", ""]
    lines.extend(f"- {_cell(reason)}" for reason in prov["reasons"])
    lines += ["", "## Interpretation", ""]
    lines.extend(f"- {note}" for note in profile["interpretation"])
    return "\n".join(lines) + "\n"
