"""Bake a NISAR GCOV granule into a web tile pyramid for the SAR World viewer.

  python scripts/bake_tiles.py path/to/NISAR_L2_..._GCOV_....h5 sar-world/data/real            # whole granule
  python scripts/bake_tiles.py granule.h5 outdir --grid sar-world/data/<region>/grid.json        # fixed crop window

Output (never commit the dated scan folders; see .gitignore):
  meta.json            geometry, levels, date, which tiles exist, geo centre
  L{level}/{x}_{y}.webp  258x258 RGBA tiles (256 px + 1 px gutter on every side for seamless filtering)
      R = HH   dB, (dB + 25) / 25    -> 0..1 means -25..0 dB
      G = HV   dB, (dB + 30) / 25    -> 0..1 means -30..-5 dB
      B = HV   dB smoothed (5x5 at L0, 3x3 above), same encoding as G (used for land-cover classes)
      A = 255 where the radar has data, 0 outside the swath
  Single-pol granules (HH only, e.g. the Greenland SHNA mode): G and B carry HH in the HV encoding and meta.single = true.
Level 0 is the native posting; every level above halves the resolution (power average, valid-weighted).

--grid takes {epsg, spacing, x0, y0, width, height} (x0 / y0 = top-left corner of the top-left pixel, projected metres). Every
date of a region is baked onto the same grid, so tiles line up exactly across scans even if a granule's own extent shifts.
The h5 argument may also be an open file object (scripts/build_region.py streams granules over HTTPS byte ranges).
"""
import argparse, os, re, json, math
import numpy as np
import h5py
from PIL import Image
from scipy.ndimage import uniform_filter

T = 256          # tile size in samples
GUT = 1          # gutter in samples
GRID_PATH = "/science/LSAR/GCOV/grids/frequencyA"


def blur_valid(p, valid, k):
    """Box blur of p over valid pixels only (k odd). Returns float32, 0 where no valid neighbours."""
    v = valid.astype(np.float32)
    s = uniform_filter(p * v, k, mode="constant"); n = uniform_filter(v, k, mode="constant")
    return np.where(n > 1e-6, s / np.maximum(n, 1e-6), 0).astype(np.float32)


def enc(power, lo, hi):
    db = 10 * np.log10(np.maximum(power, 1e-12))
    return np.clip((db - lo) / (hi - lo) * 255 + 0.5, 0, 255).astype(np.uint8)


def write_tiles(outdir, level, hh, hv, val, hvs, exists):
    """hh/hv/hvs: float32 power arrays; val: float32 0..1. Writes all tiles of this level."""
    H, W = hh.shape
    R = enc(hh, -25, 0); G = enc(hv, -30, -5); B = enc(hvs, -30, -5); A = np.where(val >= 0.5, 255, 0).astype(np.uint8)
    img = np.stack([R, G, B, A], axis=-1)
    del R, G, B, A
    img = np.pad(img, ((GUT, GUT + T), (GUT, GUT + T), (0, 0)), mode="constant")     # extra T so edge tiles can be sliced fully
    nx, ny = math.ceil(W / T), math.ceil(H / T)
    d = os.path.join(outdir, f"L{level}"); os.makedirs(d, exist_ok=True)
    count = 0
    for ty in range(ny):
        for tx in range(nx):
            t = img[ty * T: ty * T + T + 2 * GUT, tx * T: tx * T + T + 2 * GUT]
            if not t[GUT:-GUT, GUT:-GUT, 3].any():
                continue
            Image.fromarray(np.ascontiguousarray(t), "RGBA").save(os.path.join(d, f"{tx}_{ty}.webp"), "WEBP", quality=82, method=3)
            exists.setdefault(str(level), []).append(f"{tx},{ty}"); count += 1
    return nx, ny, count


def granule_grid(g):
    """The granule's own grid: {epsg, spacing, x0, y0, width, height}."""
    H, W = g["HHHH"].shape
    xs = g["xCoordinates"]; ys = g["yCoordinates"]
    dx = float(g["xCoordinateSpacing"][()]); dy = float(g["yCoordinateSpacing"][()])
    return {"epsg": int(g["projection"][()]), "spacing": abs(dx), "x0": float(xs[0]) - dx / 2, "y0": float(ys[0]) - dy / 2, "width": W, "height": H,
            "dy_sign": 1 if dy > 0 else -1}


def read_window(g, name, grid):
    """Dataset `name` resampled (by integer offset) onto `grid`; NaN where the granule has no pixel."""
    src = granule_grid(g)
    assert src["epsg"] == grid["epsg"], f"granule is EPSG {src['epsg']}, grid is {grid['epsg']}"
    assert abs(src["spacing"] - grid["spacing"]) < 1e-6, f"granule spacing {src['spacing']} != grid {grid['spacing']}"
    assert src["dy_sign"] < 0, "expected north-up rows (negative y spacing)"
    sp = grid["spacing"]
    coff = round((grid["x0"] - src["x0"]) / sp); roff = round((src["y0"] - grid["y0"]) / sp)
    H, W = grid["height"], grid["width"]
    out = np.full((H, W), np.nan, np.float32)
    r0, r1 = max(roff, 0), min(roff + H, src["height"]); c0, c1 = max(coff, 0), min(coff + W, src["width"])
    if r0 < r1 and c0 < c1:
        out[r0 - roff:r1 - roff, c0 - coff:c1 - coff] = g[name][r0:r1, c0:c1]
    return out


