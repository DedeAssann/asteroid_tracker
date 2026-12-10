"""Headless correlation heatmaps, including explicit unavailable panels."""

from io import BytesIO

import numpy as np
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure


def heatmap(report):
    fig = Figure(figsize=(7, 6), layout="constrained")
    FigureCanvasAgg(fig)
    ax = fig.subplots()
    status = report["status"]
    native = report.get("native_covariance") or {}
    correlations = native.get("correlation")
    ax.set_title(f"{report['identity']['des']} · SBDB correlation\n{status}")
    if correlations is None or all(value is None for row in correlations for value in row):
        ax.set_axis_off()
        note = ("Correlation unavailable: all marginal variances are zero."
                if correlations is not None else "No validated correlation matrix to display.")
        ax.text(0.5, 0.5, note, ha="center", va="center", transform=ax.transAxes, wrap=True)
    else:
        labels = native["labels"]
        values = np.ma.masked_invalid(np.asarray(correlations, dtype=float))
        ax.set_facecolor("#bcbcbc")
        plot = ax.imshow(values, cmap="coolwarm", vmin=-1, vmax=1, interpolation="none")
        ax.set_xticks(range(len(labels)), labels, rotation=90)
        ax.set_yticks(range(len(labels)), labels)
        fig.colorbar(plot, ax=ax, label="Dimensionless correlation")
        ax.set_xlabel("Gray cells indicate unavailable correlations")
    target = BytesIO()
    fig.savefig(target, format="png", dpi=150)
    return target.getvalue()
