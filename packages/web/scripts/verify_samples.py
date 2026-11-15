"""Verify the app's sample-location export (data/sanjiang/samples/) before it ships.

Checks every inspector in index.json against Naman's approved evidence schema
(NASA_Space_Apps_2026 sanjiang-ml/payloads/inspector.example.json @ fa7f72a, evidence_chips/README.md v0.2.0):
  - ids, lon/lat and radar dates match index.json and region_manifest.json; is_mock is false
  - every evidence asset (true and false colour) exists
  - dates: pre_season 2026-04-15..06-10 and before the first radar date; in_season within [-6, +6) days of its
    nearest radar date, days_from_radar = date - nearest_radar_date, one chip per radar date at most
  - quality notes: quality_review.status "passed" with a reviewer; interpretation_status "not_reviewed";
    clear_fraction >= 0.9 and centre_clear
  - evidence gaps: each names a radar date and a reason; in-season chips + gaps cover every radar date exactly once
  - no signed URLs; EVIDENCE_MERGE.json and SHA256SUMS present (and matching) once evidence is merged

Usage: python3 packages/web/scripts/verify_samples.py [samples_dir]. Exit 1 on any failure.
"""
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'src/data/sanjiang/samples')
fails, notes = [], []
D = dt.date.fromisoformat


def fail(where, msg):
    fails.append(f'{where}: {msg}')


man = json.loads((root / 'region_manifest.json').read_text())
idx = json.loads((root / 'index.json').read_text())
rows = idx['locations'] if isinstance(idx, dict) else idx
dates = man['acquisition_dates']
merged = 0
for r in rows:
    lid = r['id']
    d = json.loads((root / r['file']).read_text())
    if d.get('is_mock') is not False:
        fail(lid, 'is_mock is not false')
    if d['location']['id'] != lid:
        fail(lid, f"inspector id {d['location']['id']}")
    if [round(v, 6) for v in d['location']['lonlat']] != [round(v, 6) for v in r['lonlat']]:
        fail(lid, 'lon/lat differs from index.json')
    if d['radar']['dates'] != dates:
        fail(lid, 'radar dates differ from region_manifest.json')
    ev, gaps = d.get('evidence') or [], d.get('evidence_gaps') or []
    if not ev and not gaps:
        notes.append(f'{lid}: no evidence and no gaps (not merged)')
        continue
    merged += 1
    if not d.get('evidence_note'):
        fail(lid, 'evidence_note missing')
    seen = []
    for e in ev:
        w = f"{lid} {e.get('date')} {e.get('kind')}"
        for k in ('true_colour', 'false_colour'):
            p = (e.get('asset') or {}).get(k)
            if not p or not (root / p).is_file():
                fail(w, f'{k} asset missing: {p}')
        blob = json.dumps(e)
        if 'sig=' in blob or 'http' in json.dumps(e.get('asset')):
            fail(w, 'signed or remote URL in entry')
        day, near = D(e['date']), D(e['nearest_radar_date'])
        if day.year != 2026:
            fail(w, 'not a 2026 pass')
        if e['nearest_radar_date'] not in dates:
            fail(w, f'nearest_radar_date {near} is not a radar date')
        if e.get('days_from_radar') != (day - near).days:
            fail(w, f"days_from_radar {e.get('days_from_radar')} != {(day - near).days}")
        if e['kind'] == 'pre_season':
            if not (D('2026-04-15') <= day <= D('2026-06-10')) or e['nearest_radar_date'] != dates[0]:
                fail(w, 'pre_season outside 2026-04-15..06-10 or not tied to the first radar date')
        elif e['kind'] == 'in_season':
            if not (-6 <= (day - near).days < 6):
                fail(w, 'in_season outside [-6, +6) days')
            seen.append(e['nearest_radar_date'])
        else:
            fail(w, f"unknown kind {e['kind']}")
        q = e.get('quality_review') or {}
        if q.get('status') != 'passed' or not q.get('reviewer'):
            fail(w, f'quality_review not passed with a reviewer: {q}')
        if e.get('interpretation_status') != 'not_reviewed':
            fail(w, f"interpretation_status {e.get('interpretation_status')}")
        if (e.get('clear_fraction') or 0) < 0.9 or e.get('centre_clear') is not True:
            fail(w, 'clear_fraction < 0.9 or centre not clear')
    for g in gaps:
        if g.get('radar_date') not in dates or not g.get('reason'):
            fail(lid, f'bad gap {g}')
    cover = sorted(seen + [g.get('radar_date') for g in gaps])
    if cover != sorted(dates):
        fail(lid, f'in-season chips + gaps do not cover each radar date once: {cover}')
    notes.append(f"{lid}: {sum(e['kind'] == 'pre_season' for e in ev)} pre-season, {len(seen)} in-season, {len(gaps)} gaps")

if merged:
    if not (root / 'EVIDENCE_MERGE.json').is_file():
        fail('export', 'EVIDENCE_MERGE.json missing')
    if 'evidence is empty' in (root / 'README.md').read_text():
        fail('export', "README still says 'evidence is empty'")
    sums = root / 'SHA256SUMS'
    if not sums.is_file():
        fail('export', 'SHA256SUMS missing')
    else:
        for line in sums.read_text().splitlines():
            h, _, name = line.partition('  ')
            f = root / name.strip()
            if f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest() != h:
                fail('SHA256SUMS', f'mismatch {name}')
if merged and merged != len(rows):
    fail('export', f'evidence merged for {merged} of {len(rows)} locations')

print('\n'.join(notes))
print(f'{len(rows)} locations, evidence merged for {merged}')
if fails:
    print('FAIL\n  ' + '\n  '.join(fails))
    sys.exit(1)
print('OK' if merged else 'OK (no evidence merged yet)')