def geo_centre(grid):
    from pyproj import Transformer, Proj
    cx = grid["x0"] + grid["width"] * grid["spacing"] / 2; cy = grid["y0"] - grid["height"] * grid["spacing"] / 2
    lon, lat = Transformer.from_crs(grid["epsg"], 4326, always_xy=True).transform(cx, cy)
    conv = Proj(f"EPSG:{grid['epsg']}").get_factors(lon, lat).meridian_convergence
    return {"lat": round(lat, 6), "lon": round(lon, 6), "gridNorthEastOfTrueNorthDeg": round(conv, 4),
            "note": "centre of the baked grid (local origin); +x = grid east, +z = grid south"}


def bake(h5, outdir, grid=None, source_name=None):
    """h5: path or file object. grid: crop grid dict or None for the whole granule."""
    os.makedirs(outdir, exist_ok=True)
    exists = {}
    with h5py.File(h5, "r", rdcc_nbytes=256 * 2**20) as f:
        g = f[GRID_PATH]
        own = granule_grid(g)
        grid = grid or {k: own[k] for k in ("epsg", "spacing", "x0", "y0", "width", "height")}
        single = "HVHV" not in g
        print("granule", own["width"], "x", own["height"], "spacing", own["spacing"], "epsg", own["epsg"], "| grid", grid["width"], "x", grid["height"],
              "| pols", [p.decode() if isinstance(p, bytes) else str(p) for p in g["listOfPolarizations"][()]], flush=True)
        hh = read_window(g, "HHHH", grid)
        hv = hh.copy() if single else read_window(g, "HVHV", grid)
    valid = np.isfinite(hh) & np.isfinite(hv) & (hh > 0) & (hv > 0)
    hh = np.where(valid, hh, 0).astype(np.float32); hv = np.where(valid, hv, 0).astype(np.float32)
    print("valid fraction %.3f" % valid.mean(), flush=True)
    val = valid.astype(np.float32)
    level = 0
    while True:
        hvs = blur_valid(hv, val > 0, 5 if level == 0 else 3)
        nx, ny, cnt = write_tiles(outdir, level, hh, hv, val, hvs, exists)
        print(f"L{level}: {hh.shape[1]}x{hh.shape[0]} px, {nx}x{ny} tiles, wrote {cnt}", flush=True)
        levels = level + 1
        if hh.shape[0] <= T and hh.shape[1] <= T:
            break
        ph, pw = (-hh.shape[0]) % 2, (-hh.shape[1]) % 2
        def blk(a):
            a = np.pad(a, ((0, ph), (0, pw)))
            return a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2).sum(axis=(1, 3))
        wv = blk(val); sh = blk(hh * val); sv = blk(hv * val)
        hh = np.where(wv > 0, sh / np.maximum(wv, 1e-6), 0).astype(np.float32)
        hv = np.where(wv > 0, sv / np.maximum(wv, 1e-6), 0).astype(np.float32)
        val = (wv / 4).astype(np.float32)
        level += 1
    name = source_name or (os.path.basename(h5) if isinstance(h5, str) else "")
    m = re.search(r"(\d{8})T(\d{6})", name)
    meta = {
        "width": grid["width"], "height": grid["height"], "spacing": grid["spacing"], "tile": T, "gutter": GUT, "levels": levels, "epsg": grid["epsg"],
        "x0": grid["x0"], "y0": grid["y0"],                                   # top-left corner of the top-left pixel (projected metres)
        "date": (m.group(1)[:4] + "-" + m.group(1)[4:6] + "-" + m.group(1)[6:]) if m else None,
        "source": name, "single": single, "pol": ["HH"] if single else ["HH", "HV"],
        "enc": {"R": "HH dB: (dB+25)/25", "G": ("HH" if single else "HV") + " dB: (dB+30)/25", "B": ("HH" if single else "HV") + " dB smoothed: (dB+30)/25", "A": "valid"},
        "exists": exists, "geo": geo_centre(grid),
    }
    json.dump(meta, open(os.path.join(outdir, "meta.json"), "w"))
    print("done; levels", levels, "tiles", {k: len(v) for k, v in exists.items()}, flush=True)
    return meta


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("h5"); ap.add_argument("outdir"); ap.add_argument("--grid", help="grid.json to crop / align to")
    a = ap.parse_args()
    bake(a.h5, a.outdir, json.load(open(a.grid)) if a.grid else None)
