# Asteroid Tracker

Portable scientific Python project for exploring **near-Earth object (NEO) close approaches** using official NASA/JPL SSD/CNEOS data.

## Current milestone — v0.4.5 lunar reference and scientific Orbit Explorer

[Run the interactive 3D viewer and export verified samples](web/README.md).
The browser uses a static dataset. The included Aster 01 example is synthetic.
From web/ run `npm ci` and `npm run dev` with Node 24. To use real data,
run `python manage.py export-orbit --current` at the repository root after a
successful v0.4.2 trajectory run, then restart Vite.

## Reproducible development environment

Use the [Docker workflow](docs/containers.md) for Python 3.13, Node.js 24,
frontend builds and headless browser tests. The [visual identity](docs/visual-identity.md)
describes the approved Orbit Explorer design.

## Python pipeline

The first version intentionally focuses on a small, reproducible pipeline:

1. query the JPL SBDB Close-Approach Data (CAD) API;
2. cache the raw JSON response locally;
3. validate the API payload/version;
4. normalize the records into a CSV table;
5. derive useful physical quantities, including km and lunar distances;
6. produce a compact JSON summary;
7. test the parser offline.

The default query retrieves Earth close approaches by NEOs over the next 30 days, within **0.05 au**, sorted by nominal approach distance.

> A close approach is **not** the same thing as an impact threat. This project does not currently estimate impact probability. A later version may integrate JPL Sentry for that purpose.

## Data source

NASA/JPL SSD/CNEOS — SBDB Close-Approach Data API  
https://ssd-api.jpl.nasa.gov/doc/cad.html

The JPL API is treated as the scientific source of truth. The client checks the advertised API version before parsing and stores the raw response so results can be traced back to the source payload.

## Quick start

Python **3.10+**.

### Windows

```powershell
python manage.py setup
python manage.py download
python manage.py run
python manage.py analyze
python manage.py test
```

### Conda / Colab / ENSMA

In Google Colab, `manage.py` now detects the notebook runtime automatically and uses the current Python interpreter instead of creating a nested virtual environment.

```bash
python manage.py setup
python manage.py download
python manage.py run
python manage.py analyze
python manage.py test
```

If a broken `.venv` was created by an older version of the project in the current Colab session, remove it once before retrying:

```bash
rm -rf .venv
```

The explicit `--current` flag remains available for Conda or other managed environments.

To refresh the locally cached JPL payload:

```bash
python manage.py download --force
```

## Outputs

After a successful run:

```text
data/raw/cad_close_approaches.json
data/processed/cad_close_approaches.csv
outputs/summary.json
outputs/analysis_summary.json
outputs/figures/closest_approaches.png
```

These generated files are ignored by Git and can be recreated from the API.

The processed table adds, when possible:

- nominal distance in au;
- distance in km;
- distance in lunar distances;
- relative velocity in km/s;
- diameter in metres when JPL provides a measured/estimated diameter.

## Offline closest-approach analysis

Once the processed CSV exists, run:

```bash
python manage.py analyze
# Optional, just like the v0.1 commands:
python manage.py analyze --current --config configs/default.yaml
```

This command makes **no network requests** and does not run the downloader or
normalizer. The existing `setup`, `download`, `run`, `test`, and `check-secrets`
commands retain their behavior. Paths follow the existing configuration and
`SCI_DATA_DIR` / `SCI_OUTPUT_DIR` overrides. Matplotlib is the only new direct
dependency; rendering uses the headless Agg canvas on Windows, WSL and Colab.

The ranking contains up to ten **encounters**, not ten distinct asteroids, sorted
by finite, nonnegative nominal `dist` in au. Ties use lexical designation, numeric
JD (missing last), calendar date, orbit ID, body, then original 1-based CSV record
order. Missing text sorts as an empty string except designation (missing last).
Exact duplicate encounters are retained. Identical input bytes and configuration
produce the same JSON; no current timestamp or relative-date evaluation is added.

