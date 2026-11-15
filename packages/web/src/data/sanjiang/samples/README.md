# Sanjiang app export (real data, curated sample locations)

Code commit b51a2b42d481da8e87f024f08378d950d6e7f671; sample package digest d35407bc2c80cd7d/4debc1cae9e247ac. 6 locations. Empty categories: missing_scans.
Shapes follow sanjiang-ml/payloads/*.example.json (schema 0.1). Read ACCEPTANCE.json first.

What the files are
- region_manifest.json: region, dates, grid, model version. No raster layers (available_layers is empty).
- index.json: one row per location; inspector/<id>.json: the inspector payload for that location.
- metrics/: E1 and, if present, E2 summaries. Every number is agreement with the 2017-2019 reference map.

Limitations the app must show
- Each location is one 20 m pixel from the evaluation sample, not a field.
- Locations are curated examples chosen reproducibly by category; they are not an accuracy sample.
- "Model score" is not a calibrated probability. Scores are full-season (through the last scan date).
- The state is a rule-based demonstration (margin 0.2, at least 7 of 9 scans), not validated;
  applicability (unsupported conditions) is not assessed.
- "Consistent" means agreement with the 2017-2019 map, not confirmed 2026 truth.
- evidence: dated 2026 Sentinel-2 chips (human image-quality checked) are in inspector `evidence`, with `evidence_gaps` for radar dates that have none; see EVIDENCE_MERGE.json. Chips are context for a human viewer, never validation and never 2026 truth. Pre-season chips are "Earlier optical context, before the NISAR series begins", not a simultaneous radar observation or a flooding measurement.
