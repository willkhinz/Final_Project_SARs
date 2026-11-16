#!/usr/bin/env python3
"""Change detection between NISAR scans, for the viewer's Change mode.

Compares every scan in sar-world/data/real/dates.json with the first one (the baseline) and writes
  sar-world/data/real/changes.json        per-scan areas (km2) of each change class
  sar-world/data/real/change/<date>.png   small correction map the shader uses (see below)

Why a correction map: two scans of the same place never match exactly. The later scans lose backscatter towards the
far-range swath edge (a 4 km dark strip, up to -11 dB, that is NOT land change) and there is a small scene-wide
radiometric offset (about -1.3 dB in HH by October). So for each scan we estimate the smooth, large-scale difference
(masked Gaussian, sigma ~2.4 km, land pixels only), subtract it, and flag zones where the two scans disagree broadly
(|offset| large) as unreliable. Real change (rivers, flooding, clearings) is local and survives this.

correction PNG (GRID*64 px square, covers the GRID x GRID level-3 tile grid, 32 level-0 pixels per pixel; GRID = 9 for Carauari):
  R = (HV offset + 8) / 16,  G = (HH offset + 8) / 16   (dB, subtract from current - baseline),  B = reliability 0..1

Classes (3x3-smoothed dB, offset-corrected current minus baseline; "water" = smoothed HV below about -18.5 dB):
  water_gain      land -> open water            (flood pulse / river widening)
  water_loss      open water -> land            (river or lake receding, new sandbars)
  canopy_loss     HV drops > 3.5 dB on land     (clearing, degradation)
  canopy_gain     HV rises > 3.5 dB on land     (regrowth, wetter canopy)
  flooded_forest  HH rises > 3.5 dB on land with HV not dropping (double-bounce under a flooded canopy)
Single-pol (HH only, meta.single): "HV" below means HH (the tiles carry HH in G / B), canopy_loss / canopy_gain become HH darker /
brighter and flooded_forest is not computed. --no-broad skips the large-scale offset correction (for scenes where the broad change
IS the signal, e.g. summer melt over an ice sheet); reliability then only trims the footprint edges.
The same maths is in sar-world/src/real.js (mode 2); keep them in sync.

Usage: python3 scripts/change_stats.py [data_root] [--no-broad]      (data_root defaults to sar-world/data/real)
"""
import argparse
import json
import math
import os
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import binary_erosion, gaussian_filter, uniform_filter, zoom

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'sar-world', 'data', 'real')
T = 3.5          # dB threshold (3x3 noise floor of the scans is about +-1.2 dB)
GRID = 9         # level-3 tiles per side (covers the whole granule); set from meta in configure()
L3 = 256         # pixels per tile
SIGMA = 15       # level-3 pixels (160 m each at 20 m spacing) -> ~2.4 km
SINGLE = False   # HH-only data
BROAD = True     # remove the large-scale offset between scans
DOWN = 4         # correction map is stored 4x smaller than level 3
EDGE = 7         # level-3 pixels (~1.1 km) kept clear inside the edge of either scan's footprint: the two footprints never coincide exactly, and the
                 # sliver along the boundary (one scan near the noise floor, the other not) reads as a straight line of fake 'new water'


def configure(root, broad=True):
    """Point the module at one region's data and read its grid size / polarisation."""
    global ROOT, GRID, SINGLE, BROAD
    ROOT = root
    meta = json.load(open(os.path.join(root, 'meta.json')))
    GRID = math.ceil(max(meta['width'], meta['height']) / (L3 * 8))
    SINGLE = bool(meta.get('single'))
    BROAD = broad
    return meta


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def sharpen(rel):
    """Hard cut-off for the smooth reliability map: partially reliable pixels (the soft inner edge of the swath-edge artifact) give
    false red 'canopy loss' specks, so below ~0.75 a pixel counts as not comparable. Same function in real.js (mode 2)."""
    return smoothstep(0.75, 0.95, np.clip(rel, 0, 1))


def tile(base, level, k):
    p = os.path.join(base, f'L{level}', k + '.webp')
    if not os.path.exists(p):
        return None
    return np.asarray(Image.open(p).convert('RGBA')).astype(np.float32)[1:-1, 1:-1]


def mosaic3(base, keys3):
    m = np.zeros((GRID * L3, GRID * L3, 4), np.float32)
    for k in keys3:
        t = tile(base, 3, k)
        if t is None:
            continue
        x, y = map(int, k.split('_'))
        m[y * L3:(y + 1) * L3, x * L3:(x + 1) * L3] = t
    return m


def db(m):
    hh = m[..., 0] / 255 * 25 - 25
    return hh, (hh if SINGLE else m[..., 1] / 255 * 25 - 30)          # HH, HV (HH again for single-pol)


def flood_class(land, dHH, dHV, loss):
    if SINGLE:
        return np.zeros_like(land)
    return land * smoothstep(T - 1, T + 1, dHH) * (1 - loss) * smoothstep(-2, 0, dHV)


