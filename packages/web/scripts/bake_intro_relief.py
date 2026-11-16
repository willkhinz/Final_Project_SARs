#!/usr/bin/env python3
"""Shaded-relief picture of real mountains for the background of the opening block ("One plain. Ten radar passes.").

  python scripts/bake_intro_relief.py [dem_dir]        (dem_dir: the NASADEM COGs from bake_nasadem.py fetch)

Drawn from NASADEM (NASA JPL): the hills north-west of the Sanjiang Plain, 48.10-48.66 N, 131.0-132.25 E (peaks near 1,010 m, the plain
below 100 m). Three hillshades from different directions are blended, tinted deep green-black in shadow, cool teal in the mid tones and
cream on the lit high ground, with faint 40 m contours and a vignette that settles into the page ground (#1e1e1e). Resampled to square
metric pixels (38.5 m) at 2400 px wide. Writes src/img/intro_relief.webp.
"""
import math, os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import zoom, gaussian_filter
import bake_nasadem as bn

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'src', 'img', 'intro_relief.webp')
LAT_N, LAT_S, LON_W, LON_E = 48.66, 48.10, 131.0, 132.25
W = 2400


def main(dem_dir):
    mos = bn.build_mosaic(dem_dir)
    r0, r1 = int((bn.LAT1 - LAT_N) * bn.PPD), int((bn.LAT1 - LAT_S) * bn.PPD); c0, c1 = int((LON_W - bn.LON0) * bn.PPD), int((LON_E - bn.LON0) * bn.PPD)
    w = mos[r0:r1, c0:c1].astype(np.float64)
    sx = 111320 * math.cos(math.radians((LAT_N + LAT_S) / 2)) / bn.PPD; sy = 111320 / bn.PPD      # metres per pixel east and south
    fx = W / w.shape[1]; fy = fx * sy / sx
    h = zoom(w, (fy, fx), order=3); H = h.shape[0]; ps = sx / fx
    h = gaussian_filter(h, 1.2)

    def shade(az, alt, ex):
        gy, gx = np.gradient(h * ex, ps); a, l = math.radians(az), math.radians(alt)
        slope = np.arctan(np.hypot(gx, gy)); asp = np.arctan2(-gx, gy)
        return np.clip(np.sin(l) * np.cos(slope) + np.cos(l) * np.sin(slope) * np.cos(a - asp), 0, 1)
    hs = 0.55 * shade(315, 35, 2.4) + 0.25 * shade(250, 45, 2.4) + 0.20 * shade(20, 50, 2.4)
    hs = (hs - hs.min()) / (hs.max() - hs.min()); hs = np.clip((hs - 0.18) / 0.7, 0, 1) ** 1.15
    el = ((h - h.min()) / (h.max() - h.min())) ** 0.8
    shadow, mid, light = np.array([14, 18, 18.]), np.array([42, 64, 62.]), np.array([214, 200, 168.])
    t = np.clip(hs * 0.75 + el * 0.45, 0, 1)[..., None]
    col = np.where(t < 0.5, shadow + (mid - shadow) * (t / 0.5), mid + (light - mid) * (np.clip(t - 0.5, 0, None) / 0.5) ** 1.3)
    lines = (np.abs(((h + 20) % 40) - 20) < 0.55 * np.hypot(*np.gradient(h, ps)).clip(0.4, 1.6) * 2.0) * 1.0
    lines = gaussian_filter(lines.astype(float), 0.6)[..., None]
    col = col * (1 - 0.16 * lines) + np.array([236, 224, 196.]) * (0.16 * lines)
    yy, xx = np.mgrid[0:H, 0:W]; v = np.clip(1 - ((xx / W - 0.5) ** 2 * 1.1 + (yy / H - 0.5) ** 2 * 1.5) * 1.6, 0, 1)[..., None] ** 0.9
    col = col * v + np.array([30, 30, 30.]) * (1 - v)
    Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(OUT, 'WEBP', quality=78, method=6)
    print(f'{OUT}: {W} x {H}, {os.path.getsize(OUT) // 1024} KB; elevation {h.min():.0f} to {h.max():.0f} m')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', '..', '..', 'nasadem_src'))
