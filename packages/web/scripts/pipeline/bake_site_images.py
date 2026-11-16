#!/usr/bin/env python3
"""Bake the images the landing page (sar-world/index.html) uses, from the same tiles the viewer streams.

Writes into sar-world/site/img/:
  stage_radar.webp   whole granule, level 3 (160 m): R = HH, G = HV (tile encoding), B = valid mask
  stage_color.webp   whole granule, Sentinel-2 true colour
  stage_relief.webp  whole granule: R = height 0..1 over hrange, G/B = surface normal x/y (for hill shading)
  view_color/radar/change.webp   one window around Carauari in the three renderings
  cmp_before/after.webp, cmp_change.webp   radar on the first and last scan + the change classes, one river bend
  poster.webp        dimmed still for the "load the live map" frame

Everything here is derived from files already in sar-world/data/real (no downloads). The change maths mirrors
scripts/change_stats.py. The dated scan folders are git-ignored, so the compare / change images need them on disk.

Usage: python3 scripts/bake_site_images.py [carauari|sanjiang] [relief]     (default: sanjiang; 'relief' writes only stage_relief.webp)
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, uniform_filter, zoom

# Per-region choices. stage_level: tile level of the whole-scene textures (aim for ~1250 px across: 3 for the 333 km
# Carauari granule, 2 for the 100 km Sanjiang one). town: window centre in local metres (x east, z south) for the three
# view_* images. hotspot: events.json id for the before/after bend. relief_k: slope exaggeration baked into the normals.
CONFIGS = {
    'carauari': dict(data='real', stage_level=3, town=(-9340.0, -24820.0), hotspot='water_loss-1', relief_k=22.0, poster_level=2, relief_range=None),
    'sanjiang': dict(data='sanjiang', stage_level=2, town=(5600.0, -3400.0), hotspot='water_loss-3', relief_k=9.0, poster_level=1, relief_range=(-10.0, 340.0)),
}
CFG = CONFIGS[sys.argv[1] if len(sys.argv) > 1 else 'sanjiang']
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('SAR_DATA_ROOT') or os.path.join(HERE, '..', 'sar-world', 'data', CFG['data'])      # SAR_DATA_ROOT / SAR_IMG_OUT: bake somewhere else (e.g. from a rebuilt H tile set)
OUT = os.environ.get('SAR_IMG_OUT') or os.path.join(HERE, '..', 'sar-world', 'site', 'img')
META = json.load(open(os.path.join(ROOT, 'meta.json')))
DATES = json.load(open(os.path.join(ROOT, 'dates.json')))['dates']
SP, HX, HZ = META['spacing'], META['width'] * META['spacing'] / 2, META['height'] * META['spacing'] / 2
T = json.load(open(os.path.join(ROOT, 'changes.json'))).get('threshold_db', 3.5)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def window(base, prefix, level, px, py, w, h):
    """RGBA float32 window (pixel coords at that level) stitched from 256 px tiles with a 1 px gutter."""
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


def around(base, prefix, level, x, z, w, h):
    """Window of w x h pixels at `level`, centred on local metres (x east, z south)."""
    s = SP * (1 << level)
    return window(base, prefix, level, int((x + HX) / s - w / 2), int((z + HZ) / s - h / 2), w, h)


def db(m):
    return m[..., 0] / 255 * 25 - 25, m[..., 1] / 255 * 25 - 30


def radar_rgb(m):
    """The viewer's Radar mode colours (src/real.js radarRGB)."""
    hh, hv = db(m)
    rgb = np.stack([np.clip((hh + 20) / 20, 0, 1) ** 1.6 * 0.9, np.clip((hv + 22) / 14, 0, 1), np.clip((hh - hv) / 20, 0, 1)], -1)
    return rgb * (m[..., 3:4] > 127)


def color_rgb(m):
    c = np.clip(m[..., :3] / 255 * 1.8, 0, 1)
    return np.clip(c ** 0.82 * 1.08, 0, 1)                     # same x1.8 lift as the viewer, then a little gamma for the web


