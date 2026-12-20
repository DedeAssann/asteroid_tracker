# Earth globe texture

`earth-globe.jpg` is a bundled geographic Earth map used exclusively for
visual appearance, so the 3D Earth remains recognizable without external
network access. It is not a real-time Earth image, not synchronized with
Earth rotation, and not scientific position data.

Source: Three.js example assets,
`examples/textures/planets/earth_atmos_2048.jpg` in
https://github.com/mrdoob/three.js
at Git blob `4275ab0836b482e4fbe1d5081976f3f2ffb41ffa`.
Upstream Three.js repository: MIT license,
https://github.com/mrdoob/three.js/blob/master/LICENSE

The image is kept unmodified and separate from the JPL Horizons scientific
datasets and their independently validated checksums.

`moon-surface.jpg` is a locally bundled geographical Moon surface map,
from `examples/textures/planets/moon_1024.jpg` in the same Three.js
example repository, at Git blob
`6963a34dab0af17acfe90e3299263e52d27c6df4`.
It is illustrative appearance only: it is not synchronized to the Moon's
orientation or libration at the selected JPL TDB epoch. The actual position
remains the separately validated Horizons position vector.

## v0.5 visual realism assets

The current scene uses two additional locally bundled Earth surface maps from
the same permissively licensed Three.js examples repository:

- `earth-day-4k.jpg` from `examples/textures/planets/earth_day_4096.jpg`,
  Git blob `b9410c7bea22e43c368b0757582160d0cf4cff03`.
- `earth-normal-2k.jpg` from `examples/textures/planets/earth_normal_2048.jpg`,
  Git blob `5bf40df630d9ae7cb8ae026c930b8f3421bbec54`.

These assets are kept separate from the NASA/JPL data pipeline; the imagery
does not determine the position or orientation of Earth. The earlier bundled
`earth-globe.jpg` remains as a legacy asset but is no longer loaded.

The Moon uses the already bundled 1024-pixel surface map. While appropriate for
the normal on-screen glyph, it does *not* contain 4K crater detail; users should
not mistake upscaling for higher source resolution.

The Sun uses a deterministic, original, procedurally generated photosphere.
It is an artistic surface visualization, *not* an actual solar observation.

The surface maps are interpreted in sRGB; the Earth normal map is linear.
The materials for Earth and Moon do not emit light and are lit by the Sun's
direction in the chosen scene coordinates.

Runtime texture URLs resolve under the configured Vite `BASE_URL` prefix,
with no external requests. If a texture fails, an untextured matte body
remains available to interact with.

## Reference radii, rendering and non-scientific layers

All astronomical positions remain NASA/JPL Horizons values converted from km
to au at the original verified TDB epochs. Physical-scale body radii are
695700 km (Sun), 6371 km (Earth), and 1737.4 km (Moon) converted to au.
Enhanced scale uses view-dependent screen glyph sizes, explicitly marked as
nonphysical. The independent cursor-picking hitboxes do not affect coordinates
or distances. Asteroids of unknown physical size remain symbolic.

The background stars are seeded decorative points, not catalogued astronomical
objects. Their magnitudes and placements are not used in scientific analysis.
No accurate Earth axial orientation, lunar libration, atmospheric dynamics,
solar physics, occlusion/eclipses or real-time imagery is claimed.
