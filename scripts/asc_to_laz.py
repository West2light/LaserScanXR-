"""Convert the CRASLAB annotated ASCII cloud (.asc) to LAZ *without losing the class labels*.

Why labels got lost before: the .asc stores the label as a float column ("Classification", e.g. "14.000")
and uses ids 0-33. Most converters import that column as a generic scalar field and drop it on export,
and LAS point formats 0-5 only have 5 bits for classification (0-31), so ids 32-33 cannot fit there.

This script writes LAS 1.4, point format 7 (XYZ + RGB + 8-bit classification) and keeps the label twice:
  * classification = label id (8-bit, so 0-33 fit; viewers can colour by class)
  * extra-bytes dimension "label" (uint8): unambiguous copy that no tool will reinterpret
    as an ASPRS class (in ASPRS, 2 = ground, 6 = building, ...).
It streams the file in chunks (constant memory), can crop to a bounding box, and checks the result.

Usage
  python asc_to_laz.py IN.asc OUT.laz [--bbox XMIN YMIN ZMIN XMAX YMAX ZMAX] [--chunk 2000000] [--limit N]
  python asc_to_laz.py --verify OUT.laz
Requires: numpy, pandas, laspy[lazrs]   (pip install numpy pandas "laspy[lazrs]")
"""
import argparse
import sys
import time

import numpy as np
import pandas as pd
import laspy

SCALE = 1e-4  # the .asc has 4 decimals -> lossless


def read_header(path):
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        names = f.readline().lstrip('/').split()
        count_line = f.readline().strip()
    expected = int(count_line) if count_line.isdigit() else None
    skip = 2 if expected is not None else 1
    return names, expected, skip


def make_header(offset):
    h = laspy.LasHeader(point_format=7, version='1.4')
    h.scales = np.array([SCALE] * 3)
    h.offsets = np.asarray(offset, dtype=float)
    h.add_extra_dim(laspy.ExtraBytesParams(name='label', type=np.uint8, description='CRASLAB class id 0-33'))
    h.generating_software = 'asc_to_laz.py'
    return h


def convert(src, dst, bbox=None, chunk=2_000_000, limit=None):
    names, expected, skip = read_header(src)
    cols = [n.lower() for n in names]
    need = ['x', 'y', 'z', 'r', 'g', 'b', 'intensity', 'classification']
    if cols[:8] != need:
        sys.exit(f'unexpected columns {names}; expected {need}')
    print(f'columns: {names}, points in header: {expected}')

    reader = pd.read_csv(src, sep=r'\s+', header=None, skiprows=skip, names=need, chunksize=chunk,
                         nrows=limit, dtype=np.float64, engine='c')
    writer = None
    hist = np.zeros(256, dtype=np.int64)
    read = kept = 0
    t0 = time.time()
    try:
        for df in reader:
            a = df.to_numpy()
            read += len(a)
            if bbox is not None:
                m = np.all((a[:, :3] >= bbox[:3]) & (a[:, :3] <= bbox[3:]), axis=1)
                a = a[m]
            if not len(a):
                continue
            lab_f = a[:, 7]
            lab = np.rint(lab_f).astype(np.int64)
            if np.any(np.abs(lab_f - lab) > 1e-6) or lab.min() < 0 or lab.max() > 255:
                sys.exit(f'non-integer or out-of-range label near point {read}')
            if writer is None:
                offset = np.floor(a[:, :3].min(axis=0))
                writer = laspy.open(dst, mode='w', header=make_header(offset))
            p = laspy.ScaleAwarePointRecord.zeros(len(a), header=writer.header)
            p.x, p.y, p.z = a[:, 0], a[:, 1], a[:, 2]
            rgb = np.clip(np.rint(a[:, 3:6]), 0, 255).astype(np.uint16) * 257  # 8-bit -> 16-bit LAS colour
            p.red, p.green, p.blue = rgb[:, 0], rgb[:, 1], rgb[:, 2]
            p.intensity = np.clip(np.rint(a[:, 6] * 65535), 0, 65535).astype(np.uint16)
            p.classification = lab.astype(np.uint8)
            p.label = lab.astype(np.uint8)
            writer.write_points(p)
            hist += np.bincount(lab, minlength=256)
            kept += len(a)
            rate = read / max(time.time() - t0, 1e-6)
            eta = f', ~{(expected - read) / rate / 60:.0f} min left' if expected and not limit else ''
            print(f'  read {read:,}  kept {kept:,}  ({rate / 1e6:.2f} M pts/s{eta})', flush=True)
    finally:
        if writer is not None:
            writer.close()
    if writer is None:
        sys.exit('no points written (bbox empty?)')
    if expected and not limit and bbox is None and read != expected:
        print(f'WARNING: header says {expected:,} points, read {read:,}')
    print(f'done: {kept:,} points -> {dst} in {(time.time() - t0) / 60:.1f} min')
    print_hist('labels written', hist)
    return hist


def print_hist(title, hist):
    used = np.nonzero(hist)[0]
    print(f'{title}: {len(used)} classes')
    for k in used:
        print(f'  {k:3d}: {hist[k]:,}')


def verify(path):
    hist_c = np.zeros(256, dtype=np.int64)
    hist_l = np.zeros(256, dtype=np.int64)
    with laspy.open(path) as f:
        h = f.header
        print(f'{path}: LAS {h.version}, point format {h.point_format.id}, {h.point_count:,} points, '
              f'extra dims {list(h.point_format.extra_dimension_names)}')
        for pts in f.chunk_iterator(2_000_000):
            hist_c += np.bincount(np.asarray(pts.classification), minlength=256)
            hist_l += np.bincount(np.asarray(pts.label), minlength=256)
    print_hist('classification', hist_c)
    print('label == classification:', bool(np.array_equal(hist_c, hist_l)))
    return hist_c


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src')
    ap.add_argument('dst', nargs='?')
    ap.add_argument('--bbox', nargs=6, type=float, metavar=('XMIN', 'YMIN', 'ZMIN', 'XMAX', 'YMAX', 'ZMAX'))
    ap.add_argument('--chunk', type=int, default=2_000_000)
    ap.add_argument('--limit', type=int, help='only read the first N points (for a quick test)')
    ap.add_argument('--verify', action='store_true', help='read SRC (a .laz/.las) and print its label histogram')
    a = ap.parse_args()
    if a.verify:
        verify(a.src)
    else:
        if not a.dst:
            ap.error('OUT.laz is required')
        convert(a.src, a.dst, np.array(a.bbox) if a.bbox else None, a.chunk, a.limit)
