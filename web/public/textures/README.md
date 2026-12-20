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

The Moon now defaults to a sourced, 2048 × 1024 surface texture (2K). It is
not a 4K orbital observation, and visual surface orientation remains fixed.

The Sun prefers a licensed 2K geographic-style surface reconstruction and
falls back to a deterministic procedural texture if that map cannot load.
Neither is an epoch-specific solar observation.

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

## Higher-resolution Moon and Sun maps (CC BY 4.0)

The current runtime uses:

- `moon-surface-2k.jpg` — sourced unchanged from Solar System Scope's
  [2k_moon.jpg](https://www.solarsystemscope.com/textures/download/2k_moon.jpg).
  Original reference copy:
  https://github.com/ryh842487118-bot/orbit/blob/main/assets/moon.jpg
  (Git blob `8a1de866732c0ca71d082e7a0c40bd111c9d0f56`).
- `sun-surface-2k.jpg` — sourced unchanged from Solar System Scope's
  [2k_sun.jpg](https://www.solarsystemscope.com/textures/download/2k_sun.jpg).
  Original reference copy:
  https://github.com/ryh842487118-bot/orbit/blob/main/assets/sun.jpg
  (Git blob `9d787d85bb457aa5d6f1e4cacbd09bb187907e53`).

**Credit:** Solar System Scope — https://www.solarsystemscope.com/textures/
**License:** Creative Commons Attribution 4.0 International
https://creativecommons.org/licenses/by/4.0/

These textures are redistributed without edits. Solar System Scope states that
the maps draw on NASA imagery and planetary data, with visual reconstruction
or adjustments; they are **not** to be mistaken for an unmodified NASA
observation of the target at the selected JPL epoch. The project is not
endorsed by Solar System Scope. Any future modifications must be marked and
preserve attribution.

The earlier `moon-surface.jpg` remains as an unused lower-resolution legacy
asset. The runtime defaults to the licensed 2K map. A procedural Sun texture
remains available as a deterministic fallback if the 2K map cannot load.
