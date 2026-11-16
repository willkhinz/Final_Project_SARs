#!/usr/bin/env python3
"""Build one SAR World map from its entry in sar-world/regions.json: find the NISAR scans, bake them, add terrain, colour, change.

  .venv/bin/python scripts/build_region.py mon_nagaland                 # every step, resumable
  .venv/bin/python scripts/build_region.py sanjiang --steps list        # just search CMR (no login) and report coverage
  .venv/bin/python scripts/build_region.py guangxi --steps radar --limit 2

Steps (in order; each one skips work that is already on disk):
  list    CMR search for the region's track / frame / mode / polarisation in the GCOV collections (V1 preferred over provisional
          over beta for the same date); writes <data>/granules.json and checks the crop square lies inside the footprints.
  radar   for each date: stream the granule over HTTPS byte ranges (only the crop's chunks are read; falls back to a full
          download into --work), crop onto <data>/grid.json and bake tiles. First date -> <data>/, others -> <data>/<date>/.
          Needs EARTHDATA_TOKEN in the environment (or --token-file); the token is never written anywhere.
  dem     Copernicus GLO-90 heights (public, no login)            -> H tiles     (scripts/bake_dem.py)
  s2      Sentinel-2 true-colour mosaic (public, no login)          -> C tiles     (scripts/bake_s2.py, needs rasterio)
  change  per-scan change areas and correction maps                 -> changes.json, change/*.png
  events  hotspots and landmarks for the guided tour                -> events.json

The crop grid is the region's centre +- sizeKm/2 in the granule's own projection, snapped to its pixel grid.
"""
import argparse, json, math, os, re, subprocess, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SAR = os.path.join(HERE, "..", "sar-world")
sys.path.insert(0, HERE)
CMR = "https://cmr.earthdata.nasa.gov/search/granules.json"
COLLECTIONS = [("V1", "C3622241360-ASF"), ("PR", "C2854338529-ASF"), ("BETA", "C3622214170-ASF")]     # preference order
STEPS = ["list", "radar", "dem", "s2", "change", "events"]


def region_cfg(rid):
    reg = json.load(open(os.path.join(SAR, "regions.json")))
    r = next((r for r in reg["regions"] if r["id"] == rid), None)
    if not r or "build" not in r:
        sys.exit(f"{rid}: no such region with a 'build' block in regions.json")
    return r, os.path.join(SAR, r["data"])


# ---------------------------------------------------------------- list
def point_in_poly(lon, lat, poly):
    inside = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def crop_corners(b, n=5):
    """Lon / lat samples over the crop square (approximate, geographic; exact crop is in grid.json)."""
    lon0, lat0 = b["center"]; half = b["sizeKm"] / 2
    dlat = half / 111.0; dlon = half / (111.0 * math.cos(math.radians(lat0)))
    return [(lon0 + dlon * (2 * i / (n - 1) - 1), lat0 + dlat * (2 * j / (n - 1) - 1)) for i in range(n) for j in range(n)]


