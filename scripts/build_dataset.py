#!/usr/bin/env python3
"""Build the compact Ironforge NavMesh dataset used by the dashboard.

Source: public TrinityCore 3.3.5a movement maps (Recast/Detour, MmapTile v5,
Detour tile v7). The four ADT tiles around Ironforge (world X -5333..-4266,
Y -1600..-533) are downloaded, every walkable polygon is triangulated and the
walkable surfaces are sampled on the standard 4.1667 yard world grid.

TrinityCore stores Detour points as (worldY, worldZ, worldX); see
PathGenerator.cpp: {startPos.y, startPos.z, startPos.x}. The inverse mapping is
used here: worldX = detour.z, worldY = detour.x, worldZ = detour.y.

A vertical ceiling of 545 yards isolates the Ironforge interior WMO from the
mountain shell that encloses the city (the mountain is not part of the city's
walkable floor set). Pass --no-ceiling to keep every surface.
"""
from __future__ import annotations

import argparse
import json
import math
import struct
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

TILE_SIZE = 533.3333
GRID = TILE_SIZE / 128.0  # 4.166666...
BOUNDS = {"xMin": -5110.0, "xMax": -4550.0, "yMin": -1400.0, "yMax": -800.0}
COLS = math.ceil((BOUNDS["yMax"] - BOUNDS["yMin"]) / GRID - 1e-4)  # horizontal = world Y
ROWS = math.ceil((BOUNDS["xMax"] - BOUNDS["xMin"]) / GRID - 1e-4)  # vertical = world X
Z_CEILING = 545.0

TILE_FILES = [
    "0004134.mmtile",  # world X -5333..-4800  world Y -1600..-1066
    "0004034.mmtile",  # world X -4800..-4266  world Y -1600..-1066
    "0004133.mmtile",  # world X -5333..-4800  world Y -1066..-533
    "0004033.mmtile",  # world X -4800..-4266  world Y -1066..-533
]
BASE_URL = "https://raw.githubusercontent.com/Torrer/TrinityCore-3.3.5-data/master/mmaps/"
REPO_URL = "https://github.com/Torrer/TrinityCore-3.3.5-data"
CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "raw" / "tiles"
OUT_PATH = Path(__file__).resolve().parent.parent / "web" / "data" / "ironforge_navmesh.json"

# Zone-map landmark positions, converted with WorldMapArea.dbc entry 341
# (Ironforge): locLeft -713.59, locRight -1504.22, locTop -4569.24,
# locBottom -5096.85. x% maps to world Y, y% maps to world X.
LANDMARKS = [
    {"name": "Mystic Ward", "x": -4690.0, "y": -929.0},
    {"name": "Forlorn Cavern", "x": -4625.0, "y": -1106.0},
    {"name": "Hall of Explorers", "x": -4668.0, "y": -1263.0},
    {"name": "Great Forge", "x": -4805.0, "y": -1109.0},
    {"name": "Tinker Town", "x": -4823.0, "y": -1263.0},
    {"name": "Military Ward", "x": -4966.0, "y": -1217.0},
]

POLY = struct.Struct("<I6H6HHBB")  # firstLink, verts[6], neis[6], flags, vertCount, areaAndType
MESH = struct.Struct("<15i10f")
FILE_HDR = struct.Struct("<IIIII")


def download_tiles() -> dict[str, Path]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    paths = {}
    for name in TILE_FILES:
        dst = CACHE_DIR / name
        if not dst.exists() or dst.stat().st_size < 1024:
            print(f"[fetch] {name}")
            try:
                req = urllib.request.Request(BASE_URL + name, headers={"User-Agent": "ironforge-navmesh/1.0"})
                with urllib.request.urlopen(req, timeout=90) as r, open(dst, "wb") as f:
                    f.write(r.read())
            except Exception as exc:
                print(f"[fetch] failed: {exc}")
                return {}
        paths[name] = dst
    return paths


def parse_tile(path: Path):
    data = path.read_bytes()
    _, dt_version, mmap_version, payload, _ = FILE_HDR.unpack_from(data, 0)
    if dt_version != 7 or mmap_version != 5:
        raise ValueError(f"{path.name}: unsupported dt={dt_version} mmap={mmap_version}")
    fields = MESH.unpack_from(data, 20)
    (magic, version, tx, ty, layer, uid, poly_count, vert_count, link_count,
     detail_mesh_count, detail_vert_count, detail_tri_count, bv_count,
     offmesh_count, offmesh_base, *rest) = fields
    if magic != 0x444E4156 or version != 7:
        raise ValueError(f"{path.name}: not a Detour v7 tile")
    vert_off = 120
    verts = struct.unpack_from(f"<{vert_count * 3}f", data, vert_off)
    poly_off = vert_off + vert_count * 12
    polys = []
    for i in range(poly_count):
        vals = POLY.unpack_from(data, poly_off + i * POLY.size)
        vids = vals[1:7]
        flags = vals[13]
        vcount = vals[14]
        area_type = vals[15]
        if vcount < 3 or not (flags & 0x01):  # DT_POLYFLAGS_WALK
            continue
        if (area_type >> 6) != 0:  # off-mesh connection
            continue
        polys.append(tuple(vids[:vcount]))
    return {
        "name": path.name,
        "verts": verts,
        "polys": polys,
        "tile": (tx, ty, layer),
        "mmap_version": mmap_version,
        "payload": payload,
    }


