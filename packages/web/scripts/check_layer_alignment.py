"""Alignment check: XYZ map-layer tiles vs the app's radar scan (placed by four corners) and the change tiles.

Stitches the z12 tiles together, samples the radar picture at every tile pixel through the exact UTM 53N geometry
(UL = grid origin, 80 m pixels), and finds the pixel shift that maximises the correlation of edge strength. A pass is
a peak at (0, 0) that falls off evenly on both sides in x and y, and a footprint of 0..5000 grid px.
Usage: python3 packages/web/scripts/check_layer_alignment.py packages/web/src/data/sanjiang/ml_layers packages/web/src/data/sanjiang
Needs numpy, pillow, pyproj.
"""
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from pyproj import Transformer

LAY, APP = Path(sys.argv[1]), Path(sys.argv[2])
Z = 12
X0, Y0, GSP = 308140.0, 5362480.0, 80.0          # radar picture: UL at grid origin, 1280 px of 80 m (1250 px of data)
toutm = Transformer.from_crs(4326, 32653, always_xy=True)


def mosaic(d):
    xs = sorted(int(p.name) for p in (d / str(Z)).iterdir())
    ys = sorted({int(p.stem) for x in xs for p in (d / str(Z) / str(x)).iterdir()})
    W, H = (xs[-1] - xs[0] + 1) * 256, (ys[-1] - ys[0] + 1) * 256
    rgba = np.zeros((H, W, 4), np.uint8)
    for x in xs:
        for p in (d / str(Z) / str(x)).iterdir():
            y = int(p.stem)
            rgba[(y - ys[0]) * 256:(y - ys[0] + 1) * 256, (x - xs[0]) * 256:(x - xs[0] + 1) * 256] = np.array(Image.open(p).convert('RGBA'))
    return rgba, xs[0], ys[0]


def lonlat(px, py, tx0, ty0):
    n = 2 ** Z
    gx, gy = tx0 * 256 + px + 0.5, ty0 * 256 + py + 0.5
    lon = gx / (256 * n) * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * gy / (256 * n)))))
    return lon, lat


def to_grid(H, W, tx0, ty0):
    py, px = np.mgrid[0:H, 0:W]
    n = 2 ** Z
    gx, gy = tx0 * 256 + px + 0.5, ty0 * 256 + py + 0.5
    lon = gx / (256 * n) * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * gy / (256 * n)))))
    x, y = toutm.transform(lon, lat)
    return x, y


def edges(a):
    gy, gx = np.gradient(a.astype(np.float32))
    return np.hypot(gx, gy)


def best_shift(a, b, mask, r=6):
    a, b = (a - a[mask].mean()) / a[mask].std(), (b - b[mask].mean()) / b[mask].std()
    best, res = None, {}
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            sb = np.roll(np.roll(b, dy, 0), dx, 1)
            m = mask & np.roll(np.roll(mask, dy, 0), dx, 1)
            c = float((a[m] * sb[m]).mean())
            res[(dx, dy)] = c
            if best is None or c > res[best]:
                best = (dx, dy)
    print('   profile x:', {k[0]: round(v, 3) for k, v in res.items() if k[1] == 0 and abs(k[0]) <= 4}, ' y:', {k[1]: round(v, 3) for k, v in res.items() if k[0] == 0 and abs(k[1]) <= 4})
    return best, res[best], res[(0, 0)]


radar = np.array(Image.open(APP / 'radar_scans/2026-08-10.webp').convert('RGBA'))
for name in ['rice_score_2026', 'review_state_2026', '../change_tiles/2026-08-22']:      # change_tiles: the shipped, radar-aligned reference
    d = (LAY / name).resolve()
    rgba, tx0, ty0 = mosaic(d)
    H, W = rgba.shape[:2]
    x, y = to_grid(H, W, tx0, ty0)
    c, r = ((x - X0) / GSP).astype(int), ((Y0 - y) / GSP).astype(int)
    inside = (c >= 0) & (c < 1250) & (r >= 0) & (r < 1250)
    rad = np.zeros((H, W), np.float32); rv = np.zeros((H, W), bool)
    rad[inside] = radar[r[inside], c[inside], :3].mean(-1); rv[inside] = radar[r[inside], c[inside], 3] > 0
    valid = rgba[..., 3] > 0
    # footprint: share of layer pixels outside the radar's 100 km data square, and of the square not covered
    out = (valid & ~inside).sum() / max(valid.sum(), 1)
    gx = (x - X0) / 20.0; gyy = (Y0 - y) / 20.0                       # 20 m grid coordinates of each mosaic pixel
    edge = valid & ((gx < 3) | (gx > 4997) | (gyy < 3) | (gyy > 4997))
    print(f'{name}: z{Z} mosaic {W}x{H}, valid px {valid.sum()}, outside radar square {out:.5%}')
    if name.startswith('rice'):
        miss = (inside & ~valid).sum() / inside.sum()
        print(f'  radar square not covered by layer: {miss:.5%}  (manifest: 292 of 25,000,000 grid px no data)')
        lum = rgba[..., :3].mean(-1)
        m = valid & rv
        shift, cbest, c0 = best_shift(edges(rad), edges(lum), m)
        print(f'  edge-correlation peak at shift {shift} px (z12 px ~ 26 m), r={cbest:.3f}; at (0,0) r={c0:.3f}')
        # where does the footprint edge sit, in 20 m grid units? (should hug 0 and 5000)
        vv = valid
        print(f'  layer footprint in grid px: x {gx[vv].min():.1f}..{gx[vv].max():.1f}, y {gyy[vv].min():.1f}..{gyy[vv].max():.1f}')
    if name.startswith('review'):
        m = valid & rv
        lum = rgba[..., :3].mean(-1)
        shift, cbest, c0 = best_shift(edges(rad), edges(lum), m)
        print(f'  edge-correlation peak at shift {shift}, r={cbest:.3f}; at (0,0) r={c0:.3f}')
        cols = rgba[valid][:, :3]
        u, k = np.unique(cols, axis=0, return_counts=True)
        print('  colours:', [(tuple(int(v) for v in uu), int(kk)) for uu, kk in sorted(zip(u, k), key=lambda t: -t[1])[:4]])
    if 'change' in name:
        vv = valid
        print(f'  change footprint in grid px: x {gx[vv].min():.1f}..{gx[vv].max():.1f}, y {gyy[vv].min():.1f}..{gyy[vv].max():.1f}')
