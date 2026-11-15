---
name: integrate-region-export
description: Integrate (or update) a second-region radar-history export such as Pranil's California package (ca_export_<rev>.zip with export/points.json + region_manifest.json) into the web app's Explore "California" view. Use when a new or updated California/region package arrives.
---

# Integrate a region export (California)

1. Get the zip (Drive: `download_file_content`; Gmail: `download_gmail_attachment`). Record its sha256; unzip into a fresh scratch folder and list it. Read `export/region_manifest.json`: stop if `is_mock` is not false.
2. `python3 -I packages/web/scripts/build_ca_samples.py <unzipped dir> <zip path>` (needs pyproj). It asserts dates, array lengths, null/zero gaps, grid position of every point and the shard round trip, rewrites `packages/web/src/data/sacramento/` and prints the six example ids.
3. If the grid moved, update `CA_BOUNDS`/`CA_CENTER` in `v3.js` (corners of the manifest grid via pyproj).
4. `npm run build -w @gb-nisar/web`, serve `dist/public` (the deployed layout), and test with Playwright on desktop and iPhone 13 (route `maplibre-gl@6.18.0/dist/*` to a local `npm pack`, unpkg is blocked): California view centres on the grid, dots + 6 markers show, each example chart has one point per valid scan, a non-example dot fetches only its `points/<block>.json`, then back to Sanjiang: camera returns, CA markers hidden, the six Sanjiang inspectors still draw charts.
5. Wording: "June to October 2026 NISAR radar observations with historical USDA CDL 2025 reference labels. Reference labels are not independently verified 2026 crop ground truth." No model predictions or California performance numbers until reviewed wording arrives. Never "confirmed crop", "crop change" or "map error".
6. Update the export name, sha and code revision in `packages/web/src/README.md` (California paragraph). Merging to `main` deploys.
