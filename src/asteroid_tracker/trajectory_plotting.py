"""Static views of actual synchronized samples."""

from decimal import Decimal
from io import BytesIO

from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure


def plots(rows, designation, minimum):
    first = rows[0]["jd_tdb"]
    hours = [float((Decimal(r["jd_tdb"])-Decimal(first))*24) for r in rows]
    for name, field, label in [
        ("distance", "distance_km", "Geocentric distance (km)"),
        ("speed", "relative_speed_km_s", "Relative speed (km/s)"),
    ]:
        fig = Figure(figsize=(9, 4.6), layout="constrained")
        FigureCanvasAgg(fig)
        ax = fig.subplots()
        values = [float(row[field]) for row in rows]
        ax.plot(hours, values, ".-", lw=1, color="#126479", label="Horizons samples")
        indices = minimum["tied_indices"]
        caption = "Sampled distance minimum" + (" (window limited)" if minimum["window_limited"] else "")
        ax.scatter([hours[i] for i in indices], [values[i] for i in indices],
                   color="#c44c22", zorder=3, label=caption)
        ax.set(title=f"{designation} relative to Earth center · geometric states",
               xlabel=f"Hours since JD {first} TDB", ylabel=label)
        ax.grid(alpha=.2)
        ax.legend()
        stream = BytesIO()
        fig.savefig(stream, format="png", dpi=140)
        yield name, stream.getvalue()
