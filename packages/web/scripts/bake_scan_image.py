#!/usr/bin/env python3
"""Bake the single radar picture the site shows for one scan: data/sanjiang/radar_scans/<date>.webp.

  python bake_scan_image.py <data_dir> <date> [<out_dir>]

<data_dir> is the baked Sanjiang folder (meta.json, dates.json and the L0..L5 radar tiles, per scan or in the root for the first one).
The picture is the level-2 tiles (80 m a pixel) in the viewer's Radar colours (R from HH, G from HV, B from the HH-HV difference),
1280 px square: the 1250 px scene plus a transparent border where there is no data. Same recipe as the pictures already on the site.
"""
import json, os, sys
import numpy as np
from PIL import Image

TILE = 256


def level_mosaic(base, level, size):
    """Level-`level` radar tiles (256 px with a 1 px gutter) stitched into a size x size RGBA array; (0, 0) is the scene's north-west corner."""
    out = np.zeros((size, size, 4), np.uint8)
    for ty in range((size + TILE - 1) // TILE):
        for tx in range((size + TILE - 1) // TILE):
            p = os.path.join(base, f'L{level}', f'{tx}_{ty}.webp')
            if not os.path.exists(p):
                continue
            t = np.asarray(Image.open(p).convert('RGBA'))[1:-1, 1:-1]
            h, w = min(TILE, size - ty * TILE), min(TILE, size - tx * TILE)
            out[ty * TILE:ty * TILE + h, tx * TILE:tx * TILE + w] = t[:h, :w]
    return out


def radar_rgb(m):
    hh, hv = m[..., 0] / 255 * 25 - 25, m[..., 1] / 255 * 25 - 30
    rgb = np.stack([np.clip((hh + 20) / 20, 0, 1) ** 1.6 * 0.9, np.clip((hv + 22) / 14, 0, 1), np.clip((hh - hv) / 20, 0, 1)], -1)
    return rgb * (m[..., 3:4] > 127)


def main(data, date, out=None):
    dates = json.load(open(os.path.join(data, 'dates.json')))['dates']
    base = os.path.join(data, next(d['path'] for d in dates if d['date'] == date))
    meta = json.load(open(os.path.join(data, 'meta.json')))
    size = (meta['width'] + 3) // 4
    m = np.zeros((1280, 1280, 4), np.uint8)
    m[:size, :size] = level_mosaic(base, 2, size)
    rgb = np.clip(radar_rgb(m), 0, 1)
    alpha = np.zeros((1280, 1280), np.float32)
    alpha[:size, :size] = 1                                          # the border has no data: transparent, so the map shows through
    img = np.dstack([rgb, alpha])
    dst = os.path.join(out or os.path.join(data, 'radar_scans'), date + '.webp')
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').save(dst, 'WEBP', quality=88, method=6, alpha_quality=100)
    print(dst, os.path.getsize(dst) // 1024, 'KB')


if __name__ == '__main__':
    main(*sys.argv[1:4])
