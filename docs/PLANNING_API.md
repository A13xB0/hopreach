# Planning API

Lets another program on the same machine ask HopReach the planning tools'
questions: would this link work, what would a repeater here add, and where should a new
one go? ScotMesh uses it to answer them in AI chats, with a picture of the hills.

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

Up to 10 sites are compared on one map reaching `area_km` (5 to 60) around them.

`map` has the bounds, `width` and `height`, `land_km2`, `covered_km2`, and two
base64 layers, row by row from the north-west: `relief` is a byte per cell (0
for water, else 1 + height/5 m) and `covered` a bit per cell, lowest bit first.

Each of `sites` has `ground_m`, `covers_km2`, `adds_km2` (ground only this site
covers), `adds` (a bit per cell), and its 12 best `links`. A link's `repeater`
is an index into the repeaters you sent.

Where the instance has [MeshMapper](https://meshmapper.net) results, each site
also has `tests`, and the answer has a `tests` of its own with their `source`
and `as_of` (Unix seconds). Without results both are left out.

| Field | Meaning |
|---|---|
| `tried` | Squares this site would reach where someone has tested a radio. |
| `failed` | Those where nothing came back. |
| `likely_fixed` | How many of the failed ones this site would probably fix, going by how often the estimate has come true elsewhere. |
| `maybe_already_fixed` | Failed tests older than a repeater that should now reach them. They aren't in `likely_fixed`. |
| `newer_repeaters` | Up to 5 of those repeaters: `name`, `first_heard` and how many `tests`. |
| `first_test`, `last_test` | When the oldest and newest of these tests were made. |

Only tests on the map count, or inside the outline when there is one. They
belong to MeshMapper's users, so say where they came from. They are only an
indicator: nobody knows what radio or setup was behind each one. A repeater
first heard in the first week of the instance's records is never called newer,
since it may be older than they are.

## `POST /plan-api/find`

Finds the fewest new repeaters that join a place to a mesh.

```json
{ "from": { "lat": 56.3927, "lon": -4.1142 },
  "goals": [{ "lat": 56.36, "lon": -3.40 }],
  "max_new": 2,
  "ideas": [{ "lat": 56.374, "lon": -3.988 }] }
```

`goals` are the repeaters it may join, up to 600. `max_new` is 1 to 3, 2 if
left out, and `mast_m` is the new repeaters' height. `ideas` are up to 6 spots
of your own to try, within 40 km.

| Field | Meaning |
|---|---|
| `now` | Goals the place may reach by itself. `mast_needed_m` is the height it would need at its own end. |
| `options` | Up to 3 different answers, best first. Each has its `sites` in order, the `goal` it ends at, and `hops`. Empty if nothing works. |
| `ideas` | The same for each of your spots, whether it works or not. |

A hop of `margin_db` below 0 won't work, according to the model.

## `POST /plan-api/cover`

Finds where new repeaters would fill the most gaps in an area, all in reach of
the mesh.

```json
{ "outline": [[56.03, -3.74], [56.19, -3.40], [56.46, -2.87], [56.27, -2.58], [56.0, -3.4]],
  "homes": [[56.11, -3.16, 25]],
  "count": 10, "by": "homes", "target_percent": 95, "spare_db": 12,
  "repeaters": [{ "lat": 56.2459, "lon": -3.2949 }] }
```

- `outline`: 3 to 80 corners in order, up to about 130 km across. Only ground
  inside it counts, and new sites go inside it.
- `homes`: how many are at each position. Optional, unless `by` is `homes`.
- `count`: the most sites, up to 10. It stops early at `target_percent`.
- `spare_db`: how much signal someone needs to spare for ground to count as
  covered. 0 means they might just hear it. Links between repeaters never need it.

`sites` come back in the order to build them, each `adds` counting only what the
ones before it leave, and so do its `tests`. A link's `repeater` past the end of your list is an
earlier new site. `area` has `km2` and `homes` in `total`, covered `before`,
covered now with nothing to spare (`faint`), and after each site (`steps`).

`/plan-api/site` takes `outline`, `homes` and `spare_db` too, and then gives the
same `area` for sites you choose.

## Spots people can get to

Set `planning.access_file` to a map made with `tools/build-access.py`, and the
searches prefer spots near roads, tracks and buildings. Each site then has
`access`: metres to the nearest `road_m`, `track_m`, `path_m`, `building_m` and
`mast_m` (`null` if over 1.5 km), and `wood` if it is in woodland. The data is
OpenStreetMap's, so show "© OpenStreetMap contributors" with it. It says
nothing about who owns the land.

## Errors

`{"error": "..."}` with 400 for a question it can't answer, 503 when it is busy
or has no terrain for that area, and 504 when a plan takes over 25 seconds. One
plan runs at a time.

## What it can't tell you

- Trees and buildings are an average around each place on the map, where the
  instance has a map of them. A single wood or tower on the path isn't modelled.
- Repeaters on the map use the height and antenna worked out for them, not the
  `mast_m` asked for. Those are what each one acts like, not measurements.
- Every radio is assumed to be the same, so a link gets one margin for both
  directions. Real links can differ.
- The ground is checked about every 50 m, further apart on paths over 30 km. On
  a hilltop, a position 100 m out can change the answer.
- Lochs above sea level count as land.
