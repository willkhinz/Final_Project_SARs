# Sanjiang ML map layers and results snippet for the app (2026-11-15)

Hand-off files for the app (`Final_Project_SARs`). Nothing here is loaded by any code in this repo. No model was
run to make them: the tiles are re-encodings of notebook 05's outputs.

| File | What it is |
|---|---|
| `rice_score_2026/{z}/{x}/{y}.webp` | Rice score, 390 XYZ tiles, 256 px lossless WebP, zoom 5-12 |
| `review_state_2026/{z}/{x}/{y}.webp` | Rule-based review state on old rice, 236 tiles, same scheme |
| `layers_manifest.json` | Provenance, meaning, coverage and interpretation for each layer |
| `index.json` | Tile scheme and bounds, same shape as the app's `change_tiles/index.json` |
| `SHA256SUMS` | Checksums of all 626 tiles |
| `final_results.c1_snippet.json` | C1 SegViT vs E1 numbers with ready display strings |

Read before use:
- The layers come from the exploratory U-Net, not from C1 SegViT or E1/E2.
- Scores are stitched out-of-fold model scores, not a deployed model: in the 66 labelled 10 km blocks, the score
  from the fold model that did not train on that block; in the other 34 blocks, the mean of all 5 fold models.
- Scores are not calibrated probabilities. Everything is agreement or disagreement with the 2017-2019 reference
  map, not validated 2026 land cover.
- The review threshold 0.2 is a fixed operating point, not tuned or validated; the manifest lists how the flagged
  share changes with the threshold.
- The tiles have not been viewed in the app. Check alignment against the radar scans before shipping.
- Publishing `review_state_2026` shows which of the 300 hand-check points are flagged; none are labelled yet.
- The app's own `ml/final_results.json` already carries the C1 numbers in a different schema. Do not overwrite it
  with the snippet; use the snippet only as a source of wording.
- Source GeoTIFFs (`rice_probability_2026.tif`, `rice_stopped_candidates.tif`) stay on the team Drive; their
  sha256 values are in the manifest.
