# Planning API

Lets another program on the same machine ask HopReach the planning tools'
questions: would this link work, and what would a repeater here add? ScotMesh
uses it to answer them in AI chats, with a picture of the hills.

It uses the same model and terrain as the map, and it holds no mesh data:
callers send the positions.

## Turning it on

It is off unless `planning.listen_addr` is set. It has no login and a site
comparison keeps half the cores busy for several seconds, so it listens on a
port of its own that the bundled nginx never proxies. **Don't expose it to the
internet.** In Docker, listen on every address inside the container and publish
the port to the host's loopback only:

```yaml
# config.yaml
planning:
  listen_addr: "0.0.0.0:8082"
```

```yaml
# docker-compose.yml
ports:
  - "127.0.0.1:8082:8082"
```

## `POST /plan-api/link`

```json
{ "a": { "lat": 56.2459, "lon": -3.2949, "mast_m": 3 },
  "b": { "lat": 56.0755, "lon": -3.3203 } }
```

`mast_m` is the antenna's height above ground, 3 if left out.

| Field | Meaning |
|---|---|
| `margin_db` | Signal to spare. Below 0, the model says it won't work. |
| `clear` | Nothing on the path costs any signal. |
| `worst` | The point costing the most: `index` into `ground_m`, `from_a_km`, `clearance_m` below the direct line (negative means above it), and `need_m`, the clearance at which it stops mattering. |
| `ridges` | Separate stretches of ground above the line. Only the worst is counted in the margin, so more than one means the link may do worse than this. |
| `mast_needed_m` | Lowest height, the same at both ends, that brings the margin to 0. `null` if 30 m isn't enough. |
| `ground_m` | Ground heights, evenly spaced from A to B. |
| `model` | `frequency_mhz` and `budget_db`, for redoing the sums at other heights. |

## `POST /plan-api/site`

```json
{ "sites": [{ "lat": 55.847, "lon": -2.671 }],
  "repeaters": [{ "lat": 55.8998, "lon": -2.6485 }],
  "area_km": 35 }
```

Up to 3 sites are compared on one map reaching `area_km` (5 to 60) around them.

`map` has the bounds, `width` and `height`, `land_km2`, `covered_km2`, and two
base64 layers, row by row from the north-west: `relief` is a byte per cell (0
for water, else 1 + height/5 m) and `covered` a bit per cell, lowest bit first.

Each of `sites` has `ground_m`, `covers_km2`, `adds_km2` (ground only this site
covers), `adds` (a bit per cell), and its 12 best `links`. A link's `repeater`
is an index into the repeaters you sent.

## Errors

`{"error": "..."}` with 400 for a question it can't answer, 503 when it is busy
or has no terrain for that area, and 504 when a plan takes over 25 seconds. One
plan runs at a time.

## What it can't tell you

- Trees and buildings aren't modelled, beyond the fixed `fade_margin_db`.
- Every radio is assumed to be the same, so a link gets one margin for both
  directions. Real links can differ.
- The ground is checked about every 50 m, further apart on paths over 15 km. On
  a hilltop, a position 100 m out can change the answer.
- Lochs above sea level count as land.
