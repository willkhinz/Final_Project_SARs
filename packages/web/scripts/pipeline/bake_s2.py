"""Bake a cloud-free Sentinel-2 true-colour mosaic onto the radar tile grid (same tiles, same levels).

  python scripts/bake_s2.py sar-world/data/real [--start 2026-06-01 --end 2026-10-31 --max-cloud 40 --max-scenes 40]

Imagery comes from the free public Sentinel-2 L2A COGs on AWS (Earth Search STAC, no login). Scenes are sorted by
scene cloud cover; each is reprojected to the radar grid (UTM 19S, 20 m) and pixels the scene classification (SCL)
calls cloud / shadow / cirrus / defective are skipped, so clear pixels from later scenes fill the holes.
--snow keeps snow / ice pixels (SCL 11) and skips the "bright and not green = haze" test, for ice scenes such as Greenland.
Output: C{level}/{x}_{y}.webp  (258x258 RGB lossy WebP, same gutter layout as L tiles) and meta["color"].
Attribution: Contains modified Copernicus Sentinel data (2026), processed by ESA / Element 84 Earth Search.
"""
import argparse, json, os, sys, time, urllib.request
import numpy as np
from PIL import Image
import rasterio
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.transform import from_origin
from rasterio.windows import Window
from scipy.ndimage import binary_dilation

T, GUT = 256, 1
STAC = "https://earth-search.aws.element84.com/v1/search"
BAD_SCL = [0, 1, 3, 8, 9, 10, 11]