def step_list(r, out):
    b = r["build"]; lon, lat = b["center"]
    rows = {}
    for cname, cid in COLLECTIONS:
        q = urllib.parse.urlencode({"collection_concept_id": cid, "point": f"{lon},{lat}", "page_size": 2000})
        for g in json.load(urllib.request.urlopen(CMR + "?" + q, timeout=180))["feed"]["entry"]:
            t = g["title"]
            m = re.search(r"GCOV_\d{3}_(\d{3})_([AD])_(\d{3})_(\d{4})_(\w{4})_", t)
            if not m or f"{m.group(1)}_{m.group(2)}_{m.group(3)}" != b["trackFrame"] or m.group(4) != b["mode"] or m.group(5) != b["pol"]:
                continue
            d = g["time_start"][:10]
            if d in rows:                                        # same date already found in a preferred collection
                continue
            href = next((l["href"] for l in g.get("links", []) if l["href"].startswith("https://") and l["href"].endswith(".h5")), None)
            polys = []
            for p in g.get("polygons", []):
                v = list(map(float, p[0].split())); polys.append([(v[i + 1], v[i]) for i in range(0, len(v), 2)])     # CMR is lat lon
            rows[d] = {"date": d, "collection": cname, "granule": t, "https": href, "size_mb": float(g.get("granule_size") or 0), "polygons": polys}
    dates = sorted(rows)
    if not dates:
        sys.exit("no granules found")
    pts = crop_corners(b)
    for d in dates:
        rows[d]["cropCoverage"] = round(sum(any(point_in_poly(x, y, p) for p in rows[d]["polygons"]) for x, y in pts) / len(pts), 2)
    os.makedirs(out, exist_ok=True)
    json.dump([rows[d] for d in dates], open(os.path.join(out, "granules.json"), "w"), indent=1)
    print(f"{r['id']}: {len(dates)} scans {dates[0]} -> {dates[-1]}, {sum(rows[d]['size_mb'] for d in dates) / 1024:.0f} GB in full granules")
    for d in dates:
        print(f"  {d} {rows[d]['collection']:4s} {rows[d]['size_mb']:7.0f} MB  crop inside footprint {rows[d]['cropCoverage'] * 100:3.0f}%")
    return [rows[d] for d in dates]


# ---------------------------------------------------------------- radar
def token(a):
    t = os.environ.get("EARTHDATA_TOKEN")
    if not t and a.token_file:
        t = open(os.path.expanduser(a.token_file)).read().strip()
    if not t:
        sys.exit("radar step needs EARTHDATA_TOKEN in the environment (or --token-file)")
    return t


def signed_url(url, tok):
    """Follow ASF's redirect once with the token; returns the pre-signed URL (no auth header needed afterwards) or None."""
    import requests
    r = requests.get(url, headers={"Authorization": f"Bearer {tok}"}, allow_redirects=False, timeout=60)
    for _ in range(4):
        if r.status_code in (301, 302, 303, 307, 308):
            loc = r.headers["Location"]
            if "X-Amz-Signature" in loc or "Signature=" in loc:
                return loc
            r = requests.get(loc, headers={"Authorization": f"Bearer {tok}"}, allow_redirects=False, timeout=60)
        else:
            break
    return None


def open_remote(url, tok):
    import fsspec
    s = signed_url(url, tok)
    if not s:
        raise RuntimeError("no pre-signed redirect")
    fs = fsspec.filesystem("https")
    return fs.open(s, "rb", block_size=4 * 2**20, cache_type="blockcache", cache_options={"maxblocks": 256})


