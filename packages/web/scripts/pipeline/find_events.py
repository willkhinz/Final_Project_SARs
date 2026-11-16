#!/usr/bin/env python3
"""Find the places where the NISAR scans really changed, for the viewer's guided tour.

Uses the same change classes, offset correction and reliability masking as scripts/change_stats.py (run that first), on the 80 m
level-2 tiles. For each class (new water, water receded, flooded forest, canopy loss, canopy gain) it takes the scan where the
class is largest, finds the 6 km x 6 km windows holding the most changed area (non-maximum suppressed, >= 12 km apart), then
measures each window on every scan so the tour can say what happened and when.

Writes sar-world/data/real/events.json:
  { baseline, windowKm, landmarks: [{name, x, z}], hotspots: [{id, cls, x, z, peakDate, peakKm2, series: [{date, km2}]}] }
x / z are viewer world metres (x = UTM grid east, z = grid south, origin = granule centre).

Usage: python3 scripts/find_events.py [data_root] [--landmarks '[{"name": "Mon", "lon": 95.1, "lat": 26.75}]']
Without --landmarks it looks for Carauari (the densest cleared ground near the original viewer start point); with it the given
places are converted to viewer x / z. Window and spacing scale with meta.spacing (6 km window, 12 km apart).
"""
import argparse
import json
import os
import sys

import numpy as np
from scipy.ndimage import uniform_filter, zoom

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import change_stats as cs   # noqa: E402

ROOT = cs.ROOT
CLASSES = ['water_gain', 'water_loss', 'flooded_forest', 'canopy_loss', 'canopy_gain']
WIN = 75          # window size in level-2 pixels (80 m) -> 6 km (rescaled from meta.spacing in main)
SEP = 150         # minimum distance between hotspots of one class (px) -> 12 km
TOP = 3           # hotspots kept per class
T = cs.T


def tile_classes(b, c, ohv, ohh, rl):
    """Class rasters (0..1, already multiplied by reliability) for one level-2 tile pair, plus the validity mask."""
    v = (b[..., 3] > 200) & (c[..., 3] > 200)
    hhB, hvB = cs.db(b)
    hhC, hvC = cs.db(c)
    wB, wC = (1 - cs.smoothstep(-20, -17, a) for a in (hvB, hvC))
    land = 1 - np.maximum(wB, wC)
    dHV, dHH = hvC - hvB - ohv, hhC - hhB - ohh
    loss = land * cs.smoothstep(T - 1, T + 1, -dHV)
    out = {
        'water_gain': np.clip(wC - wB, 0, 1),
        'water_loss': np.clip(wB - wC, 0, 1),
        'canopy_loss': loss,
        'canopy_gain': land * cs.smoothstep(T - 1, T + 1, dHV),
        'flooded_forest': cs.flood_class(land, dHH, dHV, loss),
    }
    return {k: (a * rl * v).astype(np.float32) for k, a in out.items()}, v


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('root', nargs='?', default=cs.ROOT); ap.add_argument('--landmarks'); ap.add_argument('--no-broad', action='store_true')
    a = ap.parse_args()
    run(a.root, json.loads(a.landmarks) if a.landmarks else None, not a.no_broad)


