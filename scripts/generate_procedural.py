#!/usr/bin/env python3
"""Deterministic procedural fallback for the Ironforge N avMesh dashboard.

Used only when the public TrinityCore mmaps cannot be downloaded. The geometry
follows Ironforge's real topology: a central Great Forge ring around a lava pit,
the Commons ring, an outer promenade, five ward chambers on the ring, a
north-west gate ramp and several upper galleries that overlap lower floors.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

GRID = 533.3333 / 128.0
BOUNDS = {"xMin": -5110.0, "xMax": -4550.0, "yMin": -1400.0, "yMax": -800.0}
COLS = math.ceil((BOUNDS["yMax"] - BOUNDS["yMin"]) / GRID - 1e-4)
ROWS = math.ceil((BOUNDS["xMax"] - BOUNDS["xMin"]) / GRID - 1e-4)
OUT = Path(__file__).resolve().parent.parent / "web" / "data" / "ironforge_navmesh.json"

CX, CY = -4805.0, -1110.0
TAU = math.tau

LANDMARKS = [
    {"name": "Mystic Ward", "x": -4690.0, "y": -929.0},
    {"name": "Forlorn Cavern", "x": -4625.0, "y": -1106.0},
    {"name": "Hall of Explorers", "x": -4668.0, "y": -1263.0},
    {"name": "Great Forge", "x": CX, "y": CY},
    {"name": "Tinker Town", "x": -4823.0, "y": -1263.0},
    {"name": "Military Ward", "x": -4966.0, "y": -1217.0},
]

# name, angle (deg), half width (deg), z at inner edge, z at outer edge
WARDS = [
    ("Mystic", 57.0, 15.0, 388.0, 392.0),
    ("Forlorn", 1.0, 14.0, 382.0, 385.0),
    ("Hall", -48.0, 15.0, 387.0, 391.0),
    ("Tinker", -97.0, 14.0, 384.0, 388.0),
    ("Military", -146.0, 15.0, 389.0, 393.0),
]


def ang(x: float, y: float) -> float:
    return math.degrees(math.atan2(y - CY, x - CX))


def delta(a: float, b: float) -> float:
    return (a - b + 180.0) % 360.0 - 180.0


def surface_z(x: float, y: float) -> list[float]:
    dx, dy = x - CX, y - CY
    r = math.hypot(dx, dy)
    a = ang(x, y)
    out: list[float] = []

    # Great Forge: lower bowl and an upper balcony broken into four terraces.
    if 40.0 <= r <= 105.0:
        out.append(379.0 + (r - 40.0) * 0.075)
    if 78.0 <= r <= 110.0 and any(abs(delta(a, base)) < 42.0 for base in (20.0, 110.0, 200.0, 290.0)):
        out.append(393.5)
    # Old Ironforge undercroft below the forge.
    if 48.0 <= r <= 88.0 and abs(delta(a, 210.0)) < 120.0:
        out.append(371.0)

    # The Commons and its lower concourse.
    cx, cy = -4900.0, -1010.0
    d = math.hypot(x - cx, y - cy)
    if d <= 88.0:
        out.append(386.5)
    if d <= 62.0:
        out.append(375.0)

    # Main circular hall and outer promenade.
    if 114.0 <= r <= 160.0:
        out.append(385.5)
    if 184.0 <= r <= 226.0:
        out.append(389.5 + 0.004 * (r - 184.0))

    # Five ward chambers; three have an upper gallery.
    for name, base_a, half, z_in, z_out in WARDS:
        if 150.0 <= r <= 216.0 and abs(delta(a, base_a)) <= half:
            out.append(z_in + (z_out - z_in) * (r - 150.0) / 66.0)
        if name in ("Mystic", "Hall", "Tinker") and 164.0 <= r <= 206.0 and abs(delta(a, base_a)) <= half * 0.62:
            out.append(z_out + 8.5)
        if name == "Forlorn" and 168.0 <= r <= 202.0 and abs(delta(a, base_a)) <= half * 0.5:
            out.append(z_out - 7.0)

    # Radial spokes from the inner ring to the outer promenade.
    for _, base_a, _, _, _ in WARDS:
        if 156.0 <= r <= 190.0 and abs(delta(a, base_a)) <= 4.0:
            out.append(386.0)

    # North-west gate ramp, descending out of the mountain.
    gate_a = 133.0
    if 180.0 <= r <= 318.0 and abs(delta(a, gate_a)) <= 9.0:
        out.append(388.0 - max(0.0, r - 196.0) * 0.085)
    if 300.0 <= r <= 330.0 and abs(delta(a, gate_a)) <= 18.0:
        out.append(369.0)
    # Deeprun Tram trench below Tinker Town.
    if 226.0 <= r <= 262.0 and abs(delta(a, -97.0)) <= 7.0:
        out.append(374.0)

    return sorted({round(z, 2) for z in out})


def main() -> None:
    cells = []
    for gy in range(ROWS):
        wx = BOUNDS["xMax"] - (gy + 0.5) * GRID
        for gx in range(COLS):
            wy = BOUNDS["yMax"] - (gx + 0.5) * GRID
            layers = surface_z(wx, wy)
            if layers:
                cells.append({"gx": gx, "gy": gy, "zLayers": layers})
    records = sum(len(c["zLayers"]) for c in cells)
    multi = sum(1 for c in cells if len(c["zLayers"]) >= 2)
    zs = [z for c in cells for z in c["zLayers"]]
    payload = {
        "map": "Eastern Kingdoms",
        "mapId": 0,
        "tiles": ["procedural"],
        "gridSize": round(GRID, 4),
        "bounds": BOUNDS,
        "cols": COLS,
        "rows": ROWS,
        "source": {
            "name": "Procedural Ironforge topology",
            "repository": "local fallback",
            "url": "",
            "format": 5,
            "detour": 7,
        },
        "analysis": {
            "zCeiling": None,
            "note": "Fallback geometry generated from Ironforge's documented ring topology.",
        },
        "landmarks": LANDMARKS,
        "stats": {"cells": len(cells), "records": records, "multiLayer": multi},
        "zRange": {"min": min(zs), "max": max(zs)},
        "cells": cells,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"[procedural] cells={len(cells)} records={records} multi={multi} -> {OUT}")


if __name__ == "__main__":
    main()
