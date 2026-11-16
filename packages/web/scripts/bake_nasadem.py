#!/usr/bin/env python3
"""NASA elevation for the Sanjiang site: NASADEM (NASA JPL, MEaSUREs; SRTM reprocessed, 1 arc-second, about 30 m).

Replaces the Copernicus DEM and the Mapzen/AWS "Terrarium" tiles as the site's heightmap source.

  python scripts/bake_nasadem.py fetch  [dem_dir]            download the 1-degree NASADEM COGs that cover the region
  python scripts/bake_nasadem.py tiles  [dem_dir]            bake terrain-RGB tiles for the Explore / landing map

fetch: NASADEM HGT v001 is served as cloud-optimised GeoTIFFs by Microsoft's Planetary Computer, anonymously (a short-lived read
token comes from its public token endpoint; no account, no key). DEM_TILES below is the 4 x 2 degree block around the 100 km scene
(lon 131-135 E, lat 47-49 N), so the camera can look well past the scene edge without the ground dropping to zero.

tiles: writes packages/web/src/data/sanjiang/dem/{z}/{x}/{y}.webp for z = ZMIN..ZMAX over that block, in the Terrarium encoding MapLibre
reads (height_m = R * 256 + G + B / 256 - 32768), lossless WebP, heights rounded to 0.25 m so the blue channel stays smooth.
Each zoom is sampled from the mosaic after block-averaging it to about the tile's own pixel size (30 m at z12, 3 km at z5), so low zooms
are not aliased. NASADEM voids (-32768) are filled from their neighbours; there are none in this block.

The landing page's relief picture (img/stage_relief.webp) is rebuilt from the same mosaic with NASA_Space_Apps_2026/scripts/bake_dem.py --source nasadem and bake_site_images.py sanjiang relief, which import build_mosaic() from this file.

Credit: NASADEM data courtesy of NASA JPL (NASA JPL, 2020, NASADEM Merged DEM Global 1 arc second V001, NASA EOSDIS Land Processes
DAAC, doi:10.5067/MEASURES/NASADEM/NASADEM_HGT.001). NASADEM is public domain.
"""
import json
import math
import os
import sys
import urllib.request

import numpy as np
import tifffile
from PIL import Image
from scipy.ndimage import map_coordinates, distance_transform_edt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'src', 'data', 'sanjiang', 'dem')
LON0, LON1, LAT0, LAT1 = 131, 135, 47, 49           # whole degrees: the block of NASADEM tiles around the scene
PPD = 3600                                           # NASADEM: 1 arc-second
ZMIN, ZMAX = 5, 11                                   # source zooms (the map overzooms past ZMAX; see v3.js)
STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search'
TOKEN = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/nasadem'
LAT_M = 111320.0 / PPD                               # metres per NASADEM row (about 30.9 m)


def tile_name(lat, lon):
    return f'n{lat:02d}e{lon:03d}'


def fetch(dem_dir):
    os.makedirs(dem_dir, exist_ok=True)
    body = json.dumps({'collections': ['nasadem'], 'bbox': [LON0 + .01, LAT0 + .01, LON1 - .01, LAT1 - .01], 'limit': 50}).encode()
    req = urllib.request.Request(STAC, body, {'Content-Type': 'application/json'})
    items = json.load(urllib.request.urlopen(req, timeout=60))['features']
    token = json.load(urllib.request.urlopen(TOKEN, timeout=60))['token']
    for f in items:
        name = f['id'].split('_')[-1]
        dst = os.path.join(dem_dir, name + '.tif')
        if os.path.exists(dst):
            continue
        urllib.request.urlretrieve(f"{f['assets']['elevation']['href']}?{token}", dst + '.part'); os.replace(dst + '.part', dst)
        print('fetched', name, flush=True)


def build_mosaic(dem_dir):
    """float32 (rows, cols) mosaic of the NASADEM block; pixel (r, c) is centred on lat LAT1 - r/3600, lon LON0 + c/3600
    (NASADEM pixels sit on whole degrees and each tile repeats its neighbour's edge row and column)."""
    rows, cols = (LAT1 - LAT0) * PPD + 1, (LON1 - LON0) * PPD + 1
    mos = np.full((rows, cols), np.nan, np.float32)
    for lat in range(LAT0, LAT1):
        for lon in range(LON0, LON1):
            path = os.path.join(dem_dir, tile_name(lat, lon) + '.tif')
            if not os.path.exists(path):
                raise SystemExit(f'missing {path}: run "bake_nasadem.py fetch" first')
            a = tifffile.imread(path).astype(np.float32)
            assert a.shape == (PPD + 1, PPD + 1), a.shape
            a[a <= -32000] = np.nan                        # voids
            r0, c0 = (LAT1 - (lat + 1)) * PPD, (lon - LON0) * PPD
            blk = mos[r0:r0 + PPD + 1, c0:c0 + PPD + 1]
            mos[r0:r0 + PPD + 1, c0:c0 + PPD + 1] = np.where(np.isfinite(a), a, blk)
    bad = ~np.isfinite(mos)
    if bad.any():                                          # fill any voids from the nearest valid pixel
        idx = distance_transform_edt(bad, return_distances=False, return_indices=True)
        mos = mos[tuple(idx)]
    print('mosaic', mos.shape, 'elevation', float(mos.min()), 'to', float(mos.max()), 'm', flush=True)
    return mos


