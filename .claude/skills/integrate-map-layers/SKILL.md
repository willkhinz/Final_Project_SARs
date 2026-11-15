---
name: integrate-map-layers
description: Integrate an ML map-layer hand-off (XYZ tile sets + layers_manifest.json + SHA256SUMS, e.g. NASA_Space_Apps_2026 sanjiang-ml/app_layers/) into the web app's Explore "Map check" view - copy, verify checksums, check alignment against the radar, wire, label from the manifest. Use when a new or updated layer package arrives.
---

# Integrate map layers

1. Read the package `README.md` and `layers_manifest.json` first. Stop if `is_mock` is not false or a layer lacks provenance, meaning, a no-data rule or (for flags) the rule and threshold.
2. Copy tiles + `layers_manifest.json`, `index.json`, `README.md`, `SHA256SUMS` unchanged into `packages/web/src/data/sanjiang/ml_layers/`. Never copy results snippets over `ml/final_results.json`.
3. `cd packages/web/src/data/sanjiang/ml_layers && sha256sum -c --quiet SHA256SUMS` must pass, with no extra or missing tiles.
4. Alignment: `python3 -I packages/web/scripts/check_layer_alignment.py packages/web/src/data/sanjiang/ml_layers packages/web/src/data/sanjiang` (needs numpy, pillow, pyproj). Pass = edge-correlation peak at (0, 0) that falls off evenly on both sides in x and y, and a footprint of 0..5000 grid px. If it fails, do not ship; keep the current app.
5. Wiring lives in `v3.js` (`MC`, `loadMC`, `addMCLayers`, `syncMC`, `renderMC`, `mcLegend`). Layers come from the manifest's `layers[].files.tiles` via the `mctile://` protocol, which serves only tiles listed in `SHA256SUMS`. Add a tab label and legend colours for any new layer id (`MC_PAINT`, `mcLegend`).
6. Wording comes from the manifest: model family (e.g. "exploratory U-Net, not SegViT, E1 or E2"), "out-of-fold model scores, not a deployed model", scores not calibrated probabilities, flags rule-based and unvalidated, agreement with the 2017-2019 map rather than 2026 truth.
7. Test with Playwright on desktop and iPhone 13: layers turn on and off, tile requests return 200, layers hide when leaving the view, the other views are unchanged. Unpkg is blocked in the sandbox: route `maplibre-gl@6.18.0/dist/*` to a local `npm pack maplibre-gl@6.18.0`.
8. Flag anything publishing would expose (e.g. hand-check strata) to the user before merging. Merging to `main` deploys.