def correction(B, C):
    """Smooth large-scale (dB) offset of current vs baseline, and a reliability map, at level-3 resolution."""
    hhB, hvB = db(B)
    hhC, hvC = db(C)
    valid = (B[..., 3] > 200) & (C[..., 3] > 200)
    land = valid & (hvB > -17) & (hvC > -17)
    w = gaussian_filter(land.astype(np.float32), SIGMA)
    out = []
    for d in (hvC - hvB, hhC - hhB):
        off = gaussian_filter(np.where(land, d, 0).astype(np.float32), SIGMA) / np.maximum(w, 1e-3)
        out.append(np.where(w > 0.02, off, 0))
    off_hv, off_hh = np.clip(out[0], -8, 8), np.clip(out[1], -8, 8)
    if not BROAD:
        off_hv = np.zeros_like(off_hv); off_hh = np.zeros_like(off_hh)
    rel = (1 - smoothstep(1.5, 3.0, np.abs(off_hv))) * (1 - smoothstep(2.5, 4.5, np.abs(off_hh - np.median(off_hh[land]) if land.any() else off_hh)))
    core = binary_erosion(valid, iterations=EDGE)
    rel = rel * gaussian_filter(core.astype(np.float32), 1.5)
    return off_hv, off_hh, rel.astype(np.float32)


def save_map(off_hv, off_hh, rel, path):
    n = GRID * L3 // DOWN
    def down(a): return a.reshape(n, DOWN, n, DOWN).mean((1, 3))
    rgba = np.stack([(down(off_hv) + 8) / 16, (down(off_hh) + 8) / 16, down(rel), np.ones((n, n))], -1)
    Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').save(path, optimize=True)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('root', nargs='?', default=ROOT); ap.add_argument('--no-broad', action='store_true')
    a = ap.parse_args()
    run(a.root, not a.no_broad)


def run(root, broad=True):
    configure(root, broad)
    dates = json.load(open(os.path.join(ROOT, 'dates.json')))['dates']
    meta = json.load(open(os.path.join(ROOT, 'meta.json')))
    keys0 = [k.replace(',', '_') for k in meta['exists']['0']]
    keys3 = [k.replace(',', '_') for k in meta['exists']['3']]
    pix_km2 = (meta['spacing'] / 1000) ** 2
    os.makedirs(os.path.join(ROOT, 'change'), exist_ok=True)
    base_dir = os.path.join(ROOT, dates[0]['path'])
    B3 = mosaic3(base_dir, keys3)
    print('baseline', dates[0]['date'], len(keys0), 'level-0 tiles')
    base0 = {k: tile(base_dir, 0, k) for k in keys0}
    out = []
    for i, d in enumerate(dates):
        cur_dir = os.path.join(ROOT, d['path'])
        acc = dict(water_gain=0.0, water_loss=0.0, canopy_loss=0.0, canopy_gain=0.0, flooded_forest=0.0, valid=0.0, masked=0.0)
        if i == 0:
            out.append({'date': d['date'], **{k: 0.0 for k in acc}})
            continue
        off_hv, off_hh, rel = correction(B3, mosaic3(cur_dir, keys3))
        save_map(off_hv, off_hh, rel, os.path.join(ROOT, 'change', d['date'] + '.png'))
        for k in keys0:
            b, c = base0[k], tile(cur_dir, 0, k)
            if b is None or c is None:
                continue
            x, y = map(int, k.split('_'))
            sl = (slice(y * 32, y * 32 + 33), slice(x * 32, x * 32 + 33))      # this tile's footprint at level 3 (+1 for interpolation)
            def up(a): return zoom(a[sl], 8, order=1)[:256, :256]
            ohv, ohh, rl = up(off_hv), up(off_hh), sharpen(up(rel))
            v = (b[..., 3] > 200) & (c[..., 3] > 200)
            hhB, hvB = db(b)
            hhC, hvC = db(c)
            hhB, hvB, hhC, hvC = (uniform_filter(a, 3) for a in (hhB, hvB, hhC, hvC))
            wB, wC = (1 - smoothstep(-20, -17, a) for a in (hvB, hvC))
            land = 1 - np.maximum(wB, wC)
            dHV, dHH = hvC - hvB - ohv, hhC - hhB - ohh
            loss = land * smoothstep(T - 1, T + 1, -dHV)
            gain = land * smoothstep(T - 1, T + 1, dHV)
            flood = flood_class(land, dHH, dHV, loss)
            for name, arr in (('water_gain', np.clip(wC - wB, 0, 1)), ('water_loss', np.clip(wB - wC, 0, 1)),
                              ('canopy_loss', loss), ('canopy_gain', gain), ('flooded_forest', flood)):
                acc[name] += float((arr * rl)[v].sum()) * pix_km2
            acc['valid'] += float(v.sum()) * pix_km2
            acc['masked'] += float(((1 - rl)[v]).sum()) * pix_km2
        row = {'date': d['date'], **{k: round(x, 2) for k, x in acc.items()}}
        print(row)
        out.append(row)
    json.dump({'baseline': dates[0]['date'], 'pixelKm2': pix_km2, 'threshold_db': T, 'grid': GRID, 'single': SINGLE, 'broadCorrection': BROAD, 'dates': out},
              open(os.path.join(ROOT, 'changes.json'), 'w'), separators=(',', ':'))
    print('wrote changes.json and change/*.png')


if __name__ == '__main__':
    sys.exit(main())
