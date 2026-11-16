"""Download every same-geometry Carauari GCOV scan and bake each date into its own tile set.

  EARTHDATA_TOKEN=... python scripts/pull_series.py --work /path/with/20GB/free --out sar-world/data/real

The token is read ONLY from the EARTHDATA_TOKEN environment variable and is never written anywhere.
Granule list: data/nisar_study_area_granules.csv (aoi carauari_amazon_br, track-frame 089_A_175 = ascending frame 175,
the geometry of the first scan we baked). For each date this script
  1. downloads the ~1.9 GB .h5 (resumable) into --work,
  2. runs bake_tiles.py into <out>/<YYYY-MM-DD>/ (radar tiles only),
  3. deletes the .h5 unless --keep is given.
Finally it writes <out>/dates.json (the list the viewer reads). Heights (H*) are shared by all dates.
"""
import argparse, csv, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CSV = os.path.join(HERE, "..", "data", "nisar_study_area_granules.csv")


def pick():
    rows = [r for r in csv.DictReader(open(CSV)) if r["aoi"] == "carauari_amazon_br" and "089_A_175" in r["granule"] and float(r["size_mb"]) < 3000]
    rows.sort(key=lambda r: r["start"])
    return rows


def download(url, dest):
    import asf_search as asf
    tok = os.environ.get("EARTHDATA_TOKEN")
    if not tok:
        sys.exit("set EARTHDATA_TOKEN in the environment")
    if os.path.exists(dest):
        return
    session = asf.ASFSession()
    try:
        session.auth_with_token(tok)
    except Exception:                                   # asf_search's token validation call can fail even for a good token
        session.headers.update({"Authorization": f"Bearer {tok}"})
    asf.download_url(url=url, path=os.path.dirname(dest), filename=os.path.basename(dest), session=session)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--keep", action="store_true"); ap.add_argument("--only", help="comma list of YYYY-MM-DD to process")
    a = ap.parse_args()
    os.makedirs(a.work, exist_ok=True); os.makedirs(a.out, exist_ok=True)
    only = set(a.only.split(",")) if a.only else None
    dates = []
    for r in pick():
        d = r["start"][:10]
        if only and d not in only:
            continue
        outdir = os.path.join(a.out, d)
        if os.path.exists(os.path.join(outdir, "meta.json")):
            print(d, "already baked"); dates.append(d); continue
        h5 = os.path.join(a.work, r["granule"] + ".h5")
        print(d, "downloading", r["https"].split("/")[-1], flush=True)
        download(r["https"], h5)
        print(d, "baking", flush=True)
        subprocess.check_call([sys.executable, os.path.join(HERE, "bake_tiles.py"), h5, outdir])
        if not a.keep:
            os.remove(h5)
        dates.append(d)
    json.dump({"dates": dates}, open(os.path.join(a.out, "dates.json"), "w"))
    print("dates:", dates)


if __name__ == "__main__":
    main()
