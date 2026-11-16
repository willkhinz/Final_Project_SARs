"""Add real terrain heights to the tile pyramid made by bake_tiles.py. Two sources:

  --source copernicus (default)  the Copernicus DEM (the DEM family NISAR terrain-corrected this granule with: "Copernicus DEM 30-m (2023_1)"
                                 per the file's demSource metadata)
  --source nasadem               NASADEM (NASA JPL, SRTM reprocessed, 1 arc-second), read from the 1-degree COGs that
                                 `bake_nasadem.py fetch` downloads. The Sanjiang site uses this one (see the README).

  python scripts/bake_dem.py path/to/dem_tiles_dir sar-world/data/real [--fetch] [--canopy 24] [--source nasadem]

--fetch downloads the Copernicus GLO-90 tiles that cover the grid into dem_tiles_dir first (public bucket, no login).
Tiles above 50 degrees latitude are narrower in longitude (e.g. 1200 x 800 px at 50-60 N); the mosaic keeps separate lat / lon scales.

dem_tiles_dir holds Copernicus GLO-90 (or GLO-30) COG GeoTIFFs named Copernicus_DSM_COG_*_S06_00_W067_00_DEM.tif,
free to download from the public bucket s3://copernicus-dem-90m (no login). Copernicus DEM is a surface model (canopy
top in forests), so a canopy offset weighted by the radar forest probability is subtracted to approximate the ground;
the viewer then stands its 3D trees on that ground.

Output: H{level}/{x}_{y}.webp, lossless; R = high byte, G = low byte of round((height_m - zref + 100) * 50).
meta.json gains: zref (m), hscale (50), hoff (100), canopyOffset.
Attribution: Contains modified Copernicus DEM data (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the EU and ESA.
"""
import argparse, sys, os, re, json, zlib, glob, math, urllib.request, urllib.error
import numpy as np
import tifffile
from PIL import Image
from pyproj import Transformer
from scipy.ndimage import map_coordinates, uniform_filter

CANOPY = 24.0      # metres subtracted where the radar says forest (Copernicus DEM is a surface model: it reads the canopy top)
NASADEM_CANOPY = 10.0   # NASADEM (SRTM C-band) sits partway down the canopy rather than on top, so about half the offset: an estimate, not a measurement
HSCALE, HOFF = 50.0, 100.0
HMIN = 2          # the DEM is ~90 m, i.e. coarser than level 1 (40 m); finer levels would only repeat it, so the viewer reads level 2 and filters
T, GUT = 256, 1
TS = T + 2 * GUT


def read_cop_tile(path):
    """Decode a Copernicus COG tile (float32, deflate + floating-point predictor) without GDAL/imagecodecs."""
    with tifffile.TiffFile(path) as tf:
        p = tf.pages[0]
        assert p.compression == 8 and p.predictor in (1, 3), (p.compression, p.predictor)
        H, W = p.shape; th, tw = p.tilelength, p.tilewidth
        tags = {t.name: t.value for t in p.tags.values()}
        sx, sy = tags["ModelPixelScaleTag"][:2]; lon0, lat0 = tags["ModelTiepointTag"][3:5]
        out = np.full((math.ceil(H / th) * th, math.ceil(W / tw) * tw), np.nan, np.float32)
        fh = tf.filehandle
        nx = math.ceil(W / tw)
        for i, (off, cnt) in enumerate(zip(p.dataoffsets, p.databytecounts)):
            fh.seek(off); raw = zlib.decompress(fh.read(cnt))
            a = np.frombuffer(raw, np.uint8).reshape(th, tw * 4)
            if p.predictor == 3:
                a = np.cumsum(a, axis=1, dtype=np.uint8)
                a = a.reshape(th, 4, tw).transpose(0, 2, 1)
                a = np.ascontiguousarray(a).view(">f4").reshape(th, tw).astype(np.float32)
            else:
                a = a.view("<f4").reshape(th, tw)
            ty, tx = divmod(i, nx)
            out[ty * th:(ty + 1) * th, tx * tw:(tx + 1) * tw] = a
        return out[:H, :W], lon0, lat0, sx, sy