Distances are recalculated from `dist`, `dist_min`, and `dist_max`, ignoring any
previously derived LD columns. The conversion is
`distance_ld = distance_au * 149597870.7 / 384400.0`:
1 au = 149,597,870.7 km and this project uses a fixed mean lunar distance of
384,400 km (not the instantaneous Earth–Moon separation). According to the
[JPL CAD field definitions](https://ssd-api.jpl.nasa.gov/doc/cad.html), `dist_min`
and `dist_max` are the minimum and maximum **3-sigma** approach distances.
They are not converted into symmetric errors or impact probabilities.
Dates remain in TDB; no UTC conversion is performed.

Missing or invalid nominal distances exclude a record from the ranking, while
zero is retained as a numerical value without interpreting it as an impact.
Missing uncertainty bounds remain JSON `null`; available endpoints are plotted
individually. Nonfinite, nonnumeric and negative distances are invalid. Finite
but inconsistent bounds are retained and flagged in JSON and omitted from the
plot. No missing uncertainty is fabricated. Empty/header-only CSVs, including
the blank CSV produced by v0.1 for zero records, yield an empty ranking and an
explicit no-data figure. A nonempty table without `dist` fails clearly.

`analysis_summary.json` records:

- the input CSV's absolute path, SHA-256, byte size and columns;
- all records analyzed, rankable, excluded and selected;
- missing counts for all input columns plus expected analysis fields (an absent
  expected column counts as missing for every record), separate invalid numeric
  counts, and inconsistent-bound counts across the entire input;
- the unit constants, tie-breaking rule and ranked records with nominal and
  lower/upper 3-sigma distances in LD;
- the current configured query, when available, explicitly **unverified for this
  input**. v0.1 does not persist the historical download query or retrieval time,
  so `now` and `+30` cannot establish the dates of a cached dataset.

The figure describes only the supplied dataset and its selection filters. It is
**not a danger ranking** and provides no impact-risk estimate. This increment
adds no SBDB enrichment, Horizons, Sentry, dashboard, or additional rankings.

Tests use synthetic local CSVs, independent numerical conversion references,
ties, nulls, invalid values, partial bounds, empty inputs and a subprocess with
network connections blocked. Run the full suite with `python manage.py test`.

## Offline close-approach kinematics (v0.2.2)

Use the existing processed CSV; this command never downloads or normalizes data:

```bash
python manage.py analyze-velocity
# If you know the input contains Earth encounters but it has no body column:
python manage.py analyze-velocity --assume-body Earth
# Optional configuration and interpreter selection:
python manage.py analyze-velocity --current --config configs/default.yaml
```

No new dependencies are required. Existing commands and artifacts are preserved.
The new files are:

```text
outputs/figures/velocity_distribution.png
outputs/figures/distance_vs_velocity.png
outputs/figures/relative_vs_infinity_velocity.png
outputs/velocity_analysis_summary.json
```

All input encounters are considered, including repeated objects; there is no
ranking or top-ten truncation. Each observable has its own valid population:

- The relative-velocity histogram uses every valid `v_rel`, with sample count,
  median and minimum–maximum range. Ten equal-width bins span zero to the sample
  maximum (zero-only samples use a 0–1 km/s plotting interval).
- The distance–velocity scatter uses rows with valid `dist` and `v_rel`.
  Distance is recomputed from au using the existing fixed LD convention.
- The velocity comparison uses rows with both `v_inf` (horizontal axis) and
  `v_rel` (vertical axis), with equal axis scales and a 1:1 reference line.

The JSON reports count, mean, median, minimum and maximum for each observable,
plot sample sizes, input SHA-256/path/byte size/columns, completeness categories,
body assumptions, and all encounter-level residuals or skip reasons. Statistics
are descriptive of this selected CSV, not a debiased asteroid population.
Mixed bodies are included in descriptive plots; body counts are reported in JSON.
Neither speed nor distance is a hazard score.

### Earth two-body consistency diagnostic

For eligible Earth encounters, compute

```text
r = dist_au * 149597870.7 km
R = v_rel² - v_inf² - 2 * 398600.4418 / r   [km²/s²]
```

Here `mu_E = 398600.4418 km³/s²`, and `r` is nominal **center-to-center distance**,
not altitude. In an isolated Earth–massless-object two-body model, conservation
of specific orbital energy implies R near zero. This is a **simplified
consistency check**, not independent validation of JPL's numerical trajectory.
Other bodies, non-two-body effects, the CAD velocity definitions and rounding
can affect this relation. The [JPL CAD documentation](https://ssd-api.jpl.nasa.gov/doc/cad.html)
defines `v_rel` relative to the approach body and `v_inf` relative to a massless
body. We do not fit a trajectory, infer velocity uncertainties, propagate distance
bounds as velocity errors, or turn residuals into impact probabilities.

Signed and absolute residual statistics are included, together with the count of
evaluated Earth encounters where `v_rel < v_inf`. No observational uncertainties
or physical acceptance tolerance are supplied, so **no pass/fail verdict** is
assigned to JPL records. Numerical tests use exact synthetic two-body references.

The CSV `body` label is authoritative for selection (case-insensitive Earth).
When absent, the body remains unknown unless `--assume-body Earth` is explicitly
provided. That assumption fills missing bodies only, never overrides a recorded
non-Earth body, and is counted and saved per event. The current configured query
is unverified context, not evidence about an older cached CSV; it does not trigger
Earth classification. This matters because single-body CAD results can omit
`body`, and v0.1 did not preserve historical query metadata.

### Invalid data and reproducibility

Numeric fields are classified independently as valid, missing, nonnumeric,
nonfinite, or negative; counts sum to the total records for each field. Empty
cells and null tokens (`null`, `none`, `na`, `n/a`, case-insensitive) are missing;
explicit `NaN`/infinities are nonfinite. Missing columns are counted and listed.
Finite zero velocities and zero distances remain usable for descriptive plots,
but zero distance cannot enter the energy formula. Negative, nonnumeric and
nonfinite values are excluded only from calculations requiring that field.
Unrepresentable derived LD values are counted separately. Energy overflow is
reported as a numerical-range error, never serialized as NaN or infinity.

One primary energy status is recorded per row, in this precedence order:
unknown body, non-Earth, missing/invalid input, zero distance, numerical-range
error, or evaluated. Statistics with no observations are `null` with count zero;
empty CSVs (including v0.1's blank zero-record file) and entirely invalid samples
produce labeled no-data figures. A nonempty CSV with none of `dist`, `v_rel`,
`v_inf` fails clearly. No values or uncertainties are imputed.

The same bytes, paths, configuration and explicit assumption produce identical
JSON. The SHA-256 covers exactly the bytes read once for analysis. Plotting uses
Agg without a GUI. WSL and Colab use the same pathlib-based paths and existing
`SCI_DATA_DIR` / `SCI_OUTPUT_DIR` overrides. PNG bytes may vary with Matplotlib
and font versions. No SBDB, Horizons, Sentry or interactive dashboard is added.

### Colab validation of this increment

In a fresh Colab notebook, run these cells. Cloning and installing dependencies
need network access; the tests and analysis use local data only.

```python
!git clone --branch feat/v0.2.2-close-approach-kinematics https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q
```

For a self-contained **synthetic** smoke test (not real JPL observations), use
isolated directories so an existing processed CSV is not overwritten:

```python
from pathlib import Path
import os

root = Path.cwd() / "work" / "colab_kinematics_validation"
processed = root / "data" / "processed"
processed.mkdir(parents=True, exist_ok=True)
(processed / "cad_close_approaches.csv").write_text(
    "des,dist,v_rel,v_inf,body\n"
    "SYNTHETIC-A,0.01,8,7,Earth\n"
    "SYNTHETIC-B,0.02,12,11,Earth\n"
    "SYNTHETIC-C,0.03,9,,Earth\n",
    encoding="utf-8",
)
os.environ["SCI_DATA_DIR"] = str(root / "data")
os.environ["SCI_OUTPUT_DIR"] = str(root / "outputs")
!python manage.py analyze-velocity --current
```

Inspect the artifacts and provenance:

```python
import hashlib
import json
from IPython.display import Image, display

out = root / "outputs"
report = json.loads((out / "velocity_analysis_summary.json").read_text())
assert report["records_analyzed"] == 3
assert report["energy_consistency"]["records_evaluated"] == 2
assert report["input_provenance"]["sha256"] == hashlib.sha256(
    (processed / "cad_close_approaches.csv").read_bytes()
).hexdigest()
for name in ("velocity_distribution", "distance_vs_velocity", "relative_vs_infinity_velocity"):
    display(Image(filename=str(out / "figures" / f"{name}.png")))
```

For real-data validation, point `SCI_DATA_DIR` at your existing cached processed
CSV directory and `SCI_OUTPUT_DIR` at a separate validation output directory.
Use the Earth assumption only if the original query body is known. No download
command is needed. Automated CLI tests block socket connections, check repeated
JSON, and verify that previous outputs and input bytes are unchanged.

## v0.2.3 — Absolute magnitude and diameter

```bash
python manage.py analyze-physical
```

This command reads the existing `data/processed/cad_close_approaches.csv`.
It writes `outputs/physical_analysis_summary.json` and four PNGs under
`outputs/figures`. Use `--config`, `SCI_DATA_DIR`, or `SCI_OUTPUT_DIR`
with the same path conventions as the other analyses. Rendering uses Agg
and all analysis is offline.

| Figure | Population and quantities |
| --- | --- |
| `absolute_magnitude_distribution.png` | Encounters with valid H, annotated with count, median and range |
| `diameter_completeness.png` | Identified objects, counted once each across all encounters |
| `diameter_albedo_sensitivity.png` | Theoretical curves on a fixed reference grid from H = 10 to 35 mag |
| `h_vs_known_diameter.png` | Encounters with valid H and positive JPL CAD diameter, with reported ±1σ where present |

H is absolute magnitude in magnitudes, defined at standardized observing
geometry. It does not give the apparent brightness during an Earth encounter.
Finite negative H is allowed. Catalog diameter must be finite and positive.
A finite, nonnegative `diameter_sigma` is a reported absolute 1-sigma
uncertainty in km. An absent or invalid sigma leaves the point visible
without error bars. Both quantities come from the same CSV record.

The reference curves use the uniform-surface spherical photometric model:

```text
D_km = 1329 / sqrt(pV) * 10**(-H/5)
```

The geometric albedos pV = 0.05, 0.14 and 0.25 are hypothetical and dimensionless.
They illustrate sensitivity to surface reflectivity. No object is assigned an
albedo or a photometric diameter. The curves are separate from the JPL catalog
diameters and do not represent empirical uncertainty bands. H and the model
assumptions also contribute uncertainty. The analysis makes no hazard inference.
See the [CNEOS size estimator](https://cneos.jpl.nasa.gov/tools/ast_size_est.html)
and the [JPL CAD field documentation](https://ssd-api.jpl.nasa.gov/doc/cad.html).

Object coverage groups exact trimmed `des` labels. For rows with no designation,
`fullname` can link to a single designation observed in the CSV or form its own
group if there is no such link. Ambiguous or absent identifiers are counted
separately. An object is known if any encounter supplies a valid diameter,
invalid if it has unusable values but no valid diameter, and missing if all of
its entries are missing. Repeated encounters still contribute individually to
the H distribution and scatter. Undocumented aliases can affect the object count.

Missing fields and blank cells are tracked. Invalid numeric values are broken out
by reason. The ingestion pipeline can coerce unusable source values to blanks
before this analysis sees them. The JSON records the CSV columns and SHA-256 of
the exact bytes read. Query filters, discovery bias toward easier-to-detect
objects, and selective follow-up for diameter determination limit the sample.
The coverage describes this CSV and cannot establish the fraction of all
asteroids with known diameters.

### Colab validation with an actual cached JPL CSV

In a fresh notebook, clone the feature branch containing this increment and run
the suite. Clone and setup need network access.

```python
!git clone --branch feat/v0.2.3-physical-analysis https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q
```

Upload your existing processed JPL CAD CSV when prompted. This example copies
it to an isolated local directory. For an existing mounted cache, set
`SCI_DATA_DIR` to the parent of its `processed` directory instead.

```python
from pathlib import Path
from google.colab import files
import os

uploaded = files.upload()
source = Path("/content/physical-validation/data/processed/cad_close_approaches.csv")
source.parent.mkdir(parents=True, exist_ok=True)
source.write_bytes(uploaded["cad_close_approaches.csv"])
os.environ["SCI_DATA_DIR"] = str(source.parent.parent)
os.environ["SCI_OUTPUT_DIR"] = "/content/physical-validation/outputs"
!python manage.py analyze-physical --current
```

```python
import hashlib
import json
from IPython.display import Image, display

out = Path(os.environ["SCI_OUTPUT_DIR"])
report = json.loads((out / "physical_analysis_summary.json").read_text())
assert report["input_provenance"]["sha256"] == hashlib.sha256(source.read_bytes()).hexdigest()
objects = report["identified_objects"]
assert sum(objects["diameter_coverage"].values()) == objects["count"]
print(report["encounters"], objects)
for name in (
    "absolute_magnitude_distribution", "diameter_completeness",
    "diameter_albedo_sensitivity", "h_vs_known_diameter",
):
    display(Image(filename=str(out / "figures" / f"{name}.png")))
```

## v0.2.4 — Scientific provenance

The existing commands record a local chain from the HTTP request to the
scientific outputs:

```bash
python manage.py download
python manage.py run
python manage.py analyze
python manage.py analyze-velocity
python manage.py analyze-physical
```

With the default names, the raw sidecar is
`data/raw/cad_close_approaches.json.acquisition.json` and the processed sidecar
is `data/processed/cad_close_approaches.csv.processing.json`. Both default
directories and customizable artifact names work with the same path settings as
the data files.

### Sidecar schema v1

| Location | Meaning |
| --- | --- |
| Acquisition `request` | Initial endpoint and ordered, decoded query parameters from the actual prepared HTTP request. `final_url` records the request URL after redirects, with user information, fragments and undocumented query values removed or redacted. Keep credentials out of configured URL paths and public CAD parameters. |
| Acquisition `request.relative_date_inputs` and `request.final_relative_date_inputs` | Relative input literals such as `now` and `+30`. The client does not resolve them or know the exact bounds used internally by JPL. |
| Acquisition `acquired_at_utc` | ISO 8601 UTC client time after receiving and validating a new response, before local publication. The sidecar also records the source, CAD API version, returned record count, and the raw artifact descriptor. |
| Acquisition `download_status` | `new_acquisition` identifies the event that created the sidecar. A subsequent `cache_hit` is reported by the command and does not change the acquisition time or original request. |
| Processing `processed_at_utc` | ISO 8601 UTC client time after creating the CSV bytes, before local publication. The sidecar records the normalization settings, Python and pandas versions, normalization and implementation versions, row count, and raw and CSV artifact descriptors. |
| Artifact descriptor | Historical path, byte count and SHA-256 of exactly the bytes saved or consumed. Paths are informative. A relocated archive remains verifiable. Hash matches establish local byte identity relative to a receipt. They do not authenticate the external source. |
| Processing `acquisition` | Snapshot of the acquisition receipt verified against the raw bytes at processing time, or a `missing` status for a legacy raw file. |
| Analysis `input_provenance.chain` | All three analyses verify the local CSV hash and row count against the processing receipt, then check the embedded acquisition linkage. `complete` means the CSV was checked during analysis and the raw acquisition was checked at processing time. Archive verification against the raw file itself is shown below. |
| Analysis `analysis_execution` | Each execution is offline. Reports omit execution timestamps so reruns against the same CSV, receipts and analysis options remain deterministic. Reprocessing creates a new processing timestamp and receipt. |

A default download reuses existing raw data and verifies its receipt when
available. Legacy raw files with no receipt remain usable, with unknown
historical request details. A hash mismatch or unusable acquisition receipt
blocks the cache hit and processing, with no automatic network refresh. Restore
a matching pair or explicitly issue `download --force` for a new acquisition.
An analysis can still use a standalone readable CSV with missing, invalid or
stale processing metadata. Its chain is marked incomplete and historical query
details are withheld. Existing distance and velocity reports can still show
current configuration as explicitly unverified context.

### Interrupted writes and recovery

Writers stage and flush a receipt before atomically replacing the data file.
They then replace the committed receipt with the staged receipt. If a write
stops before the data replacement, the old data and receipt remain usable. If
it stops after replacement, the matching `.pending` receipt is recognized by
hash and labeled as pending. A cache hit can promote a matching acquisition
receipt. Re-run the pipeline to publish a processing receipt after an
interruption. A failed HTTP request or an invalid new response leaves the
existing raw file and receipt intact.

Writers use an exclusive `.provenance.lock` directory. After an abrupt process
termination, confirm that no writer is active before removing a leftover
lock directory. Keep both receipts while recovering and preserve whichever
matches the data. A leftover temporary file from a killed writer can be
removed once activity has stopped. If neither receipt matches, restore the
archived pair, explicitly acquire new raw data, or reprocess a verified raw
file as appropriate. These guarantees rely on atomic same-directory
replacement on the local filesystem. Use the local Colab filesystem for
processing, then copy both artifacts and their receipts to durable storage.

### Verify an archive in Colab

Clone the feature branch containing v0.2.4 and install the project:

```python
!git clone --branch feat/v0.2.4-scientific-provenance https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q
```

Copy your archive's `raw` and `processed` directories, including their receipts,
to `/content/cad-archive`. Run the three analyses against that CSV. To assemble
a new chain, start with an empty archive directory and uncomment the optional
download and processing commands. Archive the resulting data and both receipts.
Repeating a live query at a later date is a new acquisition even when its query
text is identical.

```python
import os

os.environ["SCI_DATA_DIR"] = "/content/cad-archive"
os.environ["SCI_OUTPUT_DIR"] = "/content/cad-validation"
# For a new acquisition in an empty archive, uncomment these commands.
# !python manage.py download --current
# !python manage.py run --current
# !python manage.py download --current  # Demonstrate a cache hit.
!python manage.py analyze --current
!python manage.py analyze-velocity --current
!python manage.py analyze-physical --current
```

```python
from hashlib import sha256
import json
from pathlib import Path

root = Path(os.environ["SCI_DATA_DIR"])
raw = root / "raw/cad_close_approaches.json"
csv = root / "processed/cad_close_approaches.csv"
out = Path(os.environ["SCI_OUTPUT_DIR"])
acquisition = json.loads(raw.with_suffix(".json.acquisition.json").read_bytes())
processing = json.loads(csv.with_suffix(".csv.processing.json").read_bytes())
raw_digest = sha256(raw.read_bytes()).hexdigest()
csv_digest = sha256(csv.read_bytes()).hexdigest()

assert acquisition["raw"]["sha256"] == processing["raw"]["sha256"] == raw_digest
assert processing["acquisition"]["metadata"] == acquisition
assert processing["csv"]["sha256"] == csv_digest
for name in ("analysis_summary", "velocity_analysis_summary", "physical_analysis_summary"):
    report = json.loads((out / f"{name}.json").read_bytes())
    provenance = report["input_provenance"]
    assert provenance["sha256"] == csv_digest
    assert provenance["chain"]["status"] == "complete"
    assert provenance["chain"]["processing"]["metadata"] == processing
print(acquisition["acquired_at_utc"], acquisition["request"]["relative_date_inputs"])
```

When using a legacy archive, run the analysis and inspect the incomplete status
instead of expecting these assertions to pass. Retain the original raw bytes,
CSV bytes and both sidecars for a complete archive. Use the recorded Python
and pandas versions and CSV line terminator when checking byte-for-byte regeneration.

## v0.3.1 — SBDB object enrichment

```bash
python manage.py enrich-sbdb --limit 5
python manage.py enrich-sbdb --limit 5 --offline
python manage.py enrich-sbdb --limit 5 --refresh
```

The command selects unique trimmed CAD `des` strings in CSV order, keeping
the first record index and the encounter count for each selected designation.
Absent identifiers and null tokens are counted as `missing_designation`.
Control characters, wildcard characters and overlong identifiers are counted
as `invalid_designation`. Leading zeros, case and internal whitespace are
preserved. The limit defaults to 5 and accepts 1–50. The CSV limit is 32 MiB.

Each uncached designation gets a single sequential request to the
[JPL SBDB API v1.3](https://ssd-api.jpl.nasa.gov/doc/sbdb.html) with `des`,
`phys-par=1` and `full-prec=1`. Connect and read timeouts are 5 and 10
seconds per operation. The body is streamed with a 1 MiB cap and an elapsed
time check. Requests have no automatic retries or redirect following.

A join requires an exact match to the trimmed returned primary `object.des`
and a decimal-string `spkid` supplied by SBDB. SPK IDs are returned identifiers,
with no independent CAD-side comparison. An alias, absent object, ambiguous
candidate list or identity mismatch cannot establish a join. There is no
heuristic name matching. In a partially successful run, individual failures
and unresolved objects are in the summary, and the command still writes the
successful records. Check the summary counts for completeness.

### Cache and provenance

- `data/raw/sbdb/<sha256-of-designation>.json` stores the exact response body
  for each verified designation. The adjacent `.sbdb-acquisition.json`
  receipt (schema 1) records raw SHA-256, byte count and historical path,
  UTC acquisition time, source, API version, actual prepared parameters,
  sanitized final URL, requested designation and returned identity evidence.
- A cache hit rechecks the receipt, bytes and designation evidence. It
  preserves the original acquisition time. The runtime
  `acquisition_status` is separate from the event in the receipt. Offline
  mode reports cache misses and makes no HTTP requests. An invalid cache
  requires explicit `--refresh` or restoration of a matching pair.
- Refresh replaces the active pair after a newly verified result and retains
  the prior verified pair under `raw/sbdb/history/`. A failed refresh leaves
  the active pair intact. History is retained until manually archived or
  removed. The cache uses the CAD provenance writer lock and pending-receipt
  recovery protocol above. Keep matching raw files and receipts together.
- `data/processed/sbdb_objects.json` contains the verified records.
  `outputs/sbdb_enrichment_summary.json` contains selection counts, per-object
  decisions and acquisition/cache states, response hashes when a response was
  parsed, availability, software versions, CAD provenance and the normalized
  output hash. Unresolved responses with usable bodies are hashed in the
  summary, with no raw cache entry. For a cached CSV with no provenance
  sidecar, the enrichment report identifies the CAD chain as incomplete.

The client, identity checks, cache, normalizer and CLI are implemented in
`sbdb_client.py`, `sbdb_identity.py`, `sbdb_cache.py`,
`sbdb_normalization.py` and `scripts/enrich_sbdb.py`, respectively.

### Scientific fields and interpretation

The normalized output retains identity, orbit class, orbit solution ID and
date, epoch of osculation, covariance epoch when reported, observation and
fit metadata, and the source orbital elements and uncertainties. Elements
describe heliocentric ecliptic osculating orbits at the reported JD TDB epoch.
The source equinox is retained with the documented IAU76/80 ecliptic frame.
Epoch, equinox, solution date and UTC receipt time describe different things.
Comparing elements across epochs requires accounting for the epoch difference.
The Earth MOID is a geometric minimum distance between orbits and does not
describe a particular encounter or its probability.

Physical entries retain source names, units, references and uncertainties.
Examples include absolute magnitude, diameter, geometric albedo, rotation
period and spectral type when available. Valid numerics are retained as
source-precision strings. Unavailable or invalid values are represented by
null and an availability status. Repeated measurements are kept in source
order. A missing orbit or physical-parameter section is null. The local
hashes verify the bytes against their receipts. They do not authenticate the
source or guarantee that the current SBDB solution matches the historical
CAD solution.

### Google Colab validation with real SBDB responses

Run in a fresh notebook. The online step needs network access to JPL. To use
an existing CAD archive, copy its `raw` and `processed` directories under
`SCI_DATA_DIR` before running the commands. A CSV by itself also works.

```python
!git clone --branch feat/v0.3.1-sbdb-enrichment https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q

import os
os.environ["SCI_DATA_DIR"] = "/content/asteroid-v031/data"
os.environ["SCI_OUTPUT_DIR"] = "/content/asteroid-v031/outputs"
# For a fresh CAD dataset, run the next two lines.
!python manage.py download --current
!python manage.py run --current
!python manage.py enrich-sbdb --current --limit 5
```

```python
from hashlib import sha256
import json
from pathlib import Path

data = Path(os.environ["SCI_DATA_DIR"])
report_file = Path(os.environ["SCI_OUTPUT_DIR"]) / "sbdb_enrichment_summary.json"
normalized = data / "processed/sbdb_objects.json"
online = json.loads(report_file.read_bytes())
assert online["counts"]["successful"] > 0, online["objects"]
assert sha256(normalized.read_bytes()).hexdigest() == online["normalized_output"]["sha256"]
for item in online["objects"]:
    if item["status"] != "successful":
        print(item["des"], item["status"], item["identity_resolution"], item.get("reason"))
        continue
    metadata = item["sbdb_response"]
    raw = data / "raw/sbdb" / Path(metadata["raw"]["path"]).name
    assert sha256(raw.read_bytes()).hexdigest() == metadata["raw"]["sha256"]
    assert item["des"] == metadata["identity_resolution"]["returned_identifiers"]["des"]
before = normalized.read_bytes()
!python manage.py enrich-sbdb --current --limit 5 --offline
offline = json.loads(report_file.read_bytes())
assert offline["counts"]["cached"] == online["counts"]["successful"]
assert normalized.read_bytes() == before
```

## v0.3.2 — Scientific object profiles

```bash
python manage.py profile-objects --offline
python manage.py profile-objects --offline --designation "2026 WZ4"
```

The command always runs offline. It reads `sbdb_objects.json` and the
configured CAD CSV, then uses their existing provenance records and active
or historical SBDB cache pairs. It writes one JSON and Markdown file per
verified object in `outputs/object_profiles/` and an inventory with file
hashes in `outputs/object_profiles_summary.json`. Filenames hash the
designation and SPK identifier, including leading zeros. The inventory
describes the current run. Files from earlier selections may still be present.

Omit `--designation` for all enriched objects, up to 50. Selection is an
exact, case-sensitive match after trimming whitespace. Up to 10,000 matched
encounters are supported per run. Exceeding the limit yields an explicit
error and no truncated profiles. Empty datasets produce an empty inventory.

### Provenance and interpretation

- `cad_snapshot.py` shares the CAD input reader with enrichment.
  `profile_inputs.py` checks the normalized SBDB schema and exact CAD CSV
  hash, the v0.3.1 enrichment manifest, and the CAD processing and
  acquisition receipts. `sbdb_cache.py` resolves the exact recorded SBDB
  snapshot from either the active cache or its history. The normalized object
  is compared with the result of regenerating its normalization from verified
  raw bytes. `profile_objects.py` publishes the artifacts and inventory.
- A complete chain requires the CAD CSV, processing receipt, raw CAD bytes
  and acquisition receipt, the v0.3.1 dataset and enrichment summary, and
  the matching raw SBDB file and receipt. Hashes verify local relationships
  among bytes and records. Missing CAD provenance or a missing enrichment
  summary can produce an explicitly incomplete but otherwise valid profile.
  A CAD/SBDB input hash mismatch or an inconsistent enrichment summary
  rejects the input set. A missing, changed or unverifiable SBDB cache
  entry rejects that object. The command records reasons and exits nonzero
  on rejection. No input files or cache receipts are rewritten.
- `object_profile.py` interprets the exact SBDB field names
  `a`, `e`, `i`, `om`, `w`, `ma`, `q`, `ad`, `per` and `n`.
  It keeps source values, units and reported uncertainties. `ad` is the
  documented SBDB field for aphelion distance. Null values and availability
  markers describe missing or invalid values. The physical entries preserve
  source names, references and uncertainties, including H, diameter, geometric
  albedo, rotation period and taxonomy when present.
- The [JPL SBDB documentation](https://ssd-api.jpl.nasa.gov/doc/sbdb.html#orbit-data-section)
  defines the heliocentric IAU76/80 ecliptic frame for the primary small-body
  orbit section. The profile uses that frame only for recognized asteroid
  or comet kinds with a source equinox. The epoch is JD TDB. The solution date
  is Pacific local time as reported by SBDB, and acquisition time is UTC.
  Observation arc, observation counts, condition code and fit metadata give
  context about the solution. Earth MOID is a geometric minimum separation
  between orbits. It does not describe a particular encounter or a probability.
- Derived apsides apply when `a > 0` and `0 <= e < 1`, with length units
  on `a` and dimensionless `e`. Use `q_calc = a * (1 - e)` and
  `Q_calc = a * (1 + e)` with a 50-digit decimal working context.
  Compare only to a single valid, positive JPL value in the same unit.
  Residuals are calculated minus reported, separate from the reported
  uncertainties. The checks use no acceptance threshold or unit conversion.
  Duplicate source entries are preserved and do not supply a calculation input.
  Unbound solutions receive no derived apsides or period.
- CAD rows are matched by exact primary designation and kept in source
  order. Each retained row includes its original ordinal, date in TDB,
  nominal distance, 3σ distance bounds, both speeds, and any CAD orbit ID.
  The SBDB orbit and CAD encounters may come from different solutions.
  Markdown displays the values, checks and caveats from the JSON profile.

### Synthetic example

The deterministic test fixture enriches designation `001`, SPK ID
`2000001`. Its profile keeps two CAD records (rows 1 and 3) and excludes
row 2, which has designation `1`. The output contains checks such as:

| Field | Derived (au) | Reported (au) | Residual (au) |
| --- | --- | --- | --- |
| `q` | 1.4 | 1.399999999999999 | 1E−15 |
| `ad` | 2.1 | 2.1 | 0 |

An independent rational calculation checks these values using
`a = 7/4 au` and `e = 1/5`. The reported diameter in this fixture is invalid,
so its validated value is null and the source value is retained for audit.

### Google Colab validation with real data

```python
!git clone --branch feat/v0.3.2-scientific-profiles https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q

import os
os.environ["SCI_DATA_DIR"] = "/content/asteroid-v032/data"
os.environ["SCI_OUTPUT_DIR"] = "/content/asteroid-v032/outputs"
```

Copy a complete v0.3.1 archive with its `raw` and `processed` directories
into `SCI_DATA_DIR`, and `sbdb_enrichment_summary.json` into `SCI_OUTPUT_DIR`.
Keep the original filenames, including cache receipts. Alternatively, start
with empty directories and run these online acquisition steps:

```python
!python manage.py download --current
!python manage.py run --current
!python manage.py enrich-sbdb --current --limit 5
```

Then generate profiles without any network requests and verify their bytes:

```python
!python manage.py profile-objects --current --offline

from hashlib import sha256
import json
from pathlib import Path
from IPython.display import Markdown, display

out = Path(os.environ["SCI_OUTPUT_DIR"])
manifest = out / "object_profiles_summary.json"
before = manifest.read_bytes()
report = json.loads(before)
assert not report["dataset_errors"] and not report["rejected_objects"], report
assert report["counts"]["generated"] > 0
assert report["counts"]["complete"] == report["counts"]["generated"]
for entry in report["profiles"]:
    for artifact in entry["artifacts"].values():
        assert sha256(Path(artifact["path"]).read_bytes()).hexdigest() == artifact["sha256"]
display(Markdown(Path(report["profiles"][0]["artifacts"]["md"]["path"]).read_text()))
!python manage.py profile-objects --current --offline
assert manifest.read_bytes() == before
```

For a partial archive, inspect the inventory's provenance reasons instead of
expecting the complete-chain assertion to pass. A bundle containing only raw
SBDB bodies cannot establish a v0.3.1 cache chain without its original
receipts and normalized dataset.

## v0.3.3 — Native orbital covariance

```bash
python manage.py analyze-covariance --limit 5
python manage.py analyze-covariance --limit 5 --offline
python manage.py analyze-covariance --limit 5 --refresh
```

The command selects the first verified enriched objects, up to 5 by
default (maximum 50). It checks the CAD and normalized SBDB linkage and
revalidates each object's enrichment against the raw receipt. The new
SBDB request must match both primary designation and SPK identifier.
The request uses `des`, `cov=vec` and `full-prec=1` with
[SBDB API v1.3](https://ssd-api.jpl.nasa.gov/doc/sbdb.html#orbit-subsection-covariance).
It uses the existing sequential client, 5-second connect and 10-second
read timeouts, an elapsed-time check and a 1 MiB streamed response cap.

### Native epoch and parameterization

The covariance is issued at the JPL solution epoch. The response's
default osculating elements may be at the MPC epoch. The report keeps
both JD TDB epochs, the orbit ID and solution date, UTC acquisition time,
and the two element sets separately. It associates the covariance with
`orbit.covariance.elements` when supplied, or with the default elements
when their reported epoch equals the covariance epoch by decimal
comparison. A conflicting `cov_epoch`, inconsistent orbit identifier,
unknown solution source or frame, or absent associated elements at
different epochs leaves native readiness unresolved.

Reconstruction accepts 1–32 unique labels and exactly N(N+1)/2 entries
in column-major upper-triangular order. Matrix diagnostics are dimension
agnostic within that bound. The supported native readiness basis is the
six SBDB elements `e, q, tp, om, w, i` in the returned label order.
The documented labels `node` and `peri` are linked to `om` and `w`.
Per-parameter units are dimensionless, au, days and degrees as
applicable. The nominal `tp` is a Julian date in TDB, while its
covariance units are days. Matrix entries use products of parameter
units. A larger matrix can be diagnosed, including models with extra
parameters, but is marked unsupported for readiness. Their reported
nominal values and units, when identifiable, are retained. The API
query and receipt distinguish this vector from a full matrix or a
square-root representation.

### Numerical diagnostics and examples

The mirrored covariance matrix preserves decimal strings. The
correlation (rho_ij = C_ij / sqrt(C_ii C_jj)) uses 50-digit Decimal
marginal scaling before the positive-variance block is converted to
float64 for the symmetric eigenvalue calculation. The correlation
bound tolerance is `32 * N * eps64`; eigenvalue tolerance is that
quantity times `max(1, max(abs(eigenvalues)))`. The output retains the
scaled spectrum, rank, condition estimate if full rank, and any small
negative eigenvalues inside tolerance. Exact negative source variances
are rejected. A zero variance requires an exactly zero covariance row
and has null correlations. Singular matrices remain valid if
positive semidefinite, with unresolved readiness for further work.
Invalid or genuinely indefinite matrices produce no published
correlation. Source values are preserved without clipping or repair.

| Example | Analysis state |
| --- | --- |
| Six supported labels, identity matrix, coherent native epoch and complete receipts | `available_validated` |
| SBDB returns a null covariance | `unavailable` |
| Seven labels including A2 and a valid matrix | `unsupported_parameterization` |
| Different epochs without associated solution-epoch elements | `epoch_unresolved` |
| Scaled eigenvalue substantially below zero | `invalid_matrix` |
| Mathematically valid result with missing upstream provenance | `incomplete_provenance` |

A heatmap displays dimensionless correlations, with gray for
unavailable cells and an explicit panel when there is no validated
correlation. The color scale is fixed to [-1, 1]; values slightly beyond
that interval within numerical tolerance remain unmodified in the JSON.
A covariance describes local second moments. It cannot establish a
globally valid probability distribution or an impact probability.

### Cache and output schema

Raw covariance bodies and v1 receipts are kept separately from enrichment
under `data/raw/sbdb/covariance-vec-v1/`. The receipt records the exact
body hash and size, effective query and sanitized URL, API/response schema,
requested identity and verified identifiers, solution metadata, and UTC
acquisition time. A successful refresh preserves the earlier verified
body and receipt in `history/`. A failed refresh preserves the active pair.
An offline miss yields `unavailable`; a corrupt pair must be restored or
explicitly refreshed. Offline reads verify receipts and never request an
object from JPL.

The current run inventory is `outputs/covariance_analysis_summary.json`.
It records acquisition mode, decisions, receipts and hashes of each JSON
and PNG under `outputs/covariance/`. Output filenames are derived from
the per-object JSON snapshot hash so changed acquisitions remain distinct.
Identical offline runs are byte-repeatable for the same environment and
input paths. A missing upstream receipt can limit readiness, and an
unverified enrichment identity is never used for acquisition.

Each per-object JSON has a `native_covariance` and a separate empty
`derived_covariances` collection. The reserved derived entry schema
(version 1) has `target_epoch_jd_tdb`, `propagated_nominal_state` (values,
frame, parameterization and units), `transformation` (method, dynamical
model and version), `covariance` (matrix, ordered labels and units),
`numerical_diagnostics` and `source_covariance` (immutable raw digest,
receipt, original epoch and ordering). This release creates no derived
entries. A future epoch change requires dynamical uncertainty propagation
and a future coordinate change requires its Jacobian or an equivalent
mathematically justified transformation. Native readiness means inputs
are verified for later investigation. CAD encounter bounds remain separate.

### Google Colab validation with real covariance

```python
!git clone --branch feat/v0.3.3-orbital-covariance https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q

import os
os.environ["SCI_DATA_DIR"] = "/content/asteroid-v033/data"
os.environ["SCI_OUTPUT_DIR"] = "/content/asteroid-v033/outputs"
!python manage.py download --current
!python manage.py run --current
!python manage.py enrich-sbdb --current --limit 5
!python manage.py analyze-covariance --current --limit 5
```

The acquisition cells use network access. If using a complete v0.3.1 or
v0.3.2 archive, copy the CAD and SBDB data with receipts into
`SCI_DATA_DIR` and the enrichment summary into `SCI_OUTPUT_DIR`, then
start with the last command above. Keep the same configured filenames.

```python
from hashlib import sha256
import json
from pathlib import Path
from IPython.display import Image, display

inventory = Path(os.environ["SCI_OUTPUT_DIR"]) / "covariance_analysis_summary.json"
online = json.loads(inventory.read_bytes())
assert not online["dataset_errors"], online
assert online["objects"], "Select a CAD snapshot with verified SBDB objects."
for row in online["objects"]:
    files = row["artifacts"]
    for entry in files.values():
        assert sha256(Path(entry["path"]).read_bytes()).hexdigest() == entry["sha256"]
    report = json.loads(Path(files["json"]["path"]).read_bytes())
    native = report["native_covariance"]
    print(row["identity"], row["status"], row["readiness"])
    metadata = row["covariance_acquisition"]
    if metadata and "path" in metadata["raw"]:
        assert sha256(Path(metadata["raw"]["path"]).read_bytes()).hexdigest() == metadata["raw"]["sha256"]
    if native and native["matrix"] is not None:
        print("Covariance epoch", native["epoch_jd_tdb"], "element basis", native["elements_basis"])
        display(Image(filename=files["png"]["path"]))

!python manage.py analyze-covariance --current --limit 5 --offline
first = inventory.read_bytes()
!python manage.py analyze-covariance --current --limit 5 --offline
assert inventory.read_bytes() == first
```

## JPL Horizons Cartesian state vectors (v0.4.1)

This increment adds a deliberately bounded, reproducible orbital-state layer.
Only objects whose CAD selection, SBDB response and normalized SBDB identity are
verified are eligible. The verified SBDB SPK identifier is sent to Horizons as
`COMMAND='DES=<spkid>;'`; the returned target description must also contain the
exact requested designation. Ambiguous, absent and mismatched targets fail.

```bash
python manage.py fetch-vectors --designation "2026 QQ8" \
  --start "2026-01-01 00:00:00" --stop "2026-01-08 00:00:00" --step "1 d"
python manage.py fetch-vectors --designation "2026 QQ8" --offline
python manage.py fetch-vectors --designation "2026 QQ8" --refresh
```

Calendar inputs are interpreted explicitly as **TDB**, never UTC or TT.
`JD2461041.5` syntax is also supported, but calendar and Julian inputs cannot be
mixed. Time zones, reversed intervals, spans over 366 days and requests estimated
above 1,000 points are rejected. Defaults are the fixed TDB interval
2026-01-01 through 2026-01-08 with one-day sampling; no relative date is used.

### Exact request and architecture

The official endpoint is `https://ssd.jpl.nasa.gov/api/horizons.api`. Every
scientifically effective option is sent explicitly:

```text
format=json                 OBJ_DATA='YES'          MAKE_EPHEM='YES'
EPHEM_TYPE='VECTORS'        COMMAND='DES=<spkid>;' CENTER='500@10'
START_TIME='<TDB input>'    STOP_TIME='<TDB input>' STEP_SIZE='<step>'
TIME_TYPE='TDB'             REF_PLANE='ECLIPTIC'   REF_SYSTEM='ICRF'
OUT_UNITS='KM-S'            VEC_CORR='NONE'         VEC_TABLE='2'
VEC_LABELS='YES'            VEC_DELTA_T='NO'        CSV_FORMAT='NO'
CAL_TYPE='GREGORIAN'        TIME_DIGITS='FRACSEC'
```

`VEC_TABLE=2` supplies all six Cartesian components. `VEC_CORR=NONE` means the
states are geometric, with no light-time or apparent correction. The JSON is
only an envelope: exact response bytes are retained and the textual result is
parsed strictly between one `$$SOE`/`$$EOE` pair. Returned headers must confirm
Sun (10), KM-S, geometric Cartesian states, Ecliptic of J2000.0, table 2 and TDB.
Source decimal strings are retained rather than rounded through binary floats.

Network validation, request/time validation, response parsing, normalization,
provenance/cache publication, diagnostic mathematics and CLI orchestration are
separate modules. The Horizons namespace is
`data/raw/horizons/vectors-v1/`; its query-aware key includes identity, interval,
step, center, frame/plane, units, corrections, table and every other effective
option. A verified cache hit is re-parsed. Refresh first archives the prior
verified raw bytes and receipt under `history/`; CAD, SBDB and covariance caches
are never touched. Offline mode cannot make a network request.

Successful runs create immutable hash-named files plus an inventory:

```text
data/raw/horizons/vectors-v1/<configuration-sha256>.json
outputs/horizons/vectors-<dataset-sha256>.json
outputs/horizons/vectors-<dataset-sha256>.csv
outputs/horizons_vectors_summary.json
```

JSON rows contain designation/SPK ID, JD TDB, optional calendar TDB, unrounded
X/Y/Z in km and VX/VY/VZ in km/s, center, frame/plane and correction metadata.
CSV columns additionally expose `radius_km`, `speed_km_s`, the three components
and magnitude of `h = r × v`, and the specific two-body energy. The latter uses
the JPL DE440 solar parameter
`mu_sun = 132712440041.279419 km^3 s^-2`, recorded with its source. It is only a
Sun-centered two-body diagnostic applied to Horizons states.

### Scientific limits

- Verified target identity does not establish that the SBDB enrichment and
  Horizons response use identical orbit solutions; available Horizons solution
  text is retained and the cross-service equivalence remains explicitly unknown.
- Nominal vectors contain no orbital covariance and are not uncertainty
  propagation, impact probabilities or hazard rankings.
- A table of Horizons states is not an independent numerical propagator.
- Variations in the two-body energy do not demonstrate an error in the full,
  perturbed JPL trajectory. No precision threshold is invented.

### Synthetic and Google Colab validation

`tests/test_horizons.py` uses fixed byte fixtures and never needs Horizons. It
tests encoded semicolons, identity failures, strict TDB/JD parsing, malformed
tables, frame/units, exact numeric extraction, independent physical examples,
configuration-aware cache keys, refresh history, hashes, byte repeatability and
network-blocked offline use.

For a real-data Colab check, first generate verified CAD/SBDB inputs, then fetch:

```python
!git clone https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q
!python manage.py download --current
!python manage.py run --current
!python manage.py enrich-sbdb --current --limit 5

# Replace with an exact designation listed in outputs/sbdb_enrichment_summary.json.
!python manage.py fetch-vectors --current --designation "2026 QQ8" \
    --start "2026-01-01 00:00:00" --stop "2026-01-03 00:00:00" --step "12 h"
!python manage.py fetch-vectors --current --designation "2026 QQ8" \
    --start "2026-01-01 00:00:00" --stop "2026-01-03 00:00:00" --step "12 h" --offline
```

The first fetch uses network access; the second verifies and reuses the exact
cached bytes. Synthetic parser examples are available directly with
`python -m pytest -q tests/test_horizons.py`.

## Project structure

```text
asteroid_tracker/
├── configs/
│   └── default.yaml
├── data/
│   ├── raw/
│   ├── interim/
│   └── processed/
├── outputs/
├── scripts/
│   ├── analyze_data.py
│   ├── analyze_physical.py
│   ├── analyze_velocity.py
│   ├── download_data.py
│   └── run_pipeline.py
├── src/
│   └── asteroid_tracker/
│       ├── provenance.py
│       ├── physical_analysis.py
│       ├── physical_plotting.py
│       ├── velocity_analysis.py
│       ├── velocity_plotting.py
│       ├── analysis.py
│       ├── plotting.py
│       ├── config.py
│       ├── jpl_cad.py
│       ├── paths.py
│       └── pipeline.py
├── tests/
│   ├── test_provenance.py
│   ├── test_physical_analysis.py
│   ├── test_velocity_analysis.py
│   ├── test_analysis.py
│   └── test_asteroid_pipeline.py
├── environment.yml
├── manage.py
├── pyproject.toml
└── requirements.txt
```

## v0.4.2 — Earth-relative trajectories

Use an exact enriched designation and a TDB interval around its CAD encounter.
For example, with the corresponding archive installed, a syntax example is

```bash
python manage.py analyze-trajectory --current --designation "2026 XT4" --start "2026-12-01" --stop "2026-12-03" --step "10 m"
```

This example window does not assert an encounter. The Colab example below
selects a real window. The same config, SCI_DATA_DIR and SCI_OUTPUT_DIR
overrides as fetch-vectors apply. Default mode reuses verified cache entries.
Use --refresh to reacquire both sequentially with history, or --offline to
require both cached responses. A refresh is independent per target.

### Synchronization and interpretation

The [Horizons API](https://ssd-api.jpl.nasa.gov/doc/horizons.html) requests
retain the entire v0.4.1 configuration. Only COMMAND changes between the
verified small-body DES=<SPK ID>; and major body 399. Earth must resolve to
Earth (399). Both parsers require Sun (10), ecliptic J2000, geometric
position and velocity in km and km/s and TDB epochs. ICRF is established
by the verified request and compatible returned frame label. A reported
center site must be BODY CENTER. Each time series must contain every
requested step through the last step at or before stop (maximum 1000).
Paired decimal JD values and calendar labels must agree exactly. Against
the theoretical grid alone we allow 0.000000001 day for printed JD
precision. This is a format check, never a physical error threshold.

The JSON and CSV store decimal text. At each sample subtract Earth's
heliocentric position and velocity from the asteroid's using 40 significant
digits for arithmetic. Source precision and solution accuracy remain
limited. The schema contains jd_tdb, calendar_tdb, rx_km, ry_km, rz_km,
rvx_km_s, rvy_km_s, rvz_km_s, distance_km, distance_au, distance_ld,
relative_speed_km_s, radial_speed_km_s and g_km2_s. Distances and speeds
are Euclidean norms. One au is 149597870.7 km and one fixed LD is 384400 km.
The scalar g = r·v is half the derivative of squared range. Radial speed
is g/d, null (blank CSV) at zero distance.

The earliest tied grid minimum is displayed with all tied zero-based
indices. Any boundary tie makes the result window limited. Strict interior
minima and adjacent negative-to-positive g intervals are listed separately.
Flat minima cannot give a unique match. Lines between plotted points guide
the eye. Refinement is unavailable in this version. Rerun a smaller window
at a finer step to obtain additional real samples with their own receipts.
No interpolation, propagation or probability is implied.

Only exact CAD designations and explicit Earth rows qualify. For omitted
bodies both the verified initial and final CAD queries must uniquely specify
body=Earth. A CAD JD must fall strictly between an interior minimum's two
neighbors with approaching then receding motion. Only mutually unique
matches receive sampled-minus-CAD differences. Out-of-window events and
ambiguous associations retain reasons. CAD dist_min and dist_max remain
source-only 3-sigma bounds. Sampling and different orbit solutions can both
contribute to differences. Solution equivalence is unverified.

### Colab validation with a CAD-centered window

In a fresh runtime run these setup commands once.

```python
!git clone -b feat/v0.4.2-relative-trajectories https://github.com/DedeAssann/asteroid_tracker.git
%cd asteroid_tracker
!python manage.py setup --current
!python manage.py test --current -q
!python manage.py download --current
!python manage.py run --current
!python manage.py enrich-sbdb --current --limit 5
```

The default acquisition is Earth-specific. Select an enriched CAD row,
center on its nearest TDB noon or midnight and sample ±24 hours in ten-minute
steps. Use a fresh checkout to avoid unrelated cached data.

```python
import csv, hashlib, json, subprocess, sys
from decimal import Decimal
from pathlib import Path

data = Path("data/processed")
objects = json.loads((data / "sbdb_objects.json").read_bytes())["objects"]
verified = {obj["identity"]["des"] for obj in objects}
with (data / "cad_close_approaches.csv").open(newline="") as f:
    row = next(r for r in csv.DictReader(f) if r["des"] in verified
               and r.get("body", "") in ("", "Earth") and r.get("jd"))
# Use a whole JD or half JD to keep both requested limits exact.
center = round(Decimal(row["jd"]) * 2) / Decimal(2)
cmd = [sys.executable, "manage.py", "analyze-trajectory", "--current",
       "--designation", row["des"], "--start", f"JD{center-1}",
       "--stop", f"JD{center+1}", "--step", "10 m"]
def run(*options):
    subprocess.run(cmd + list(options), check=True)
    report = json.loads(Path("outputs/trajectory_analysis_summary.json").read_bytes())
    assert report["sample_count"] == 289
    for item in [*report["artifacts"].values(),
                 *(s["receipt"]["raw"] for s in report["sources"].values())]:
        assert hashlib.sha256(Path(item["path"]).read_bytes()).hexdigest() == item["sha256"]
    return report

online = run()
offline = run("--offline")
assert offline["artifacts"] == online["artifacts"]
assert set(offline["acquisitions"].values()) == {"cache_hit"}
result = json.loads(Path(online["artifacts"]["json"]["path"]).read_bytes())
print(row["des"], result["sampled_minimum"], result["cad_comparison"])
from IPython.display import Image, display
for name in ("distance", "speed"):
    display(Image(filename=online["artifacts"][name]["path"]))
```

Archive the summary with data/ and outputs/. The summary indexes immutable
content-addressed JSON, CSV and PNG files in outputs/trajectories/. It
changes on each invocation. Raw paths describe acquisition locations and
may point to newer bytes after refresh. Locate old responses by hash in
the vectors-v1/history tree. PNG rendering can vary across environments.
An empty selection requires a different verified archive.

## Scientific roadmap

### v0.1 — ingestion
JPL CAD ingestion, local caching, normalized table, basic derived quantities and offline parser tests.

### v0.2 — analysis
Implemented: closest-approach ranking with JPL 3-sigma bounds, v0.2.2 encounter kinematics, and v0.2.3 photometry and catalog diameter coverage.
Other exploratory plots and rankings remain future work:
- absolute magnitude;
- diameter where available;
- uncertainty-aware presentation.

### v0.3 — object enrichment
Use the JPL SBDB API to retrieve orbital and physical information for selected objects.

### v0.4 — orbital layer
JPL Horizons acquisition, sampled Earth-relative trajectories and static 3D inspection.

### v1.0 — tracker
Interactive interface built on top of the validated scientific pipeline.

## Reproducibility

Code, configuration, tests and documentation belong in Git. Raw API data and generated outputs do not.

The goal is for the same repository to run on:
- a local Windows/WSL machine;
- Google Colab;
- ENSMA computers;
- other Linux/cloud environments later.

## JPL API etiquette

The project intentionally performs one request at a time and caches the raw response instead of polling repeatedly. The User-Agent identifies the project and links back to this repository.

## Status

**v0.4.5 lunar reference and scientific Orbit Explorer.**