def download(url, dest, tok):
    import requests
    if os.path.exists(dest):
        return dest
    with requests.get(url, headers={"Authorization": f"Bearer {tok}"}, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(dest + ".part", "wb") as f:
            for chunk in r.iter_content(8 * 2**20):
                f.write(chunk)
    os.replace(dest + ".part", dest)
    return dest


def make_grid(r, out, src):
    """Crop square around the region centre in the granule's projection, snapped to the granule's pixel grid."""
    from pyproj import Transformer
    b = r["build"]; sp = src["spacing"]
    e, n = Transformer.from_crs(4326, src["epsg"], always_xy=True).transform(*b["center"])
    size = int(round(b["sizeKm"] * 1000 / sp))
    x0 = src["x0"] + round((e - size * sp / 2 - src["x0"]) / sp) * sp
    y0 = src["y0"] - round((src["y0"] - (n + size * sp / 2)) / sp) * sp
    grid = {"epsg": src["epsg"], "spacing": sp, "x0": x0, "y0": y0, "width": size, "height": size}
    json.dump(grid, open(os.path.join(out, "grid.json"), "w"), indent=1)
    print("grid", grid, flush=True)
    return grid


def step_radar(r, out, a):
    import h5py
    import bake_tiles
    gr = json.load(open(os.path.join(out, "granules.json")))
    gr = [g for g in gr if g["cropCoverage"] >= a.min_cover]
    root_date = gr[0]["date"]                                    # the first usable scan is the baseline and lives in <data>/
    if a.only:
        gr = [g for g in gr if g["date"] in a.only.split(",")]
    tok = token(a)
    gpath = os.path.join(out, "grid.json")
    done = 0
    for g in gr:
        dst = out if g["date"] == root_date else os.path.join(out, g["date"])
        if os.path.exists(os.path.join(dst, "meta.json")):
            print(g["date"], "already baked"); continue
        if a.limit and done >= a.limit:
            break
        t0 = time.time()
        src, local = None, None
        try:
            src = open_remote(g["https"], tok)
            print(g["date"], "streaming", g["granule"], flush=True)
        except Exception as e:
            print(g["date"], "streaming unavailable (", e, "): downloading", round(g["size_mb"]), "MB", flush=True)
            os.makedirs(a.work, exist_ok=True)
            local = download(g["https"], os.path.join(a.work, g["granule"] + ".h5"), tok); src = local
        try:
            if not os.path.exists(gpath):
                with h5py.File(src, "r") as f:
                    make_grid(r, out, bake_tiles.granule_grid(f[bake_tiles.GRID_PATH]))
                if hasattr(src, "seek"):
                    src.seek(0)
            bake_tiles.bake(src, dst, json.load(open(gpath)), source_name=g["granule"])
        finally:
            if hasattr(src, "close"):
                src.close()
            if local and not a.keep:
                os.remove(local)
        done += 1
        print(g["date"], "baked in %.0f s" % (time.time() - t0), flush=True)
    write_dates(out)


def write_dates(out):
    gr = json.load(open(os.path.join(out, "granules.json")))
    root = json.load(open(os.path.join(out, "meta.json")))
    dates = []
    for g in gr:
        if g["date"] == root["date"]:
            dates.append({"date": g["date"], "path": ""})
        elif os.path.exists(os.path.join(out, g["date"], "meta.json")):
            dates.append({"date": g["date"], "path": g["date"]})
    json.dump({"dates": dates}, open(os.path.join(out, "dates.json"), "w"))
    print("dates.json:", len(dates), "scans", flush=True)


# ---------------------------------------------------------------- the rest
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("region"); ap.add_argument("--steps", default=",".join(STEPS))
    ap.add_argument("--work", default=os.path.join(HERE, "..", "downloads")); ap.add_argument("--keep", action="store_true")
    ap.add_argument("--token-file"); ap.add_argument("--limit", type=int, default=0); ap.add_argument("--only")
    ap.add_argument("--min-cover", type=float, default=0.6, help="skip scans whose footprint covers less of the crop than this")
    a = ap.parse_args()
    r, out = region_cfg(a.region)
    b = r["build"]
    steps = a.steps.split(",")
    py = sys.executable
    if "list" in steps:
        step_list(r, out)
    if "radar" in steps:
        step_radar(r, out, a)
    if "dem" in steps and "hexists" not in json.load(open(os.path.join(out, "meta.json"))):
        import bake_dem
        bake_dem.main(os.path.join(a.work, "dem", r["id"]), out, b.get("canopy", bake_dem.CANOPY), fetch=True)
    if "s2" in steps and "color" not in json.load(open(os.path.join(out, "meta.json"))):
        s2 = b.get("s2", {})
        cmd = [py, os.path.join(HERE, "bake_s2.py"), out, "--start", s2.get("start", "2026-06-01"), "--end", s2.get("end", "2026-10-31"),
               "--max-cloud", str(s2.get("maxCloud", 40)), "--max-scenes", str(s2.get("maxScenes", 40)), "--cache", os.path.join(a.work, f"s2_{r['id']}.npy")]
        if r.get("single"):
            cmd.append("--snow")
        subprocess.check_call(cmd)
    if "change" in steps:
        import change_stats
        if len(json.load(open(os.path.join(out, "dates.json")))["dates"]) > 1:
            change_stats.run(out, b.get("broadCorrection", True))
    if "events" in steps and os.path.exists(os.path.join(out, "changes.json")):
        import find_events
        find_events.run(out, b.get("landmarks", []), b.get("broadCorrection", True))


if __name__ == "__main__":
    main()