def run(root, landmarks=None, broad=True):
    global ROOT, WIN, SEP
    cs.configure(root, broad); ROOT = root
    dates = json.load(open(os.path.join(ROOT, 'dates.json')))['dates']
    meta = json.load(open(os.path.join(ROOT, 'meta.json')))
    chg = json.load(open(os.path.join(ROOT, 'changes.json')))['dates']
    keys3 = [k.replace(',', '_') for k in meta['exists']['3']]
    keys2 = [tuple(map(int, k.split(','))) for k in meta['exists']['2']]
    px_m = meta['spacing'] * 4                                                      # level-2 pixel size
    px_km2 = (px_m / 1000) ** 2
    WIN = int(round(6000 / px_m)) | 1; SEP = int(round(12000 / px_m))
    hx, hz = meta['width'] * meta['spacing'] / 2, meta['height'] * meta['spacing'] / 2
    n = (max(max(x, y) for x, y in keys2) + 1) * 256
    base_dir = os.path.join(ROOT, dates[0]['path'])
    B3 = cs.mosaic3(base_dir, keys3)
    peak = {c: int(np.argmax([r[c] for r in chg])) for c in CLASSES}
    print('peak date per class:', {c: dates[i]['date'] for c, i in peak.items()})

    def date_pass(i, visit):
        """Run visit(tx, ty, classes) over every level-2 tile for date i."""
        cur_dir = os.path.join(ROOT, dates[i]['path'])
        off_hv, off_hh, rel = cs.correction(B3, cs.mosaic3(cur_dir, keys3))
        for tx, ty in keys2:
            b = cs.tile(base_dir, 2, f'{tx}_{ty}')
            c = cs.tile(cur_dir, 2, f'{tx}_{ty}')
            if b is None or c is None:
                continue
            sl = (slice(ty * 128, ty * 128 + 129), slice(tx * 128, tx * 128 + 129))          # this tile's footprint at level 3
            up = lambda a: zoom(a[sl], 2, order=1)[:256, :256]
            cl, _ = tile_classes(b, c, up(off_hv), up(off_hh), cs.sharpen(up(rel)))
            visit(tx, ty, cl)

    # pass 1: class mosaics on each class's peak date -> hotspot windows
    hot = []
    for i in sorted(set(peak.values())):
        mos = {c: np.zeros((n, n), np.float32) for c in CLASSES if peak[c] == i}
        def put(tx, ty, cl, mos=mos):
            for c, m in mos.items():
                m[ty * 256:(ty + 1) * 256, tx * 256:(tx + 1) * 256] = cl[c]
        date_pass(i, put)
        for c, m in mos.items():
            area = uniform_filter(m, WIN, mode='constant') * WIN * WIN * px_km2          # km2 inside every WIN x WIN window
            for k in range(TOP):
                j = int(np.argmax(area)); py, px = divmod(j, n)
                if area[py, px] < 0.3:
                    break
                hot.append({'id': f'{c}-{k + 1}', 'cls': c, 'px': px, 'py': py, 'peakDate': dates[i]['date'], 'peakKm2': round(float(area[py, px]), 2)})
                area[max(0, py - SEP):py + SEP, max(0, px - SEP):px + SEP] = 0
    print(len(hot), 'hotspots')

    # pass 2: every hotspot window on every scan
    for h in hot:
        h['series'] = []
    for i, d in enumerate(dates):
        acc = {h['id']: 0.0 for h in hot}
        if i > 0:
            def add(tx, ty, cl):
                for h in hot:
                    x0, y0 = h['px'] - WIN // 2, h['py'] - WIN // 2
                    ox0, ox1 = max(x0, tx * 256), min(x0 + WIN, (tx + 1) * 256)
                    oy0, oy1 = max(y0, ty * 256), min(y0 + WIN, (ty + 1) * 256)
                    if ox0 < ox1 and oy0 < oy1:
                        acc[h['id']] += float(cl[h['cls']][oy0 - ty * 256:oy1 - ty * 256, ox0 - tx * 256:ox1 - tx * 256].sum()) * px_km2
            date_pass(i, add)
        for h in hot:
            h['series'].append({'date': d['date'], 'km2': round(acc[h['id']], 2)})
    for h in hot:
        h['x'] = round(-hx + (h.pop('px') + 0.5) * px_m, 1)
        h['z'] = round(-hz + (h.pop('py') + 0.5) * px_m, 1)

    if landmarks is not None:                                                       # named places from regions.json -> viewer x / z
        from pyproj import Transformer
        tr = Transformer.from_crs(4326, meta['epsg'], always_xy=True)
        marks = []
        for lm in landmarks:
            e, nn = tr.transform(lm['lon'], lm['lat'])
            marks.append({'name': lm['name'], 'x': round(e - meta['x0'] - hx, 1), 'z': round(meta['y0'] - nn - hz, 1)})
        print('landmarks', marks)
    else:
        # landmark: the town of Carauari = the densest patch of cleared / built-up ground (HV between water and forest) within 40 km of the viewer's start point
        bare = np.zeros((n, n), np.float32)
        for tx, ty in keys2:
            t = cs.tile(base_dir, 2, f'{tx}_{ty}')
            if t is not None:
                hvs = t[..., 2] / 255 * 25 - 30
                bare[ty * 256:(ty + 1) * 256, tx * 256:(tx + 1) * 256] = (hvs > -17) & (hvs < -13.6) & (t[..., 3] > 200)
        yy, xx = np.mgrid[0:n, 0:n]
        wx, wz = -hx + (xx + .5) * px_m, -hz + (yy + .5) * px_m
        dens = uniform_filter(bare * (np.hypot(wx + 13000, wz + 25000) < 40000), 37, mode='constant')       # ~3 km windows
        py, px = divmod(int(np.argmax(dens)), n)
        town = np.array([wx[py, px], wz[py, px]])
        print('town (densest cleared ground, fraction %.2f of a 3 km window) at' % dens[py, px], town.round(0))
        marks = [{'name': 'Carauari', 'x': round(float(town[0]), 1), 'z': round(float(town[1]), 1), 'clearedFraction': round(float(dens[py, px]), 2)}]

    json.dump({'baseline': dates[0]['date'], 'windowKm': round(WIN * px_m / 1000, 2), 'landmarks': marks, 'hotspots': hot},
              open(os.path.join(ROOT, 'events.json'), 'w'), separators=(',', ':'))
    for h in hot:
        print(h['id'], 'x', h['x'], 'z', h['z'], 'peak', h['peakDate'], h['peakKm2'], 'km2', [s['km2'] for s in h['series']])
    print('wrote events.json')


if __name__ == '__main__':
    sys.exit(main())