def change_rgb(x, z, w, h, date):
    """Change classes for one window at level 0, current scan vs the first: same maths as change_stats.py."""
    B = around(os.path.join(ROOT, DATES[0]['path']), 'L', 0, x, z, w, h)
    C = around(os.path.join(ROOT, next(d['path'] for d in DATES if d['date'] == date)), 'L', 0, x, z, w, h)
    cor = np.asarray(Image.open(os.path.join(ROOT, 'change', date + '.png')).convert('RGBA'), np.float32) / 255
    px0, py0 = (x + HX) / SP - w / 2, (z + HZ) / SP - h / 2
    yy, xx = np.mgrid[0:h, 0:w]
    ci = np.clip(((yy + py0) / 32).astype(int), 0, cor.shape[0] - 1), np.clip(((xx + px0) / 32).astype(int), 0, cor.shape[1] - 1)
    ohv, ohh, rel = cor[..., 0][ci] * 16 - 8, cor[..., 1][ci] * 16 - 8, cor[..., 2][ci]
    v = (B[..., 3] > 200) & (C[..., 3] > 200)
    hhB, hvB = (uniform_filter(a, 3) for a in db(B))
    hhC, hvC = (uniform_filter(a, 3) for a in db(C))
    wB, wC = 1 - smoothstep(-20, -17, hvB), 1 - smoothstep(-20, -17, hvC)
    land = 1 - np.maximum(wB, wC)
    dHV, dHH = hvC - hvB - ohv, hhC - hhB - ohh
    loss, gain = land * smoothstep(T - 1, T + 1, -dHV), land * smoothstep(T - 1, T + 1, dHV)
    flood = land * smoothstep(T - 1, T + 1, dHH) * (1 - loss) * smoothstep(-2, 0, dHV)
    cls = [(np.clip(wC - wB, 0, 1), (0.10, 0.38, 1.00)), (np.clip(wB - wC, 0, 1), (0.75, 0.35, 0.95)), (loss, (1.00, 0.12, 0.20)),
           (gain, (0.40, 1.00, 0.25)), (flood, (0.05, 0.95, 0.80))]
    wsum = sum(a for a, _ in cls)
    col = sum(a[..., None] * np.array(c) for a, c in cls) / np.maximum(wsum, 1e-3)[..., None]
    a = (np.clip(wsum * 1.5, 0, 1) * v * rel)[..., None]
    under = (0.07 + 0.20 * np.clip((hvC + 22) / 14, 0, 1))[..., None] * np.ones(3) * v[..., None]
    return under * (1 - a) + col * a, np.concatenate([col, a], -1)


def save(arr, name, scale=1, q=86):
    im = Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8))
    if scale != 1:
        im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
    p = os.path.join(OUT, name)
    im.save(p, quality=q, method=6) if name.endswith('.webp') else im.save(p, optimize=True)
    print(f'{name:22s} {im.width} x {im.height}  {os.path.getsize(p) / 1024:.0f} KB')


def main():
    os.makedirs(OUT, exist_ok=True)
    # ---- whole granule for the 3D stage (Carauari: level 3, 160 m pixels, 2084 x 2034; Sanjiang: level 2, 80 m, 1250 x 1250)
    lv = CFG['stage_level']
    W3, H3 = -(-META['width'] // (1 << lv)) + (1 if lv == 3 else 0), META['height'] // (1 << lv)
    only_relief = 'relief' in sys.argv[2:]
    if not only_relief:
        L = window(ROOT, 'L', lv, 0, 0, W3, H3)
        valid = gaussian_filter((L[..., 3] > 127).astype(np.float32), 1.2)
        save(np.stack([L[..., 0] / 255, L[..., 1] / 255, valid], -1), 'stage_radar.webp', q=90)
        save(color_rgb(window(ROOT, 'C', lv, 0, 0, W3, H3)), 'stage_color.webp', q=88)
    Hh = window(ROOT, 'H', lv, 0, 0, W3, H3)
    hm = gaussian_filter((Hh[..., 0] * 256 + Hh[..., 1]) / META['hscale'] - META['hoff'], 1.0)
    lo, hi = CFG['relief_range'] or META['hrange']
    gy, gx = np.gradient(hm, SP * (1 << lv))
    k = CFG['relief_k']                                        # slope exaggeration baked into the normals (these plains are very flat)
    n = np.stack([-gx * k, -gy * k, np.ones_like(hm)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    save(np.stack([np.clip((hm - lo) / (hi - lo), 0, 1), n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5], -1), 'stage_relief.webp', q=93)
    if 'relief' in sys.argv[2:]:
        return

    # ---- three renderings of one window around the town / fields (level 0, 20 m): 22.4 x 14 km
    town = CFG['town']
    w, h = 1120, 700
    last = DATES[-1]['date']
    save(color_rgb(around(ROOT, 'C', 0, *town, w, h)), 'view_color.webp', q=84)
    save(radar_rgb(around(ROOT, 'L', 0, *town, w, h)) ** 0.9, 'view_radar.webp', q=84)
    save(change_rgb(*town, w, h, last)[0] ** 0.8, 'view_change.webp', q=84)

    # ---- before / after on the bend where the river pulled back (events.json water_loss-1), 12 x 7.5 km shown at 2x
    ev = json.load(open(os.path.join(ROOT, 'events.json')))
    hs = next(x for x in ev['hotspots'] if x['id'] == CFG['hotspot'])
    w, h = 600, 376
    for name, d in (('cmp_before.webp', DATES[0]), ('cmp_after.webp', DATES[-1])):
        save(radar_rgb(around(os.path.join(ROOT, d['path']), 'L', 0, hs['x'], hs['z'], w, h)) ** 0.9, name, scale=2, q=84)
    save(change_rgb(hs['x'], hs['z'], w, h, last)[0] ** 0.8, 'cmp_change.webp', scale=2, q=84)

    # ---- poster for the live-map frame: the radar scene at level 2 around the town, dimmed
    P = radar_rgb(around(ROOT, 'L', CFG['poster_level'], town[0], town[1], 1280, 720)) ** 0.9
    save(P * 0.55, 'poster.webp', q=80)


if __name__ == '__main__':
    main()
