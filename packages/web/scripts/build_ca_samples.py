"""Adapter: Pranil's California export (ca_export_<rev>.zip, unzipped) -> the app's data/sacramento/ layout.

The export's points.json is one 7.9 MB list. The app should not load or chart thousands of points at once, so:
  data/sacramento/points_index.json   every point as a compact row (id, lon, lat, CDL 2025 class, 2 km block) for the map dots
  data/sacramento/points/<block>.json the ORIGINAL point objects, unchanged, grouped by block_2km; loaded only when a dot is opened
  data/sacramento/examples.json       six reproducibly chosen illustrative examples (full point objects) and the rule
  data/sacramento/package/            the package's provenance files, unchanged (region_manifest, cdl, catalog, bench, thermal)
  data/sacramento/SOURCE.json         zip and per-file sha256, counts, checks, example ids
Nothing is recomputed: dB values, validity flags, quality codes and nulls are copied as they are. The script asserts that the
shards reassemble exactly into the original list, and checks dates, array lengths, gaps (never 0) and the grid position of every point.

Usage: python3 -I packages/web/scripts/build_ca_samples.py <unzipped dir> <zip path> [out dir]
Needs pyproj (grid check).
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

from pyproj import Transformer

SRC, ZIP = Path(sys.argv[1]), Path(sys.argv[2])
OUT = Path(sys.argv[3]) if len(sys.argv) > 3 else Path(__file__).resolve().parents[1] / 'src/data/sacramento'
EXAMPLE_CLASSES = ['Rice', 'Corn', 'Tomatoes', 'Fallow/Idle Cropland', 'Herbaceous Wetlands', 'Almonds']
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))

man = json.loads((SRC / 'export/region_manifest.json').read_text())
pts = json.loads((SRC / 'export/points.json').read_text())
assert man.get('is_mock') is False and man['region_id'] == 'sacramento', 'not real sacramento data'
assert isinstance(pts, list) and len(pts) == man['n_points'], (len(pts), man['n_points'])
D, g = man['radar']['dates'], man['grid']
to_grid = Transformer.from_crs(4326, g['epsg'], always_xy=True)

# ---- checks on the export as delivered
ids, n_valid, n_obs = set(), 0, 0
for p in pts:
    r = p['radar']
    assert p['id'] not in ids, f"duplicate id {p['id']}"; ids.add(p['id'])
    assert r['dates'] == D, f"{p['id']}: dates differ from the manifest"
    assert all(len(r[k]) == len(D) for k in ('hh_db', 'hv_db', 'valid', 'quality')), f"{p['id']}: array lengths"
    for i in range(len(D)):
        n_obs += 1
        if r['valid'][i]:
            n_valid += 1
            assert r['hh_db'][i] is not None and r['hv_db'][i] is not None, f"{p['id']} {D[i]}: valid but null"
        else:
            assert r['hh_db'][i] != 0 and r['hv_db'][i] != 0, f"{p['id']} {D[i]}: missing value stored as 0"
    x, y = to_grid.transform(p['lon'], p['lat'])
    row, col = (g['y0'] - y) / g['spacing'], (x - g['x0']) / g['spacing']
    _, R, C = p['id'].rsplit('-', 2)
    assert abs(row - (int(R) + 0.5)) < 0.6 and abs(col - (int(C) + 0.5)) < 0.6, f"{p['id']}: lon/lat not at its grid cell"
    assert 0 <= row < g['height'] and 0 <= col < g['width'], f"{p['id']}: outside the grid"

# ---- write
if OUT.exists():
    shutil.rmtree(OUT)
(OUT / 'points').mkdir(parents=True)
classes = sorted({p['cdl_2025_class'] for p in pts})
codes = {p['cdl_2025_class']: p['cdl_2025_code'] for p in pts}
index = {'fields': ['id', 'lon', 'lat', 'class', 'block'], 'classes': classes, 'codes': [codes[c] for c in classes],
         'rows': [[p['id'], p['lon'], p['lat'], classes.index(p['cdl_2025_class']), p['block_2km']] for p in pts]}
(OUT / 'points_index.json').write_text(dump(index))
blocks = {}
for p in pts:
    blocks.setdefault(p['block_2km'], []).append(p)
for b, ps in blocks.items():
    (OUT / f'points/{b}.json').write_text(dump(ps))

# round trip: shards reassemble exactly into the original list (order aside)
back = {p['id']: p for f in (OUT / 'points').glob('*.json') for p in json.loads(f.read_text())}
assert len(back) == len(pts) and all(back[p['id']] == p for p in pts), 'shards do not reassemble into points.json'

# examples: per class, the complete point (no missing or unextracted scan) with the lowest sha256(id)
rank = lambda p: hashlib.sha256(p['id'].encode()).hexdigest()
ex = []
for c in EXAMPLE_CLASSES:
    cand = [p for p in pts if p['cdl_2025_class'] == c and p['radar']['n_missing'] == 0 and p['radar']['n_not_extracted'] == 0]
    assert cand, f'no complete point for {c}'
    ex.append(min(cand, key=rank))
(OUT / 'examples.json').write_text(json.dumps({
    'rule': 'For each listed CDL 2025 class, the point with no missing or unextracted scan whose sha256(id) is lowest. Illustrative examples, not independently verified case studies.',
    'classes': EXAMPLE_CLASSES, 'points': ex}, ensure_ascii=False, indent=1))

pkg = OUT / 'package'
for rel in ['export/region_manifest.json', 'cdl/cdl2025_grid.json', 'cdl/cdl2025_usda_source.source.json', 'catalog/selected.json',
            'bench/bench.json', 'thermal/sacramento_gdd.json', 'thermal/sacramento_gdd.csv']:
    (pkg / rel).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SRC / rel, pkg / rel)
files = sorted(str(p.relative_to(SRC)) for p in SRC.rglob('*') if p.is_file())
(OUT / 'SOURCE.json').write_text(json.dumps({
    'package': ZIP.name, 'package_sha256': sha(ZIP), 'package_files_sha256': {f: sha(SRC / f) for f in files},
    'code_revision': man['code_revision'], 'region_id': man['region_id'], 'created_utc': man['created_utc'],
    'n_points': len(pts), 'n_dates': len(D), 'observations_valid': n_valid, 'observations_total': n_obs,
    'class_counts': {c: sum(p['cdl_2025_class'] == c for p in pts) for c in classes}, 'n_blocks': len(blocks),
    'checks': ['dates equal the manifest for every point', 'HH/HV/valid/quality arrays all length 12', 'no valid value is null',
               'no missing value stored as 0', 'every lon/lat lands in the grid cell its id names', 'ids unique',
               'per-block shards reassemble exactly into points.json'],
    'examples': {p['cdl_2025_class']: p['id'] for p in ex},
    'built_by': 'packages/web/scripts/build_ca_samples.py'}, ensure_ascii=False, indent=1))
print(f'{len(pts)} points, {len(blocks)} block files, {n_valid}/{n_obs} valid observations; examples:')
for p in ex:
    print(f"  {p['cdl_2025_class']:22s} {p['id']}  {p['lat']:.5f}, {p['lon']:.5f}")
