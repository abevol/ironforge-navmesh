#!/usr/bin/env python3
"""Inspect TrinityCore/Detour .mmtile binaries (format used by WotLK 3.3.5a)."""
import struct
import sys
from pathlib import Path

HEADER = struct.Struct("<IIIII")  # magic, dtVersion, mmapVersion, size, usesLiquids+pad
MESH_HEADER = struct.Struct("<15i3f6ff")


def inspect(path: Path) -> None:
    data = path.read_bytes()
    magic, dt_version, mmap_version, size, flags = HEADER.unpack_from(data, 0)
    mesh_off = HEADER.size
    (magic2, version, x, y, layer, user_id, poly_count, vert_count,
     link_count, detail_mesh_count, detail_vert_count, detail_tri_count,
     bv_count, offmesh_count, offmesh_base,
     walk_h, walk_r, walk_c, *floats) = MESH_HEADER.unpack_from(data, mesh_off)
    bmin = floats[:3]
    bmax = floats[3:6]
    bv_quant = floats[6]
    vert_off = mesh_off + MESH_HEADER.size
    verts = struct.unpack_from(f"<{vert_count * 3}f", data, vert_off)
    xs = verts[0::3]
    ys = verts[1::3]
    zs = verts[2::3]
    print(f"== {path.name} ==")
    print(f"file header : magic=0x{magic:08x} dtVersion={dt_version} mmapVersion={mmap_version} payload={size} fileSize={len(data)}")
    print(f"mesh header : magic=0x{magic2:08x} version={version} tile=({x},{y},{layer}) userId={user_id}")
    print(f"counts      : polys={poly_count} verts={vert_count} links={link_count} detailMeshes={detail_mesh_count} detailVerts={detail_vert_count} detailTris={detail_tri_count} bv={bv_count} offmesh={offmesh_count} offmeshBase={offmesh_base}")
    print(f"agent       : height={walk_h:.3f} radius={walk_r:.3f} climb={walk_c:.3f} bvQuant={bv_quant:.3f}")
    print(f"bounds hdr  : bmin={tuple(round(v, 2) for v in bmin)} bmax={tuple(round(v, 2) for v in bmax)}")
    print(f"bounds vert : x[{min(xs):.1f},{max(xs):.1f}] y[{min(ys):.1f},{max(ys):.1f}] z[{min(zs):.1f},{max(zs):.1f}]")
    print(f"first verts : {[tuple(round(v, 2) for v in verts[i:i+3]) for i in range(0, 18, 3)]}")


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        inspect(Path(arg))
