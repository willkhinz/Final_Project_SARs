#!/usr/bin/env python3
"""Bake the change map as web-mercator map tiles at full resolution, for the Explore page of sar-world/site-v3.

The single change_masks/<date>.webp pictures are 1280 px across the 102.4 km scene (80 m a pixel), which turns to
blobs when you zoom in. This bakes the same change classes from the level-0 radar tiles (20 m a pixel) and cuts them
into standard XYZ tiles, so the map only fetches the detail that is on screen:

  sar-world/data/sanjiang/change_tiles/<date>/<z>/<x>/<y>.webp     z = 5 .. 12 (z12 is about 26 m a pixel here)

The change maths is the same as scripts/bake_site_images.py (change_rgb) and scripts/change_stats.py: the current scan
against the first, 3 x 3 smoothed backscatter, the per-block level correction in change/<date>.png, the 3.5 dB
threshold from changes.json, and the same five class colours. Tiles outside the data are left out (the map is told
the bounds); tiles inside it that have nothing to show are written as tiny transparent tiles, so nothing 404s.

Needs the dated scan folders on disk (they are git-ignored). Usage: python3 scripts/bake_change_tiles.py [date ...]
"""
import json
import math
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.ndimage import map_coordinates, uniform_filter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', 'sar-world', 'data', 'sanjiang')
OUT = os.path.join(ROOT, 'change_tiles')
META = json.load(open(os.path.join(ROOT, 'meta.json')))
DATES = json.load(open(os.path.join(ROOT, 'dates.json')))['dates']
T = json.load(open(os.path.join(ROOT, 'changes.json'))).get('threshold_db', 3.5)
SP, X0, Y0, W, H = META['spacing'], META['x0'], META['y0'], META['width'], META['height']
ZMIN, ZMAX, TILE = 5, 12, 256
MIPS = 8                                                   # 20 m to 2.56 km


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def window(base, prefix, level, px, py, w, h):
    """RGBA float32 window stitched from 256 px tiles with a 1 px gutter (as in bake_site_images.py)."""
    out = np.zeros((h, w, 4), np.float32)
    for ty in range(py // 256, (py + h - 1) // 256 + 1):
        for tx in range(px // 256, (px + w - 1) // 256 + 1):
            p = os.path.join(base, f'{prefix}{level}', f'{tx}_{ty}.webp')
            if tx < 0 or ty < 0 or not os.path.exists(p):
                continue
            t = np.asarray(Image.open(p).convert('RGBA'), np.float32)[1:-1, 1:-1]
            x0, y0 = tx * 256 - px, ty * 256 - py
            sx0, sy0, sx1, sy1 = max(0, -x0), max(0, -y0), min(256, w - x0), min(256, h - y0)
            out[y0 + sy0:y0 + sy1, x0 + sx0:x0 + sx1] = t[sy0:sy1, sx0:sx1]
    return out


def db(m):
    return m[..., 0] / 255 * 25 - 25, m[..., 1] / 255 * 25 - 30


def change_premul(date):
    """Premultiplied RGBA (float32, H x W x 4) of the change classes on the whole grid, scan `date` against the first."""
    B = window(os.path.join(ROOT, DATES[0]['path']), 'L', 0, 0, 0, W, H)
    C = window(os.path.join(ROOT, next(d['path'] for d in DATES if d['date'] == date)), 'L', 0, 0, 0, W, H)
    cor = np.asarray(Image.open(os.path.join(ROOT, 'change', date + '.png')).convert('RGBA'), np.float32) / 255
    ry = np.clip(np.arange(H) // 32, 0, cor.shape[0] - 1)[:, None]
    rx = np.clip(np.arange(W) // 32, 0, cor.shape[1] - 1)[None, :]
    ohv, ohh, rel = cor[..., 0][ry, rx] * 16 - 8, cor[..., 1][ry, rx] * 16 - 8, cor[..., 2][ry, rx]
    v = ((B[..., 3] > 200) & (C[..., 3] > 200)).astype(np.float32)
    hhB, hvB = (uniform_filter(a, 3) for a in db(B))
    hhC, hvC = (uniform_filter(a, 3) for a in db(C))
    del B, C
    wB, wC = 1 - smoothstep(-20, -17, hvB), 1 - smoothstep(-20, -17, hvC)
    land = 1 - np.maximum(wB, wC)
    dHV, dHH = hvC - hvB - ohv, hhC - hhB - ohh
    loss, gain = land * smoothstep(T - 1, T + 1, -dHV), land * smoothstep(T - 1, T + 1, dHV)
    flood = land * smoothstep(T - 1, T + 1, dHH) * (1 - loss) * smoothstep(-2, 0, dHV)
    cls = [(np.clip(wC - wB, 0, 1), (0.10, 0.38, 1.00)), (np.clip(wB - wC, 0, 1), (0.75, 0.35, 0.95)), (loss, (1.00, 0.12, 0.20)),
           (gain, (0.40, 1.00, 0.25)), (flood, (0.05, 0.95, 0.80))]
    wsum = sum(a for a, _ in cls)
    a = np.clip(wsum * 1.5, 0, 1) * v * rel
    out = np.empty((H, W, 4), np.float32)
    k = a / np.maximum(wsum, 1e-3)                         # colour = weighted mean of the class colours; premultiplied by alpha
    for ch in range(3):
        out[..., ch] = sum(w * c[ch] for w, c in cls) * k
    out[..., 3] = a
    return out


def mips(p):
    """Box-filtered halvings of a premultiplied image, so zoomed-out tiles are averaged rather than aliased."""
    lv = [p]
    for _ in range(MIPS - 1):
        q = lv[-1]
        h, w = q.shape[0] // 2 * 2, q.shape[1] // 2 * 2
        q = q[:h, :w]
        lv.append(0.25 * (q[0::2, 0::2] + q[1::2, 0::2] + q[0::2, 1::2] + q[1::2, 1::2]))
    return lv


def tile_ranges():
    """XYZ tile ranges that cover the data grid, per zoom."""
    tr = Transformer.from_crs(32653, 4326, always_xy=True)
    xs, ys = np.meshgrid(np.linspace(X0, X0 + W * SP, 21), np.linspace(Y0, Y0 - H * SP, 21))
    lon, lat = tr.transform(xs.ravel(), ys.ravel())
    lo0, lo1, la0, la1 = min(lon), max(lon), min(lat), max(lat)
    out = {}
    for z in range(ZMIN, ZMAX + 1):
        n = 2 ** z
        tx = lambda lo: int((lo + 180) / 360 * n)
        ty = lambda la: int((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n)
        out[z] = (tx(lo0), tx(lo1), ty(la1), ty(la0))
    return out, (lo0, la0, lo1, la1)


def bake(date):
    lv = mips(change_premul(date))
    to_utm = Transformer.from_crs(4326, 32653, always_xy=True)
    ranges, _ = tile_ranges()
    empty = n = 0
    j, i = np.mgrid[0:TILE, 0:TILE] + 0.5
    for z in range(ZMIN, ZMAX + 1):
        x0, x1, y0, y1 = ranges[z]
        N = TILE * 2 ** z
        lat_c = math.radians(48.0)
        mpp = 2 * math.pi * 6378137 * math.cos(lat_c) / N    # metres per tile pixel here
        L = int(np.clip(math.floor(math.log2(max(mpp / SP, 1))), 0, MIPS - 1))
        img, s = lv[L], SP * 2 ** L
        for tx in range(x0, x1 + 1):
            for ty in range(y0, y1 + 1):
                lon = (tx * TILE + i) / N * 360 - 180
                lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (ty * TILE + j) / N))))
                e, nn = to_utm.transform(lon.ravel(), lat.ravel())
                col = (np.asarray(e) - X0) / s - 0.5
                row = (Y0 - np.asarray(nn)) / s - 0.5
                px = np.stack([map_coordinates(img[..., c], [row, col], order=1, mode='constant', cval=0.0) for c in range(4)], -1).reshape(TILE, TILE, 4)
                a = px[..., 3:4]
                rgb = np.where(a > 1e-4, px[..., :3] / np.maximum(a, 1e-4), 0)
                arr = (np.clip(np.concatenate([rgb, a], -1), 0, 1) * 255 + 0.5).astype(np.uint8)
                d = os.path.join(OUT, date, str(z), str(tx))
                os.makedirs(d, exist_ok=True)
                p = os.path.join(d, f'{ty}.webp')
                if arr[..., 3].max() < 3:
                    Image.new('RGBA', (TILE, TILE), (0, 0, 0, 0)).save(p, lossless=True)
                    empty += 1
                else:
                    Image.fromarray(arr, 'RGBA').save(p, quality=76, alpha_quality=80, method=5)
                n += 1
    return date, n, empty


def main():
    want = sys.argv[1:] or [d['date'] for d in DATES[1:]]
    ranges, bounds = tile_ranges()
    os.makedirs(OUT, exist_ok=True)
    json.dump({'minzoom': ZMIN, 'maxzoom': ZMAX, 'tileSize': TILE, 'bounds': [round(b, 6) for b in bounds],
               'dates': want, 'threshold_db': T}, open(os.path.join(OUT, 'index.json'), 'w'))
    with ProcessPoolExecutor(max_workers=4) as ex:
        for date, n, empty in ex.map(bake, want):
            print(f'{date}: {n} tiles ({empty} empty)', flush=True)


if __name__ == '__main__':
    main()