def stac_search(bbox, start, end, max_cloud):
    body = {"collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z", "limit": 200,
            "query": {"eo:cloud_cover": {"lt": max_cloud}}}
    feats, url = [], STAC
    while url:
        req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
        d = json.load(urllib.request.urlopen(req, timeout=120))
        feats += d["features"]
        nxt = [l for l in d.get("links", []) if l.get("rel") == "next"]
        if nxt:
            url = nxt[0]["href"]; body = nxt[0].get("body", body)
        else:
            url = None
    return feats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("outdir"); ap.add_argument("--start", default="2026-06-01"); ap.add_argument("--end", default="2026-10-31")
    ap.add_argument("--max-cloud", type=float, default=40); ap.add_argument("--min-obs", type=int, default=4); ap.add_argument("--max-scenes", type=int, default=110)
    ap.add_argument("--quality", type=int, default=78); ap.add_argument("--snow", action="store_true", help="ice scene: do not mask snow / ice as cloud")
    ap.add_argument("--cache", help="save/load the finished mosaic (.npy) so tiles can be re-cut without re-downloading")
    a = ap.parse_args()
    meta = json.load(open(os.path.join(a.outdir, "meta.json")))
    W, H, sp, x0, y0, epsg = meta["width"], meta["height"], meta["spacing"], meta["x0"], meta["y0"], meta["epsg"]
    dst_tf = from_origin(x0, y0, sp, sp)
    bounds = (x0, y0 - H * sp, x0 + W * sp, y0)
    bbox = list(transform_bounds(epsg, 4326, *bounds))
    print("bbox", bbox, flush=True)
    if a.cache and os.path.exists(a.cache):
        mos = np.load(a.cache); used = json.load(open(a.cache + ".json")); print("loaded cached mosaic", mos.shape, flush=True)
    else:
        feats = stac_search(bbox, a.start, a.end, a.max_cloud)
        # round-robin per MGRS tile: best (clear and full-footprint) scene of every tile first, then the 2nd best of every tile, ...
        by = {}
        for f in feats:
            p_ = f["properties"]
            if p_.get("s2:nodata_pixel_percentage", 0) > 60:
                continue
            by.setdefault(p_.get("grid:code", f["id"][4:10]), []).append(f)
        order = []
        for g in by.values():
            g.sort(key=lambda f: f["properties"]["eo:cloud_cover"] + 0.5 * f["properties"].get("s2:nodata_pixel_percentage", 0))
            order += [(i, f["properties"]["eo:cloud_cover"], f) for i, f in enumerate(g[:6])]
        order.sort(key=lambda t: (t[0], t[1]))
        feats = [t[2] for t in order]
        print(len(feats), "candidate scenes", flush=True)

        acc = np.zeros((H, W, 3), np.float32); cnt = np.zeros((H, W), np.uint8); filled = np.zeros((H, W), bool)   # running mean of every clear observation
        used = []
        os.environ.update({"AWS_NO_SIGN_REQUEST": "YES", "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif", "GDAL_HTTP_MULTIPLEX": "YES", "VSI_CACHE": "TRUE"})
        t0 = time.time()
        for f in feats:
            if len(used) >= a.max_scenes:
                break
            # footprint in destination pixels (from the item's lon/lat bbox, padded)
            sb = transform_bounds(4326, epsg, *f["bbox"])
            c0 = max(0, int((sb[0] - x0) / sp) - 4); c1 = min(W, int((sb[2] - x0) / sp) + 5)
            r0 = max(0, int((y0 - sb[3]) / sp) - 4); r1 = min(H, int((y0 - sb[1]) / sp) + 5)
            if c1 <= c0 or r1 <= r0:
                continue
            win_tf = from_origin(x0 + c0 * sp, y0 - r0 * sp, sp, sp)
            h, w = r1 - r0, c1 - c0
            if (cnt[r0:r1, c0:c1] >= a.min_obs).all():
                continue
            try:
                rgb = np.zeros((3, h, w), np.uint8); scl = np.zeros((h, w), np.uint8)
                with rasterio.open(f["assets"]["visual"]["href"]) as src:
                    for b in range(3):
                        reproject(rasterio.band(src, b + 1), rgb[b], dst_transform=win_tf, dst_crs=f"EPSG:{epsg}", resampling=Resampling.average)
                with rasterio.open(f["assets"]["scl"]["href"]) as src:
                    reproject(rasterio.band(src, 1), scl, dst_transform=win_tf, dst_crs=f"EPSG:{epsg}", resampling=Resampling.nearest)
            except Exception as e:
                print("skip", f["id"], e, flush=True); continue
            bad = np.isin(scl, [c for c in BAD_SCL if not (a.snow and c == 11)])
            if not a.snow:
                bad |= (rgb.max(axis=0) > 150) & (rgb[0] > 0.8 * rgb[1])    # bright and not clearly green: missed haze / small cloud
            bad = binary_dilation(bad, iterations=3)                        # grow the mask over cloud edges and thin shadow
            ok = rgb.any(axis=0) & ~bad
            put = ok & (cnt[r0:r1, c0:c1] < 250)
            if put.any():
                acc[r0:r1, c0:c1] += np.moveaxis(rgb, 0, -1) * put[..., None]
                cnt[r0:r1, c0:c1] += put.astype(np.uint8)
                filled[r0:r1, c0:c1] |= put
                used.append({"id": f["id"], "date": f["properties"]["datetime"][:10], "cloud": round(f["properties"]["eo:cloud_cover"], 1), "added": int(put.sum())})
            print(f"{len(used):2d} {f['id']} cloud {f['properties']['eo:cloud_cover']:.1f}  +{int(put.sum()):>9d} px  coverage {filled.mean() * 100:.1f}%  >=3 obs {(cnt >= 3).mean() * 100:.0f}%  {time.time() - t0:.0f}s", flush=True)

        print("final coverage", filled.mean(), "mean obs/pixel", float(cnt.mean()), flush=True)
        mos = np.where(cnt[..., None] > 0, acc / np.maximum(cnt[..., None], 1), 0).round().astype(np.uint8)
        del acc
        # fill remaining holes with the nearest filled value (rare)
        if not filled.all():
            from scipy.ndimage import distance_transform_edt
            idx = distance_transform_edt(~filled, return_distances=False, return_indices=True)
            mos = mos[idx[0], idx[1]]

        if a.cache: np.save(a.cache, mos); json.dump(used, open(a.cache + ".json", "w"))
    exists = {}
    img = mos
    for level in range(meta["levels"]):
        if level:
            h2, w2 = img.shape[0] // 2 * 2, img.shape[1] // 2 * 2
            img = img[:h2, :w2].reshape(h2 // 2, 2, w2 // 2, 2, 3).mean(axis=(1, 3)).astype(np.uint8)
        nx = -(-img.shape[1] // T); ny = -(-img.shape[0] // T)
        pad = np.pad(img, ((GUT, GUT + T), (GUT, GUT + T), (0, 0)), mode="edge")
        d = os.path.join(a.outdir, f"C{level}"); os.makedirs(d, exist_ok=True)
        n = 0
        keys = [f"{tx},{ty}" for ty in range(ny) for tx in range(nx)]       # the whole square, not just the radar swath
        for key in keys:
            tx, ty = map(int, key.split(","))
            t = pad[ty * T: ty * T + T + 2 * GUT, tx * T: tx * T + T + 2 * GUT]
            Image.fromarray(np.ascontiguousarray(t), "RGB").save(os.path.join(d, f"{tx}_{ty}.webp"), "WEBP", quality=a.quality, method=4)
            n += 1
        exists[str(level)] = keys
        print(f"C{level}: {n} tiles", flush=True)
    meta["color"] = {"exists": exists, "source": "Sentinel-2 L2A TCI mosaic", "scenes": used, "quality": a.quality,
                     "attribution": "Contains modified Copernicus Sentinel data (2026), ESA; via Earth Search (Element 84)."}
    json.dump(meta, open(os.path.join(a.outdir, "meta.json"), "w"))
    print("done", flush=True)


if __name__ == "__main__":
    main()
