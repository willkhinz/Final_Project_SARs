#!/usr/bin/env python3
"""Bake the three Polarization-page pictures for sar-world/site-v3 the standard way radar backscatter is displayed.

  img/pol_hh_red.webp    HH backscatter, linear in dB from HH_DB[0] to HH_DB[1], on a black -> red -> white ramp
  img/pol_hv_green.webp  HV backscatter, linear in dB from HV_DB[0] to HV_DB[1], on a black -> green -> white ramp
  img/pol_both.webp      the dual-pol colour composite: red = HH, green = HV, blue = the HH/HV ratio (HH - HV in dB,
                         linear from RATIO_DB[0] to RATIO_DB[1])

Each channel is shown in its composite colour, and every mapping is linear in dB over a stated range (the page shows each
range), so the brightness of a pixel is what the radar measured. In the composite, vegetation (strong in HV) comes out
green to yellow; bare ground and flooded paddies (strong in HH, weak in HV, so a high ratio) come out magenta; smooth open
water, dark in both, comes out black.

Source: the scan's level-2 tiles (1250 px across the 100 km scene, 80 m a pixel), which store HH and HV backscatter in dB
(red channel: HH = r / 255 * 25 - 25; green channel: HV = g / 255 * 25 - 30; alpha: valid data). Pixels without data
are left black. Usage: python3 scripts/bake_pol_images.py [date]   (needs the dated scan folders, which git ignores)
"""
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', 'sar-world', 'data', 'sanjiang')
OUT = os.path.join(HERE, '..', 'sar-world', 'site-v3', 'img')
DATE = sys.argv[1] if len(sys.argv) > 1 else '2026-08-10'
LEVEL = 2
# Fixed windows covering the scene's 2nd-98th percentiles (Aug 10: HH -18 to -3 dB, HV -21 to -10 dB). Each starts just below
# open water in its channel (measured on Aug 10: HH about -17 dB, HV about -20 dB, which is also the lowest HV anywhere in the
# scene, the product's floor), so water is near black in both and the composite doesn't tint it.
HH_DB, HV_DB = (-18.0, 0.0), (-21.0, -8.0)
RATIO_DB = (0.0, 15.0)                           # HH - HV: about 3 dB over water and forest, 8 dB median, up to ~14 dB on bare fields


def level_image(date, level):
    """RGBA float32 of one scan level, stitched from its tiles (256 px of data each, inside a 1 px gutter)."""
    d = next(x for x in json.load(open(os.path.join(ROOT, 'dates.json')))['dates'] if x['date'] == date)
    base = os.path.join(ROOT, d['path'], f'L{level}')
    meta = json.load(open(os.path.join(ROOT, 'meta.json')))
    w = h = -(-meta['width'] // 2 ** level)
    out = np.zeros((h, w, 4), np.float32)
    for name in os.listdir(base):
        if not name.endswith('.webp'):
            continue
        tx, ty = map(int, name[:-5].split('_'))
        t = np.asarray(Image.open(os.path.join(base, name)).convert('RGBA'), np.float32)[1:-1, 1:-1]
        x0, y0 = tx * 256, ty * 256                  # 258 px files: 256 px of data inside a 1 px gutter
        th, tw = min(t.shape[0], h - y0), min(t.shape[1], w - x0)
        if th > 0 and tw > 0:
            out[y0:y0 + th, x0:x0 + tw] = t[:th, :tw]
    return out


def main():
    a = level_image(DATE, LEVEL)
    valid = (a[..., 3] > 200)[..., None]
    hh, hv = a[..., 0] / 255 * 25 - 25, a[..., 1] / 255 * 25 - 30
    g_hh = np.clip((hh - HH_DB[0]) / (HH_DB[1] - HH_DB[0]), 0, 1)
    g_hv = np.clip((hv - HV_DB[0]) / (HV_DB[1] - HV_DB[0]), 0, 1)
    v = valid[..., 0]
    g_rt = np.clip((hh - hv - RATIO_DB[0]) / (RATIO_DB[1] - RATIO_DB[0]), 0, 1)
    print(f'{DATE}: HH dB 2/50/98 % = {np.percentile(hh[v], [2, 50, 98]).round(1)}, HV dB = {np.percentile(hv[v], [2, 50, 98]).round(1)}, '
          f'HH-HV dB = {np.percentile((hh - hv)[v], [2, 50, 98]).round(1)}')
    ramp = lambda g: (np.clip(2 * g, 0, 1), np.clip(2 * g - 1, 0, 1))      # black -> full colour at the middle -> white
    (c, w), (c2, w2) = ramp(g_hh), ramp(g_hv)
    for name, rgb in (('pol_hh_red.webp', np.stack([c, w, w], -1)),
                      ('pol_hv_green.webp', np.stack([w2, c2, w2], -1)),
                      ('pol_both.webp', np.stack([g_hh, g_hv, g_rt], -1))):
        img = (np.clip(rgb * valid, 0, 1) * 255 + 0.5).astype(np.uint8)
        p = os.path.join(OUT, name)
        Image.fromarray(img).save(p, quality=88, method=6)
        print(name, img.shape[1], 'x', img.shape[0], os.path.getsize(p) // 1024, 'KB')


if __name__ == '__main__':
    main()
