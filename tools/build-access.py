#!/usr/bin/env python3
"""Make the access map the planning API uses to favour spots people can get to.

    pip install osmium numpy
    tools/build-access.py access.bin scotland-latest.osm.pbf [more.osm.pbf ...]

The extracts are free from https://download.geofabrik.de (OpenStreetMap, ODbL:
credit "© OpenStreetMap contributors" wherever the results are shown). Point
planning.access_file at the result. Its format is in internal/planapi/access.go.
"""
import gzip
import math
import struct
import sys

import numpy as np
import osmium

CELL_M = 100
ROAD, TRACK, PATH, BUILDING, WOOD, MAST = 1, 2, 4, 8, 16, 32
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
         "trunk_link", "primary_link", "secondary_link", "tertiary_link"}
TRACKS = {"track", "service"}
PATHS = {"path", "footway", "bridleway", "cycleway"}
MASTS = {"mast", "tower", "communications_tower"}


def kind_of(tags):
    highway = tags.get("highway")
    if highway in ROADS:
        return ROAD
    if highway in TRACKS:
        return TRACK
    if highway in PATHS:
        return PATH
    if "building" in tags:
        return BUILDING
    if tags.get("natural") == "wood" or tags.get("landuse") == "forest":
        return WOOD
    return MAST if tags.get("man_made") in MASTS else 0


class Map:
    def __init__(self, files):
        boxes = [osmium.io.Reader(f, osmium.osm.osm_entity_bits.NOTHING).header().box() for f in files]
        self.south, self.north = min(b.bottom_left.lat for b in boxes), max(b.top_right.lat for b in boxes)
        self.west, self.east = min(b.bottom_left.lon for b in boxes), max(b.top_right.lon for b in boxes)
        mid = math.radians((self.south + self.north) / 2)
        self.h = round((self.north - self.south) * 110574 / CELL_M)
        self.w = round((self.east - self.west) * 111320 * math.cos(mid) / CELL_M)
        self.cells = np.zeros((self.h, self.w), np.uint8)

    def xy(self, lon, lat):
        return (lon - self.west) / (self.east - self.west) * self.w, (self.north - lat) / (self.north - self.south) * self.h

    def mark(self, x, y, bit):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.cells[int(y), int(x)] |= bit

    def line(self, points, bit):
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            n = int(max(abs(bx - ax), abs(by - ay)) * 2) + 1
            for i in range(n + 1):
                self.mark(ax + (bx - ax) * i / n, ay + (by - ay) * i / n, bit)

    def fill(self, points, bit):
        """Every cell whose middle is inside, by where each row crosses the edge."""
        ys = [y for _, y in points]
        for row in range(max(0, int(min(ys))), min(self.h, int(max(ys)) + 1)):
            mid, cross = row + 0.5, []
            for (ax, ay), (bx, by) in zip(points, points[1:]):
                if (ay > mid) != (by > mid):
                    cross.append(ax + (mid - ay) * (bx - ax) / (by - ay))
            cross.sort()
            for a, b in zip(cross[::2], cross[1::2]):
                self.cells[row, max(0, math.ceil(a - 0.5)):max(0, math.floor(b + 0.5))] |= bit

    def save(self, path):
        with gzip.open(path, "wb", 9) as f:
            f.write(b"HRACCESS1" + struct.pack("<4dII", self.south, self.north, self.west, self.east, self.w, self.h))
            f.write(self.cells.tobytes())


def main(out, files):
    m = Map(files)
    print(f"{m.w} x {m.h} cells", flush=True)
    for f in files:
        keys = osmium.filter.KeyFilter("highway", "building", "natural", "landuse", "man_made")
        for o in osmium.FileProcessor(f).with_locations().with_filter(keys):
            kind = kind_of(o.tags)
            if not kind:
                continue
            if o.is_node():
                if kind in (MAST, BUILDING):
                    m.mark(*m.xy(o.lon, o.lat), kind)
                continue
            if not o.is_way():
                continue  # woods drawn as relations are left out
            points = [m.xy(n.lon, n.lat) for n in o.nodes if n.location.valid()]
            if not points:
                continue
            if kind in (BUILDING, MAST):
                m.mark(*points[0], kind)
            elif kind == WOOD:
                m.fill(points, kind)
            else:
                m.line(points, kind)
        print(f, "done", flush=True)
    m.save(out)
    for name, bit in (("road", ROAD), ("track", TRACK), ("path", PATH), ("building", BUILDING), ("wood", WOOD), ("mast", MAST)):
        print(f"{name}: {np.count_nonzero(m.cells & bit):,} cells")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