def points_of(tile):
    """Yield world-space triangles from a Detour tile."""
    verts = tile["verts"]
    for poly in tile["polys"]:
        pts = []
        for vi in poly:
            dx = verts[vi * 3]
            dy = verts[vi * 3 + 1]
            dz = verts[vi * 3 + 2]
            pts.append((dz, dx, dy))  # worldX, worldY, worldZ
        for i in range(1, len(pts) - 1):
            yield pts[0], pts[i], pts[i + 1]


def rasterize(tiles, bounds, grid, cols, rows):
    z_layers: dict[tuple[int, int], list[float]] = defaultdict(list)
    x_min, x_max = bounds["xMin"], bounds["xMax"]
    y_min, y_max = bounds["yMin"], bounds["yMax"]
    eps = 1e-6
    for tile in tiles:
        for a, b, c in points_of(tile):
            if max(a[0], b[0], c[0]) < x_min or min(a[0], b[0], c[0]) > x_max:
                continue
            if max(a[1], b[1], c[1]) < y_min or min(a[1], b[1], c[1]) > y_max:
                continue
            c0 = max(0, int((y_max - max(a[1], b[1], c[1])) / grid))
            c1 = min(cols - 1, int((y_max - min(a[1], b[1], c[1])) / grid))
            r0 = max(0, int((x_max - max(a[0], b[0], c[0])) / grid))
            r1 = min(rows - 1, int((x_max - min(a[0], b[0], c[0])) / grid))
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < eps:
                continue
            for row in range(r0, r1 + 1):
                wx = x_max - (row + 0.5) * grid
                for col in range(c0, c1 + 1):
                    wy = y_max - (col + 0.5) * grid
                    w0 = ((b[1] - c[1]) * (wx - c[0]) + (c[0] - b[0]) * (wy - c[1])) / d
                    w1 = ((c[1] - a[1]) * (wx - c[0]) + (a[0] - c[0]) * (wy - c[1])) / d
                    w2 = 1.0 - w0 - w1
                    if w0 < -eps or w1 < -eps or w2 < -eps:
                        continue
                    z = w0 * a[2] + w1 * b[2] + w2 * c[2]
                    layers = z_layers[(col, row)]
                    if not any(abs(z - old) < 0.6 for old in layers):
                        layers.append(z)
    for key in z_layers:
        z_layers[key].sort()
    return z_layers


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-ceiling", action="store_true", help="keep surfaces above the city WMO")
    args = parser.parse_args()

    tiles = download_tiles()
    if not tiles:
        print("Source tiles unavailable. Run scripts/generate_procedural.py to build the fallback dataset.")
        return 1

    parsed = []
    for name, path in tiles.items():
        t = parse_tile(path)
        parsed.append(t)
        print(f"[tile] {name}: polys={len(t['polys'])} verts={len(t['verts']) // 3} header={t['tile']}")

    z_layers = rasterize(parsed, BOUNDS, GRID, COLS, ROWS)
    if not args.no_ceiling:
        trimmed = {}
        for key, layers in z_layers.items():
            inside = [z for z in layers if z <= Z_CEILING]
            if inside:
                trimmed[key] = inside
        z_layers = trimmed

    multi = sum(1 for v in z_layers.values() if len(v) >= 2)
    records = sum(len(v) for v in z_layers.values())
    all_z = [z for v in z_layers.values() for z in v]
    print(f"[grid] {COLS}x{ROWS} cells={len(z_layers)} records={records} multi={multi}")
    print(f"[z] min={min(all_z):.1f} max={max(all_z):.1f} ceiling={'-' if args.no_ceiling else Z_CEILING:.0f}")

    cells = [
        {"gx": col, "gy": row, "zLayers": [round(z, 2) for z in layers]}
        for (col, row), layers in sorted(z_layers.items())
    ]
    payload = {
        "map": "Eastern Kingdoms",
        "mapId": 0,
        "tiles": TILE_FILES,
        "gridSize": round(GRID, 4),
        "bounds": BOUNDS,
        "cols": COLS,
        "rows": ROWS,
        "source": {
            "name": "TrinityCore 3.3.5a mmaps",
            "repository": "Torrer/TrinityCore-3.3.5-data",
            "url": REPO_URL,
            "format": 5,
            "detour": 7,
        },
        "analysis": {
            "zCeiling": None if args.no_ceiling else Z_CEILING,
            "note": "Ironforge interior WMO; the enclosing mountain shell is excluded by elevation.",
        },
        "landmarks": LANDMARKS,
        "stats": {"cells": len(cells), "records": records, "multiLayer": multi},
        "zRange": {"min": round(min(all_z), 2), "max": round(max(all_z), 2)},
        "cells": cells,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"[out] {OUT_PATH} ({OUT_PATH.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