def fetch_cop(meta, dem_dir):
    """Download the GLO-90 tiles covering the grid (skips existing files and open-ocean tiles that do not exist)."""
    from pyproj import Transformer
    os.makedirs(dem_dir, exist_ok=True)
    tr = Transformer.from_crs(meta["epsg"], 4326, always_xy=True)
    xs = np.linspace(meta["x0"], meta["x0"] + meta["width"] * meta["spacing"], 9)
    ys = np.linspace(meta["y0"] - meta["height"] * meta["spacing"], meta["y0"], 9)
    lon, lat = tr.transform(*np.meshgrid(xs, ys))
    for la in range(math.floor(np.min(lat)), math.floor(np.max(lat)) + 1):
        for lo in range(math.floor(np.min(lon)), math.floor(np.max(lon)) + 1):
            name = f"Copernicus_DSM_COG_30_{'N' if la >= 0 else 'S'}{abs(la):02d}_00_{'E' if lo >= 0 else 'W'}{abs(lo):03d}_00_DEM"
            dst = os.path.join(dem_dir, name + ".tif")
            if os.path.exists(dst):
                continue
            url = f"https://copernicus-dem-90m.s3.amazonaws.com/{name}/{name}.tif"
            try:
                urllib.request.urlretrieve(url, dst + ".part"); os.replace(dst + ".part", dst); print("fetched", name, flush=True)
            except urllib.error.HTTPError as e:
                print("no DEM tile", name, e.code, "(sea?)", flush=True)


def build_mosaic(dem_dir):
    tiles = {}
    for f in glob.glob(os.path.join(dem_dir, "*.tif")):
        m = re.search(r"_([NS])(\d+)_00_([EW])(\d+)_00", f)
        lat = int(m.group(2)) * (1 if m.group(1) == "N" else -1); lon = int(m.group(4)) * (1 if m.group(3) == "E" else -1)
        tiles[(lat, lon)] = f
    lats = sorted({k[0] for k in tiles}); lons = sorted({k[1] for k in tiles})
    first = read_cop_tile(next(iter(tiles.values())))
    nr, nc = first[0].shape                                # rows per degree latitude, columns per degree longitude
    top = max(lats) + 1; left = min(lons)             # a tile named S05 covers lat -5..-4 -> its top edge is lat+1
    mos = np.full(((max(lats) - min(lats) + 1) * nr, (max(lons) - min(lons) + 1) * nc), np.nan, np.float32)
    for (lat, lon), f in tiles.items():
        arr = read_cop_tile(f)[0]
        assert arr.shape == (nr, nc), f"{f}: tile shape {arr.shape} differs from {(nr, nc)} (grid spans a GLO latitude band edge)"
        r = (top - (lat + 1)) * nr; c = (lon - left) * nc
        mos[r:r + nr, c:c + nc] = arr
    mos = np.where(np.isfinite(mos), mos, 0).astype(np.float32)     # missing tiles are open sea
    print("mosaic", mos.shape, "lat top", top, "lon left", left, "px/deg lat x lon", nr, nc, "elev range", mos.min(), mos.max(), flush=True)
    return mos, top, left, nr, nc


def nasadem_mosaic(dem_dir):
    """NASADEM block as the (mosaic, top, left, rows/deg, cols/deg) tuple the sampler below expects. NASADEM pixels are centred on whole
    degrees, and the sampler treats (top, left) as the outer edge of the first pixel, hence the half-pixel shift."""
    import bake_nasadem as bn
    return bn.build_mosaic(dem_dir), bn.LAT1 + 0.5 / bn.PPD, bn.LON0 - 0.5 / bn.PPD, bn.PPD, bn.PPD


