#!/usr/bin/env python3
"""Make the map of trees and buildings the coverage model uses.

    pip install rasterio numpy scipy
    tools/build-clutter.py clutter.bin SOUTH WEST NORTH EAST tile.tif [more.tif ...]

The tiles are ESA WorldCover 2021 v200, free from
https://esa-worldcover.org/en/data-access (CC BY 4.0: credit "© ESA WorldCover
project 2021 / Contains modified Copernicus Sentinel data (2021) processed by
ESA WorldCover consortium" wherever the results are shown). Point
terrain.clutter_file at the result. Its format is in internal/clutter.
"""
import gzip
import math
import struct
import sys

import numpy as np
import rasterio
from scipy.ndimage import uniform_filter

FINE = 1 / 1200  # degrees, about 90 m north to south
SHRINK = 3  # fine cells to one finished cell, each way
AROUND_M = 600  # how wide an area counts as someone's surroundings
TREES, BUILT = 10, 50


def main(out, south, west, north, east, tiles):
    h, w = round((north - south) / FINE), round((east - west) / FINE)
    share = {TREES: np.zeros((h, w), np.float32), BUILT: np.zeros((h, w), np.float32)}
    for path in tiles:
        with rasterio.open(path) as t:
            k = round(FINE / t.res[0])
            b, cover = t.bounds, t.read(1)
        rows, cols = cover.shape[0] // k, cover.shape[1] // k
        top, left = round((north - b.top) / FINE), round((b.left - west) / FINE)
        y0, x0, y1, x1 = max(0, top), max(0, left), min(h, top + rows), min(w, left + cols)
        if y0 >= y1 or x0 >= x1:
            continue
        for kind, all_ in share.items():
            part = (cover == kind).reshape(rows, k, cols, k).mean((1, 3))
            all_[y0:y1, x0:x1] = part[y0 - top : y1 - top, x0 - left : x1 - left]
    mid = math.cos(math.radians((south + north) / 2))
    size = (max(1, round(AROUND_M / (FINE * 110574))), max(1, round(AROUND_M / (FINE * 111320 * mid))))
    cells = np.zeros((h // SHRINK, w // SHRINK), np.uint8)
    for shift, kind in ((4, TREES), (0, BUILT)):
        smooth = uniform_filter(share[kind], size)[: h // SHRINK * SHRINK, : w // SHRINK * SHRINK]
        cells |= np.round(smooth.reshape(cells.shape[0], SHRINK, cells.shape[1], SHRINK).mean((1, 3)) * 15).astype(np.uint8) << shift
    south, east = north - cells.shape[0] * SHRINK * FINE, west + cells.shape[1] * SHRINK * FINE
    with gzip.GzipFile(out, "wb", 9, mtime=0) as f:
        f.write(b"HRCLUTTER1" + struct.pack("<ddddII", south, north, west, east, cells.shape[1], cells.shape[0]) + cells.tobytes())
    print(f"{cells.shape[1]} x {cells.shape[0]} cells, trees {(cells >> 4).mean() / 15:.1%}, buildings {(cells & 15).mean() / 15:.1%}")


if __name__ == "__main__":
    if len(sys.argv) < 7:
        sys.exit(__doc__)
    main(sys.argv[1], *map(float, sys.argv[2:6]), sys.argv[6:])
