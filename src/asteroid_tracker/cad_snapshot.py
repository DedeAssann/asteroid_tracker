"""Read the exact processed CAD CSV and verify its processing receipt."""

from io import BytesIO

import pandas as pd

from .paths import child_path
from .provenance import analysis_input_provenance

MAX_CSV_BYTES = 32 * 1024 * 1024


def read_cad_snapshot(config, data_dir):
    filename = config.get("pipeline", {}).get("processed_csv", "cad_close_approaches.csv")
    path = child_path(data_dir / "processed", filename)
    with path.open("rb") as handle:
        content = handle.read(MAX_CSV_BYTES + 1)
    if len(content) > MAX_CSV_BYTES:
        raise ValueError(f"CAD CSV exceeds the {MAX_CSV_BYTES}-byte limit")
    try:
        frame = pd.read_csv(BytesIO(content), dtype=str, keep_default_na=False)
    except pd.errors.EmptyDataError:
        frame = pd.DataFrame()
    return frame, analysis_input_provenance(
        path, content, frame, "1-based data record excluding header",
    )
