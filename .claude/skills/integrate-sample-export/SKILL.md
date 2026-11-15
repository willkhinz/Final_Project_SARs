---
name: integrate-sample-export
description: Integrate a new ML sample-location export (e.g. Naman's evidence-enriched Sentinel-2 merge) into the web app's Explore "Sample locations" view and verify all six inspectors: assets, dates, quality notes, evidence gaps. Use when a new export_*.tgz or *_evidence_* folder arrives.
---

# Integrate a sample-location export

1. Unpack the export into a scratch folder first; read its `README.md`, `ACCEPTANCE.json` and (if present) `EVIDENCE_MERGE.json`. Refuse anything with `is_mock` not false or `is_demo`.
2. Replace `packages/web/src/data/sanjiang/samples/` with the export contents (keep the folder name; keep `evidence/` assets beside `inspector/`).
3. Run `python3 packages/web/scripts/verify_samples.py`. It must print `OK` with "evidence merged for 6". Fix nothing in the data by hand; send failures back to the export owner.
4. Serve `packages/web/src` (`python3 -m http.server 8766 --directory packages/web/src`) and open `#/explore`, press `4`, click each of the six points. Each inspector must show: chips with date, days from radar date, clear %, "Image-quality check: passed (reviewer)", pre-season chips under "Earlier optical context, before the NISAR series begins", gaps under "No clear optical pass", the evidence note and the Copernicus credit. No console errors.
5. Update the export name in `packages/web/src/README.md` (Sample locations paragraph).

Fixed wording (do not change): chips are context, not validation or 2026 truth; never call the score a probability, a point a field. Any three-class model or layer needs its own provenance before it appears; the audited task is rice vs combined maize/soy.
