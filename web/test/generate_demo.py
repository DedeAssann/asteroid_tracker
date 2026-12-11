"""Illustrative inclined curves for UI testing only. No astronomical solution."""
import json
from datetime import datetime, timedelta
from math import sin, cos, dist, pi
from pathlib import Path

demo = dict(schema=1, kind="synthetic", designation="Aster 01", spkid=None,
            center="Sun (10)", frame="Ecliptic of J2000.0", system="ICRF",
            corrections="NONE", units="KM-S", time="TDB", sources={},
            limitations="Illustrative geometry only. No JPL observations or predictions.", samples=[])
for i in range(151):
    days = (i-75)*2
    # Parametric display fixture and its analytic derivatives in km/s.
    def curve(axes, phase, period, tilt, offset):
        rate = 2*pi/period
        t = phase + rate*days
        a, b = axes
        p = [a*cos(t)+offset, b*sin(t)*cos(tilt), b*sin(t)*sin(tilt)]
        v = [-a*sin(t), b*cos(t)*cos(tilt), b*cos(t)*sin(tilt)]
        return [x*149597870.7 for x in p], [x*149597870.7*rate/86400 for x in v]

    earth, ve = curve((1, 1), -.86, 365, 0, 0)
    asteroid, va = curve((1.17, .87), .73, 395, .43, -.18)
    distance = dist(earth, asteroid)
    date = datetime(2030, 1, 1) + timedelta(days=days)
    demo["samples"].append(dict(jd_tdb=str(2462502.5+days), calendar_tdb=date.isoformat(" "),
                                earth=list(map(str, earth)), asteroid=list(map(str, asteroid)),
                                distance_km=str(distance), distance_ld=str(distance/384400),
                                relative_speed_km_s=str(dist(ve, va))))
(Path(__file__).parents[1]/"public/demo.json").write_bytes(json.dumps(demo, separators=(",", ":")).encode())
