"""Prune old Firebase Hosting versions of one site, to free the project's Hosting storage (HTTP 429 "exceeded the Hosting storage quota").

Run by .github/workflows/prune-hosting-releases.yml with an access token in $TOKEN. Dry run unless DELETE=true.
Never deletes: a version any channel (live or preview) is serving; the newest KEEP finalized versions; anything not FINALIZED.
Every release can be rebuilt from its git commit, so deleting old ones loses history in the console, not the site's source.
Also prints per-site storage for the whole project (read only), to show where the space is actually going.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

TOKEN, SITE, PROJECT = os.environ["TOKEN"], "sar-world-2026", "ai-and-the-planet"
KEEP = int(os.environ.get("KEEP", "5") or 5)
DELETE = os.environ.get("DELETE", "false").strip().lower() == "true"
API = "https://firebasehosting.googleapis.com/v1beta1/"
if KEEP < 3:
    sys.exit("refusing to keep fewer than 3 versions")


def call(method, path, params=None):
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, method=method, headers={"Authorization": "Bearer " + TOKEN})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read()
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as e:
        return {"_error": e.code, "_body": e.read().decode()[:400]}


def pages(path, key):
    out, tok = [], None
    while True:
        p = {"pageSize": 100}
        if tok:
            p["pageToken"] = tok
        d = call("GET", path, p)
        if "_error" in d:
            raise SystemExit(f"GET {path} failed: {d}")
        out += d.get(key, [])
        tok = d.get("nextPageToken")
        if not tok:
            return out


mb = lambda b: f"{int(b) / 1e6:,.0f} MB"
size = lambda v: int(v.get("versionBytes", 0) or 0)

# read-only: where is the project's storage going?
sites = call("GET", f"projects/{PROJECT}/sites")
for s in sites.get("sites", []) if "_error" not in sites else []:
    sid = s["name"].split("/")[-1]
    try:
        vs = pages(f"sites/{sid}/versions", "versions")
        print(f"site {sid}: {len(vs)} versions, {mb(sum(size(v) for v in vs))} stored")
    except SystemExit as e:
        print(f"site {sid}: could not list ({e})")
if "_error" in sites:
    print("could not list the project's sites:", sites)

versions = pages(f"sites/{SITE}/versions", "versions")
channels = pages(f"sites/{SITE}/channels", "channels")
protected = {c["release"]["version"]["name"] for c in channels if c.get("release", {}).get("version")}
print(f"\nsite {SITE}: {len(versions)} versions, {mb(sum(size(v) for v in versions))} stored; channels: {[c['name'].split('/')[-1] for c in channels]}")
print("serving now (never deleted):", sorted(p.split('/')[-1] for p in protected))

final = sorted((v for v in versions if v.get("status") == "FINALIZED"), key=lambda v: v.get("createTime", ""), reverse=True)
keep = {v["name"] for v in final[:KEEP]} | protected
doomed = [v for v in final if v["name"] not in keep]
print(f"keeping {len(final) - len(doomed)} finalized versions (newest {KEEP} plus any being served); {len(doomed)} to delete, {mb(sum(size(v) for v in doomed))}")
for v in final[:KEEP + 3]:
    print(f"  {'KEEP  ' if v['name'] in keep else 'DELETE'} {v['name'].split('/')[-1]}  {v.get('createTime', '')[:19]}  {mb(size(v))}  files {v.get('fileCount', '?')}")
if len(doomed) > 0:
    o = doomed[-1]; print(f"  ... oldest to delete: {o['name'].split('/')[-1]} {o.get('createTime', '')[:19]}")

if not DELETE:
    print("\nDRY RUN: nothing deleted. Re-run with delete=true to delete the versions marked DELETE.")
    sys.exit(0)
ok = bad = 0
first_err = None
for v in doomed:
    r = call("DELETE", v["name"])
    if "_error" in r:
        bad += 1
        first_err = first_err or r
    else:
        ok += 1
print(f"\ndeleted {ok}, failed {bad}" + (f"; first error: {first_err}" if first_err else ""))
after = pages(f"sites/{SITE}/versions", "versions")
print(f"site {SITE} now: {len(after)} versions, {mb(sum(size(v) for v in after))} stored")
sys.exit(1 if bad else 0)
