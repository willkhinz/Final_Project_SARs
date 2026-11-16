"""Search NISAR granules through NASA CMR (no login needed for search).

Example:
  python scripts/cmr_search.py --short-name NISAR_L2_GCOV_PROVISIONAL_V1 \
      --bbox -123.2 37.0 -121.5 38.6 --start 2026-06-17T00:00:00Z --out data/bay_gcov.csv
"""
import argparse, csv, json, urllib.request, urllib.parse

CMR = "https://cmr.earthdata.nasa.gov/search"

def concept_id(short_name):
    q = f"{CMR}/collections.json?provider=ASF&short_name={short_name}"
    with urllib.request.urlopen(q, timeout=120) as f:
        e = json.load(f)["feed"]["entry"]
    if not e:
        raise SystemExit(f"collection {short_name} not found")
    return e[0]["id"]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--short-name", required=True)
    ap.add_argument("--bbox", nargs=4, type=float, metavar=("W", "S", "E", "N"), required=True)
    ap.add_argument("--start"); ap.add_argument("--end")
    ap.add_argument("--max", type=int, default=50)
    ap.add_argument("--out", default="granules.csv")
    a = ap.parse_args()
    params = {"collection_concept_id": concept_id(a.short_name),
              "bounding_box": ",".join(map(str, a.bbox)),
              "page_size": a.max, "sort_key": "-start_date"}
    if a.start or a.end:
        params["temporal"] = f"{a.start or ''},{a.end or ''}"
    url = f"{CMR}/granules.json?" + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=180) as f:
        hits = f.headers.get("CMR-Hits"); entries = json.load(f)["feed"]["entry"]
    print("total hits:", hits, "| returned:", len(entries))
    rows = []
    for g in entries:
        links = g.get("links", [])
        hrefs = [(l.get("rel", ""), l["href"]) for l in links]
        first = lambda rel, ok: next((h for r, h in hrefs if r.endswith(rel) and ok(h)), "")
        rows.append({"granule": g["title"], "start": g.get("time_start"), "end": g.get("time_end"),
                     "size_mb": g.get("granule_size"),
                     "https": first("/data#", lambda h: h.startswith("https://") and h.endswith(".h5")),
                     "s3": first("/s3#", lambda h: h.startswith("s3://")),
                     "browse": first("/browse#", lambda h: h.startswith("https://") and h.endswith(".png"))})
    if rows:
        with open(a.out, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=rows[0]); w.writeheader(); w.writerows(rows)
        print("wrote", a.out)

if __name__ == "__main__":
    main()
