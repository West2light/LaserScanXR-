#!/usr/bin/env python3
"""Convert an ASCII point cloud (CRASLAB .asc, UE LiDAR plugin ASCII export, .xyz/.txt)
into a points-only GLB for the point-cloud web demo.

Output GLB: one mesh, one primitive, mode POINTS.
  POSITION  float32 VEC3, metres, Three.js axes (Y up), centred on the crop
  COLOR_0   uint8 normalized VEC4 (alpha = 255)
  _CLASS    uint8 SCALAR (byteStride 4), the source label; GLTFLoader exposes it as geometry attribute "_class"
Also writes <out>.json with point counts, bounds, offset and settings (the manifest).

Example:
  python3 pts_to_glb.py in.txt --out sp.glb --voxel 0.03 --max-points 100000 --exclude-classes 1
"""
import argparse, itertools, json, os, struct, sys
import numpy as np

def read_ascii(path, cols, chunk=2_000_000):
    """Stream an ASCII file into numpy arrays, skipping comment / count lines."""
    want = {name: i for i, name in enumerate(cols)}
    parts = []
    with open(path, 'r', errors='replace') as f:
        lines = (l for l in f if l.strip() and not l.lstrip().startswith(('//', '#')) and len(l.split()) >= 3)
        while True:
            block = list(itertools.islice(lines, chunk))
            if not block:
                break
            a = np.loadtxt(block, dtype=np.float64, ndmin=2)
            parts.append(a[:, :len(cols)])
            print(f'  read {sum(len(p) for p in parts):,} points', file=sys.stderr)
    if not parts:
        sys.exit('no points read')
    a = np.concatenate(parts)
    get = lambda n, default: a[:, want[n]] if n in want and want[n] < a.shape[1] else default
    n = len(a)
    xyz = np.stack([get('x', None), get('y', None), get('z', None)], 1)
    rgb = np.stack([get('r', np.full(n, 200.0)), get('g', np.full(n, 200.0)), get('b', np.full(n, 200.0))], 1)
    cls = get('c', np.zeros(n))
    return xyz, rgb, cls

def write_glb(path, pos, rgba, cls):
    n = len(pos)
    cls4 = np.zeros((n, 4), np.uint8); cls4[:, 0] = cls          # stride 4 for vertex attribute alignment
    views = [pos.astype('<f4').tobytes(), rgba.astype(np.uint8).tobytes(), cls4.tobytes()]
    offs, buf = [], b''
    for v in views:
        offs.append(len(buf)); buf += v + b'\0' * ((4 - len(v) % 4) % 4)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'pcdemo-tools pts_to_glb'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'pointcloud'}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1, '_CLASS': 2}, 'mode': 0}]}],
        'buffers': [{'byteLength': len(buf)}],
        'bufferViews': [
            {'buffer': 0, 'byteOffset': offs[0], 'byteLength': len(views[0]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[1], 'byteLength': len(views[1]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[2], 'byteLength': len(views[2]), 'byteStride': 4, 'target': 34962}],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': n, 'type': 'VEC3',
             'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()},
            {'bufferView': 1, 'componentType': 5121, 'normalized': True, 'count': n, 'type': 'VEC4'},
            {'bufferView': 2, 'componentType': 5121, 'count': n, 'type': 'SCALAR'}]}
    j = json.dumps(gltf, separators=(',', ':')).encode(); j += b' ' * ((4 - len(j) % 4) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(j) + 8 + len(buf)))
        f.write(struct.pack('<I4s', len(j), b'JSON')); f.write(j)
        f.write(struct.pack('<I4s', len(buf), b'BIN\0')); f.write(buf)

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('input'); p.add_argument('--out', required=True)
    p.add_argument('--columns', default='x,y,z,r,g,b,i,c', help='column names in file order (x,y,z,r,g,b,i=intensity,c=class)')
    p.add_argument('--bbox', help='crop in source metres: xmin,ymin,zmin,xmax,ymax,zmax')
    p.add_argument('--exclude-classes', default='', help='comma list of labels to drop, e.g. 1 (ceiling)')
    p.add_argument('--voxel', type=float, default=0.0, help='voxel size in metres (keep 1 point per voxel)')
    p.add_argument('--max-points', type=int, default=0, help='random cap after voxel filter')
    p.add_argument('--flip-y', action='store_true', help='negate source Y (UE exports are left-handed)')
    p.add_argument('--seed', type=int, default=1)
    a = p.parse_args()

    xyz, rgb, cls = read_ascii(a.input, a.columns.split(','))
    n0 = len(xyz)
    keep = np.ones(n0, bool)
    if a.bbox:
        b = [float(v) for v in a.bbox.split(',')]
        keep &= np.all((xyz >= b[:3]) & (xyz <= b[3:]), axis=1)
    if a.exclude_classes:
        keep &= ~np.isin(cls.astype(int), [int(c) for c in a.exclude_classes.split(',')])
    xyz, rgb, cls = xyz[keep], rgb[keep], cls[keep]
    if a.voxel > 0:
        keys = np.floor((xyz - xyz.min(0)) / a.voxel).astype(np.int64)
        _, first = np.unique(keys, axis=0, return_index=True)
        first.sort(); xyz, rgb, cls = xyz[first], rgb[first], cls[first]
    if a.max_points and len(xyz) > a.max_points:
        idx = np.sort(np.random.default_rng(a.seed).choice(len(xyz), a.max_points, replace=False))
        xyz, rgb, cls = xyz[idx], rgb[idx], cls[idx]
    if a.flip_y:
        xyz[:, 1] *= -1
    lo, hi = xyz.min(0), xyz.max(0)
    offset = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])   # centre XY, floor at 0
    local = xyz - offset
    pos = np.stack([local[:, 0], local[:, 2], -local[:, 1]], 1)            # Z-up source -> Y-up three.js
    rgba = np.concatenate([np.clip(rgb, 0, 255), np.full((len(rgb), 1), 255)], 1)
    write_glb(a.out, pos, rgba, cls.astype(np.uint8))
    labels, counts = np.unique(cls.astype(int), return_counts=True)
    manifest = {'source': os.path.basename(a.input), 'pointsRead': int(n0), 'pointsOut': int(len(pos)),
                'bytes': os.path.getsize(a.out), 'sourceOffsetMetres': offset.tolist(),
                'boundsThree': {'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()},
                'settings': {k: v for k, v in vars(a).items() if k not in ('input', 'out')},
                'classCounts': {int(l): int(c) for l, c in zip(labels, counts)}}
    with open(os.path.splitext(a.out)[0] + '.json', 'w') as f:
        json.dump(manifest, f, indent=2)
    print(json.dumps({k: manifest[k] for k in ('pointsRead', 'pointsOut', 'bytes')}))

if __name__ == '__main__':
    main()