def sample(mos, lon, lat):
    """Bilinear sample of the mosaic at lon / lat arrays (edge values extend past the block)."""
    return map_coordinates(mos, [(LAT1 - lat) * PPD, (lon - LON0) * PPD], order=1, mode='nearest').astype(np.float32)


def reduce(mos, f):
    """Block-average by f (an odd-size remainder is dropped), keeping the same lon/lat origin by returning a scale."""
    if f <= 1:
        return mos
    r, c = (mos.shape[0] // f) * f, (mos.shape[1] // f) * f
    return mos[:r, :c].reshape(r // f, f, c // f, f).mean(axis=(1, 3))


def merc_lonlat(z, x, y, n=256):
    """Longitude / latitude of the pixel centres of one web-mercator tile."""
    px = x * n + np.arange(n) + 0.5; py = y * n + np.arange(n) + 0.5
    X = px / (n * 2 ** z); Y = py / (n * 2 ** z)
    lon = X * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * Y))))
    return np.meshgrid(lon, lat)


def encode_terrarium(h):
    v = np.rint((h + 32768.0) * 4.0) / 4.0                 # 0.25 m steps
    r = np.floor(v / 256); g = np.floor(v) % 256; b = np.floor((v - np.floor(v)) * 256)
    return np.stack([r, g, b], -1).astype(np.uint8)


def tile_range(z, west, south, east, north):
    n = 2 ** z
    x0, x1 = int(math.floor((west + 180) / 360 * n)), int(math.floor((east + 180) / 360 * n - 1e-9))
    ty = lambda la: int(math.floor((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n))
    return x0, x1, ty(north), ty(south - 1e-9)


def bake_tiles(dem_dir):
    mos = build_mosaic(dem_dir)
    total = bytes_ = 0
    for z in range(ZMIN, ZMAX + 1):
        mid = (LAT0 + LAT1) / 2
        px_m = 156543.03392 * math.cos(math.radians(mid)) / 2 ** z      # ground size of one tile pixel, metres
        f = max(1, int(round(px_m / LAT_M)))
        red = reduce(mos, f)
        x0, x1, y0, y1 = tile_range(z, LON0, LAT0, LON1, LAT1)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                lon, lat = merc_lonlat(z, x, y)
                # the reduced mosaic's pixel (r, c) is the mean of f x f source pixels, centred (f - 1) / 2 source pixels further on
                rr = ((LAT1 - lat) * PPD - (f - 1) / 2) / f; cc = ((lon - LON0) * PPD - (f - 1) / 2) / f
                h = map_coordinates(red, [rr, cc], order=1, mode='nearest')
                d = os.path.join(OUT, str(z), str(x)); os.makedirs(d, exist_ok=True)
                p = os.path.join(d, f'{y}.webp')
                Image.fromarray(encode_terrarium(h), 'RGB').save(p, 'WEBP', lossless=True, quality=100, method=6)
                total += 1; bytes_ += os.path.getsize(p)
        print(f'z{z}: tiles x {x0}-{x1}, y {y0}-{y1}  (block-averaged {f} x {f})', flush=True)
    print(f'{total} tiles, {bytes_ / 1e6:.1f} MB')
    json.dump({'source': 'NASADEM HGT v001 (NASA JPL), 1 arc-second', 'encoding': 'terrarium', 'tileSize': 256, 'minzoom': ZMIN, 'maxzoom': ZMAX,
               'bounds': [LON0, LAT0, LON1, LAT1], 'height_step_m': 0.25,
               'credit': 'NASADEM data courtesy of NASA JPL. NASA JPL (2020), NASADEM Merged DEM Global 1 arc second V001, NASA EOSDIS Land Processes DAAC, doi:10.5067/MEASURES/NASADEM/NASADEM_HGT.001.'},
              open(os.path.join(OUT, 'dem.json'), 'w'), indent=1)


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    dem_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', '..', '..', 'nasadem_src')      # git-ignored scratch folder; or pass any folder
    if cmd == 'fetch':
        fetch(dem_dir)
    elif cmd == 'tiles':
        bake_tiles(dem_dir)
    else:
        sys.exit(__doc__)