def main(dem_dir, outdir, canopy=None, fetch=False, source="copernicus"):
    meta = json.load(open(os.path.join(outdir, "meta.json")))
    if canopy is None:
        canopy = NASADEM_CANOPY if source == "nasadem" else CANOPY
    if fetch and source == "copernicus":
        fetch_cop(meta, dem_dir)
    mos, top, left, ppd_lat, ppd_lon = nasadem_mosaic(dem_dir) if source == "nasadem" else build_mosaic(dem_dir)
    if meta.get("single"):
        canopy = 0.0                                       # HH only: no HV forest mask (and the single-pol scene so far is ice)
    tr = Transformer.from_crs(meta["epsg"], 4326, always_xy=True)
    x0, y0, sp = meta["x0"], meta["y0"], meta["spacing"]

    def dsm_for_tile(l, tx, ty):
        ps = sp * (1 << l)
        # sample UTM -> lon/lat on a coarse lattice, then bilinearly interpolate to every pixel centre (smooth, so exact enough)
        K = 17
        jj = np.linspace(-GUT, T + GUT - 1, K); ii = jj
        cols = tx * T + jj; rows = ty * T + ii
        E = x0 + (cols + 0.5) * ps; N = y0 - (rows + 0.5) * ps
        EE, NN = np.meshgrid(E, N)
        lon, lat = tr.transform(EE, NN)
        lat = np.asarray(lat); lon = np.asarray(lon)
        gi = (np.arange(TS) / (TS - 1)) * (K - 1)
        gy, gx = np.meshgrid(gi, gi, indexing="ij")
        lat_f = map_coordinates(lat, [gy, gx], order=1); lon_f = map_coordinates(lon, [gy, gx], order=1)
        rr = (top - lat_f) * ppd_lat - 0.5; cc = (lon_f - left) * ppd_lon - 0.5
        return map_coordinates(mos, [rr, cc], order=1, mode="nearest").astype(np.float32)

    # reference elevation = median DSM over the top-level tile
    top_l = meta["levels"] - 1
    d = dsm_for_tile(top_l, 0, 0); meta["zref"] = float(np.nanmedian(d)) - CANOPY * 0.9      # a fixed datum (the site's 3D stage is built around it), not tied to the canopy offset used below
    print("zref", meta["zref"], flush=True)
    sm = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
    total = 0; lo_, hi_ = 1e9, -1e9
    hexists = {}
    for l in range(HMIN, meta["levels"]):
        lst = [f"{tx},{ty}" for ty in range(-(-meta["height"] // (T << l))) for tx in range(-(-meta["width"] // (T << l)))]   # the whole square, not just the radar swath
        hexists[str(l)] = lst
        os.makedirs(os.path.join(outdir, f"H{l}"), exist_ok=True)
        for k in lst:
            tx, ty = map(int, k.split(","))
            dsm = dsm_for_tile(l, tx, ty)
            lp = os.path.join(outdir, f"L{l}", f"{tx}_{ty}.webp")
            if os.path.exists(lp):
                cls = np.array(Image.open(lp).convert("RGBA"))
                hvs = cls[..., 2].astype(np.float32) / 255 * 25 - 30
                pf = np.where(cls[..., 3] > 127, sm(-17.2, -14.2, hvs), 1.0)
            else:
                pf = 1.0                                   # outside the radar swath: assume forest canopy
            ground = uniform_filter(dsm - canopy * pf, size=3, mode="nearest") - meta["zref"]
            lo_ = min(lo_, float(ground.min())); hi_ = max(hi_, float(ground.max()))
            v = np.clip(np.rint((ground + HOFF) * HSCALE), 0, 65535).astype(np.uint16)
            rgb = np.zeros((TS, TS, 3), np.uint8); rgb[..., 0] = v >> 8; rgb[..., 1] = v & 255
            Image.fromarray(rgb, "RGB").save(os.path.join(outdir, f"H{l}", f"{tx}_{ty}.webp"), "WEBP", lossless=True, quality=60, method=3)
            total += 1
        print(f"H{l} done ({len(lst)} tiles)", flush=True)
    meta.update({"hexists": hexists, "hmin": HMIN, "hscale": HSCALE, "hoff": HOFF, "canopyOffset": canopy, "hrange": [lo_, hi_], "demAttribution": ("NASADEM Merged DEM Global 1 arc second V001, courtesy of NASA JPL (NASA EOSDIS Land Processes DAAC, doi:10.5067/MEASURES/NASADEM/NASADEM_HGT.001)." if source == "nasadem" else "Contains modified Copernicus DEM data (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the EU and ESA; all rights reserved."), "demSource": source})
    json.dump(meta, open(os.path.join(outdir, "meta.json"), "w"))
    print("done", total, "tiles; ground height range (m, relative to zref):", lo_, hi_, flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("dem_dir"); ap.add_argument("outdir"); ap.add_argument("--fetch", action="store_true"); ap.add_argument("--canopy", type=float, default=None)
    ap.add_argument("--source", choices=["copernicus", "nasadem"], default="copernicus")
    a = ap.parse_args()
    main(a.dem_dir, a.outdir, a.canopy, a.fetch, a.source)
