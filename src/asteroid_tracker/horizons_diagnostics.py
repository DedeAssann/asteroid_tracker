"""Pure Decimal diagnostics for Sun-centered Horizons Cartesian states."""

from decimal import Decimal, InvalidOperation, localcontext

from .horizons_request import HorizonsError

# JPL Astrodynamic Parameters / DE440, converted from m^3 s^-2 to km^3 s^-2.
MU_SUN_KM3_S2 = Decimal("132712440041.279419")
MU_SOURCE = "https://ssd.jpl.nasa.gov/astro_par.html"


def _number(value, label):
    try:
        result = Decimal(value)
    except (InvalidOperation, TypeError) as error:
        raise HorizonsError("invalid_diagnostic_input", field=label) from error
    if not result.is_finite():
        raise HorizonsError("nonfinite_diagnostic_input", field=label)
    return result


def _text(value):
    return str(value)


def diagnostics(state):
    """Return magnitudes, specific angular momentum and two-body energy."""
    p = state["position_km"]
    v = state["velocity_km_s"]
    x, y, z = (_number(p[name], name) for name in ("x", "y", "z"))
    vx, vy, vz = (_number(v[name], name) for name in ("vx", "vy", "vz"))
    with localcontext() as context:
        context.prec = 50
        r2 = x * x + y * y + z * z
        v2 = vx * vx + vy * vy + vz * vz
        if r2 <= 0:
            raise HorizonsError("invalid_zero_radius")
        radius, speed = r2.sqrt(), v2.sqrt()
        hx = y * vz - z * vy
        hy = z * vx - x * vz
        hz = x * vy - y * vx
        h_norm = (hx * hx + hy * hy + hz * hz).sqrt()
        energy = v2 / Decimal(2) - MU_SUN_KM3_S2 / radius
    return {
        "radius_km": _text(radius), "speed_km_s": _text(speed),
        "specific_angular_momentum_km2_s": {
            "x": _text(hx), "y": _text(hy), "z": _text(hz), "magnitude": _text(h_norm),
        },
        "specific_two_body_energy_km2_s2": _text(energy),
        "two_body_diagnostic": {
            "central_body": "Sun", "mu_km3_s2": str(MU_SUN_KM3_S2), "source": MU_SOURCE,
            "interpretation": (
                "Sun-centered two-body diagnostic applied to JPL Horizons states; "
                "not evidence that the full JPL trajectory is an unperturbed Keplerian orbit."
            ),
        },
    }
