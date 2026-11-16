# MaskSAR Explorer (v3)

The site for the Sanjiang Plain, China: eleven NISAR radar scans from June 23 to November 2, 2026. It follows the team's Figma file "NISAR Application Design" and keeps everything from the earlier site (site-b). The Explore page uses the MapLibre map.

Live at <https://masksar.web.app/>.

The site lives at the root of `packages/web/src/`. The web package's build copies `src/` into `dist/public/`, which Firebase Hosting serves, so the site is at the root of the domain. This repository is the source; the old working copy (`sar-world/site-v3/` in NASA_Space_Apps_2026) no longer exists.

The page's scripts refer to their shared files as `../data/` and `../vendor/` (they were written one folder down). At the site root `../` resolves to the root itself, so those are the `data/` and `vendor/` folders beside `index.html`. The site does not load without them.

## Files

| File | What it is |
| --- | --- |
| `index.html` | All the markup: the landing page, Explore, Our Team, the menu sheet, the loading screen. |
| `v3.css` | All the styles. The colours, type and card style come from the Figma file. |
| `v3.js` | The live map, the page router and transitions, the story pages and pins, Explore, the charts. |
| `stage3d.js` | The three.js satellite and four-layer scene on the landing page. It is ported from site-b's `stage.js` and loads its textures from `img/` and the model from `models/`. Its HH and HV layers show the real channels: the Polarization page's `pol_hh_red.webp` and `pol_hv_green.webp`, which cover the same 100 km window. Behind the beam during the opening pass, and again when the four layers close ("Four layers. One map."), the sheet shows `pol_both.webp`, the HH and HV composite, shaded by the terrain. |
| `img/` | Pictures: the hero still, the HH, HV and combined polarization views, the aligned radar crop, and the pictures first made for site-b (the gallery's three views, the June vs October comparison, the camera view, the satellite scene's textures and its poster), and `og.jpg`, the 1200 × 630 picture shown when a link to the site is shared. |
| `models/nisar.glb` | The NISAR satellite model for the satellite scene. |

Shared files it reads:

- `vendor/`: three.js and its glTF loader.
- `data/sanjiang/`: `dates.json`, `changes.json`, `events.json`, `radar_scans/*.webp`, `change_masks/*.webp` and `change_tiles/`.

The change map on the map itself comes from `change_tiles/<date>/<z>/<x>/<y>.webp`: standard map tiles, zoom 5 to 12 (about 26 m a pixel at zoom 12), baked from the full-resolution radar tiles by `scripts/bake_change_tiles.py` with the same change rules as `scripts/bake_site_images.py`. The map fetches only the tiles on screen, so the change map stays sharp close up. The change readout reads the same zoom-12 tiles, so its label names exactly the colour under the pointer. The single 1280 px `change_masks` pictures (80 m a pixel) are used for the first scan and by the teammate map in `sar-world/index.html`. To rebake after the data changes, run `python3 scripts/bake_change_tiles.py` in the NASA_Space_Apps_2026 repository (about 40 seconds, needs the dated scan folders, which git ignores).

The Polarization page's three pictures (`img/pol_hh_red.webp`, `pol_hv_green.webp`, `pol_both.webp`) are the NISAR scan of August 10, 2026, baked by `scripts/bake_pol_images.py` in the NASA_Space_Apps_2026 repository. Each channel is shown in its composite colour, linear in dB over a stated range: HH from black at −18 dB through red to white at 0 dB, HV from black at −21 dB through green to white at −8 dB. The composite is red = HH, green = HV, blue = the HH/HV ratio (HH − HV, 0 to 15 dB). The cards show each range.

## Pages

There are three pages, chosen by the address hash:

| Address | Page |
| --- | --- |
| `#/` | Landing page (the scroll). |
| `#/explore` | Explore the map. `#/explore/tour` starts the guided tour. |
| `#/team` | Our Team. |

The landing page scrolls through these sections in order:

1. Hero over the live map.
2. Intro and stats.
3. The satellite scene (pinned, with a step rail).
4. "Camera needs a clear sky" statement.
5. "One place. Three readings." (a pinned sideways gallery).
6. **Learn the Map**: the three Figma story pages (The Sanjiang Plains, Synthetic Aperture Radar, Polarization). These are full-screen sticky sections, and each slides up over the last. `#/learn`, `#/learn/sar` and `#/learn/polarization` scroll to them.
7. June vs October comparison and the season chart.
8. "Fly it yourself".
9. Method.
10. Closing section and footer.

Explore has six views (Satellite, Radar, Change, Sample locations, Map check, California), a date slider with playback, a guided tour, 3D terrain, a top-down minimap and a full-screen button (key <kbd>F</kbd>; hidden in browsers that can't go full screen, such as Safari on iPhone). In Change view, a small label follows the pointer (or appears for a moment where you tap, on touch screens) and names the change class under it. With the keyboard, focus the map and pan with the arrow keys: a ring marks the map centre, the label names the change there, and screen readers hear it. The label reads the colour of the change-map tiles for the date on screen (about 26 m a pixel), so it describes exactly what the map shows at that spot. The totals in the panel come from `changes.json`. So does the panel's "Biggest jump" line, the largest rise between two scans in a row for the chosen class, which is also shaded on the panel's chart. The pin cards on The Sanjiang Plains page have the same line for their 6 km block, from `events.json`; it stands in for the Figma card's "Highest change in ..." line. In every view the panel at the top left ends above the dock and the minimap at any screen size (`fitCard` re-measures when either changes size); what does not fit scrolls inside it.

On The Sanjiang Plains page, hovering a pin (or focusing it with the keyboard) shows its card. Clicking or tapping the pin zooms the map in around it, keeping the pin where it is on screen, and shows the full-resolution radar or, for a change pin (the rice fields and the four change hotspots), the change map at the scan where it peaked. A second click, a click elsewhere or <kbd>Esc</kbd> zooms back out. All the pins are plain white. The pins and their card are fixed to the screen like the map, and the page clips them (`clip-path`), so they stay on their places while the page scrolls.

**Sample locations** (key <kbd>4</kbd>) shows real model output from the ML team's export package (`export_b51a2b4_20261114_234429_evidence_s2_evidence_0.2.0`: Pranil's export `export_b51a2b4_20261114_234429` with Naman's reviewed Sentinel-2 evidence merged in, from `sanjiang_evidence_b51a2b4_s2ev020.zip`, sha256 `b238c893…a8df33`; unpacked into `data/sanjiang/samples/` with its `README.md`, `ACCEPTANCE.json`, `EVIDENCE_MERGE.json`, `SHA256SUMS` and `GAPS_AND_REVIEW.md`; 4 pre-season and 46 in-season chips, 14 gaps over 60 location-dates). Six numbered points sit at the `lonlat` of each location in `index.json`, ringed by their rule-based state; the camera frames all six beside the panel. Clicking one (on the map or in the panel's list) flies to it and turns the panel into its inspector, filled from `inspector/<id>.json`: HH and HV brightness in dB over the ten scans (a missing value is a gap, never a zero; the June 23 scan is greyed as shown but not used by the model), the model score with its scale, the 2017 to 2019 map's label shown separately, the state, applicability and evidence, and `metrics/E1.json`'s headline macro-F1 on the overview. The wording is fixed by the ML team's build handoff and must stay: "Sample location (one 20 m pixel)", "Model score: 0.85 (not a calibrated probability)", "Full-season result, using scans through 21 Oct 2026" (shown on every date of the slider), "2017 to 2019 map: rice" (or maize or soy), "State: review (rule-based demonstration)", "Applicability: not assessed", "No dated optical evidence supplied", and "Agreement means agreement with the 2017 to 2019 map, not verified 2026 truth." The "No dated optical evidence supplied" line now only appears if an inspector has no evidence. Never call the score a probability or confidence, call a point a field, or add numbers that are not in those files. If any file says `is_mock` is not false, the panel shows a red development-data banner. When an inspector has Naman's Sentinel-2 evidence (`evidence`, `evidence_gaps`, `evidence_note`; schema in NASA_Space_Apps_2026 `sanjiang-ml/payloads/inspector.example.json` @ `fa7f72a`), the panel adds its chips (true/false colour toggle, date, days from the radar scan, clear fraction, image-quality review), pre-season chips kept apart as "Earlier optical context, before the NISAR series begins", and the radar dates with no clear pass. Before shipping a new export run `python3 packages/web/scripts/verify_samples.py` (ids, dates, assets, quality notes, gaps, checksums). To update, unpack a newer export over `data/sanjiang/samples/`. This view replaced the team's earlier Radar Map Auditor panel and its Probability and Disagree with Map views, whose figures were placeholders.

The landing page's **results** section ("Teach the season first. Then the crops.", after the season chart) shows the ML team's final numbers from their unreviewed technical report (analysis revision b012249), transcribed into `data/sanjiang/ml/final_results.json`: for 100, 1,000, 10,000 or all labelled pixels per crop, a range bar per model for how much higher the pretrained transformer scored (macro-F1, range across the three date encodings, filled where all three 95% block-bootstrap intervals clear zero), plus the full-label range, the missing-scan losses, the shuffled-label control (its metric is balanced accuracy, 0.5 = chance; macro-F1 under the control is 0.405 because it predicts the majority class everywhere, so the page says "balanced accuracy" and does not call 0.5 chance for macro-F1) and the SegViT (C1) result from `NASA_Space_Apps_2026/sanjiang-ml/results/c1/` (the `segvit` key). Keep its wording to the report's approved claims: agreement with the 2017 to 2019 map, not 2026 truth; no "first", no transfer or early-season claims; California is deferred from this submission, not evaluated. Full-budget wording is fixed: "At full label budget, the evaluated per-pixel models achieved similar reference-map agreement. SegViT scored higher under a protocol using spatial neighbourhoods and a larger training-label pool." SegViT's figures must carry the unequal-training-pool caveat and "no established full-budget pretraining benefit". Class labels are rice vs combined maize/soy (the audited temporal study); any separate three-class model or layer (e.g. the exploratory `segvit_3class`) needs its own provenance before it appears. If the report's numbers change, edit that JSON, not the page. In Explore's Sample locations view, the 56 10 km evaluation blocks (out-of-fold) are tinted by how often the headline model (E1, LightGBM) disagreed with the old map inside each, with the figures on hover. They come from the team's `E1_raw_doy.json` (kept in `data/sanjiang/ml/`), baked into `data/sanjiang/ml/E1_blocks.geojson` by `scripts/bake_block_agreement.py` in NASA_Space_Apps_2026. Block id = row ÷ 500 × 10 + column ÷ 500 on the export's grid, and the counts are [TP, FP, FN, TN] for rice; both were checked against the six sample locations and the file's own precision, recall and overall agreement.

**Map check** (key <kbd>5</kbd>) shows Naman's two ML map layers over the radar (60% opacity), one at a time: the rice score (0 to 100, white to dark green) and the rule-based review state on old rice (orange = review, blue-grey = old rice not flagged). They come from his hand-off in NASA_Space_Apps_2026 PR #20 (merge `7bc4838`, `sanjiang-ml/app_layers/`), copied unchanged into `data/sanjiang/ml_layers/` with its `layers_manifest.json`, `index.json`, `README.md` and `SHA256SUMS` (all 626 tiles verified). The tiles are XYZ, 256 px, zoom 5 to 12, the same grid and scheme as `change_tiles`; they reach the map through a `mctile://` protocol that serves only the tiles listed in `SHA256SUMS` (the export leaves out empty tiles) and a transparent pixel elsewhere, so the map makes no 404 requests. Alignment against the radar was checked before wiring: at zoom 12 the edge-correlation peak with the Aug 10 radar picture is at zero shift in both directions for both layers, and the layers' footprint sits on the 100 km grid (0 to 5000 grid pixels). Wording rules, all from the manifest: these are **exploratory U-Net** outputs (own folds that include the contract's frozen test blocks, whole-scene normalisation, all ten scans), **not SegViT, E1 or E2**; reported (not verified in this repository) stitched out-of-fold model scores, not a deployed model; a three-class U-Net (rice, dryland crop, non-crop) on all ten scans, so not the rice versus maize or soy study; scores are not calibrated probabilities; review flags are rule-based and unvalidated (0.2 is a fixed operating point); everything is agreement with the 2017 to 2019 map, not validated 2026 land cover. The C1 snippet that came with the hand-off (`final_results.c1_snippet.json`) is not copied: `ml/final_results.json` already has those numbers. If `layers_manifest.json` is missing or not real data, the view shows a message and no layer. The panel has a tab per layer, one line on what it is and its two headline numbers from the manifest. Rice score has a "Show scores from N up" slider that hides lower scores in the tiles themselves (the `mctile://` protocol decodes each tile and clears those pixels; the score is read back from the colour, which runs in a straight line from (247, 252, 245) at 0 to (0, 68, 27) at 100, one colour a score). Review flags has a bar chart of the manifest's threshold sensitivity (tap a cut-off to read its flagged share; the map itself only has the 0.2 flags) and a switch for the unflagged old rice. Both have a layer-strength slider over the radar. Pointing at the map (a tap on touch screens, the map centre with the arrow keys) shows the score or review state under it, read from the zoom-12 tile like Change view's readout. The provenance and fold notes sit under "About these layers".

**California** (key <kbd>6</kbd>) is a second region: the Sacramento Valley rice belt (Colusa and Glenn counties). It shows Pranil's California export (`ca_export_09add54f.zip`, code `09add54fe1d5d6d623473f4a802dd97c3ee61f96`, zip sha256 `2a484c48…6576163`): June 4 to October 26, 2026 NISAR radar (12 scans, track 34, frame 22, ascending, already in dB) at 7,473 sampled 20 m locations, each with its USDA CDL 2025 class as a historical reference label. The view flies to California and switches the camera limits to that 36 km grid; the Sanjiang date slider and minimap are hidden there, and every other view and the tour return to Sanjiang. Every location is a dot coloured by its CDL 2025 class; six numbered examples (rice, corn, tomatoes, fallow/idle, herbaceous wetlands, almonds) are chosen by a fixed rule: per class, the point with no missing scan whose sha256(id) is lowest (ids in `data/sacramento/SOURCE.json`). It works like Sample locations: there is no overview panel, and the panel stays shut until you click an example or any dot (a cream ring marks a chosen plain dot). That opens its inspector, with the point flown clear of the panel: the standing wording below as a callout, coordinates, the CDL 2025 class (code and year), the 2026 HH/HV curves (invalid scans are gaps, never zeros), the scan count and gaps, and a collapsible provenance block (period, source, reference, missing-data status, package and code revision). Clicking the same example again, a click elsewhere, <kbd>Esc</kbd> or a change of view shuts it. Wording that must stay: "June to October 2026 NISAR radar observations with historical USDA CDL 2025 reference labels. Reference labels are not independently verified 2026 crop ground truth." Never call a location a confirmed 2026 crop, a crop change or a map error, and show no California model predictions or performance numbers until reviewed wording arrives. The data come from `packages/web/scripts/build_ca_samples.py`, which turns the package's single `points.json` into `data/sacramento/points_index.json` (compact rows for the dots), `points/<block_2km>.json` (the original point objects, unchanged, one file per 2 km block, fetched only when a dot is opened) and `examples.json`, copies the provenance files into `package/`, and asserts the shards reassemble exactly into `points.json`. To update: `python3 -I packages/web/scripts/build_ca_samples.py <unzipped package> <zip>`.

, nearest date first. A quick drag along the date slider then uses short fades, so the picture keeps up. When you leave Explore, the scans more than two dates from the current one are dropped again. On Explore only the menu button stays at the top; the menu it opens has every page link. Switching views brings the panel and the legend in with a short rise while the map cross-fades. Clicking a hotspot dot in Change view opens its card beside the dot (the class and its peak in the dot's 6 km block), switches the panel to that class and the map to the scan where it peaked, and flies there; the card follows the dot. A click anywhere else, <kbd>Esc</kbd> or leaving Change view closes it. While on Explore the camera is held to the scene: the centre of the view stays over the 100 km data square, the zoom runs from a little wider than the opening view to close field level (14.5), and the tilt stops at 72°. On the landing page the camera is free.

There is one map, fixed behind every page. Pages move its camera rather than loading a new one. On the landing page, the hero, The Sanjiang Plains page and the closing section are see-through windows onto it. Everything between them is opaque, and the camera is switched while it is out of sight.

## What loads when

The first screen needs only the page, its styles and script, the hero still, the three small data files and the map. The rest waits:

- The story-page and gallery pictures (about 4 MB) load as they come near the screen (`loading="lazy"`).
- The satellite scene (three.js, the model and its textures, about 4 MB) loads a few seconds after the hero map is in, in idle time, or as soon as you scroll down.
- Explore's minimap picture and the scans for the slider load when Explore opens.

## Reduced motion

With the system's "reduce motion" setting on, transitions settle at once and nothing loops. The camera jumps instead of flying, and layers switch without fading. The hero camera doesn't drift, and the hero title only fades as you scroll, without moving. Story pages don't step back or round their corners, and numbers and the season chart appear at their final values. The satellite scene follows the scroll without easing.

## External services

The page loads these at runtime, so it needs a network connection:

- MapLibre GL 6.18.0 from unpkg.
- Google Fonts (League Spartan).
- Esri World Imagery.
- NASADEM elevation (NASA JPL, 1 arc-second, SRTM reprocessed), baked into terrain tiles under `data/sanjiang/dem/` by `packages/web/scripts/bake_nasadem.py` (`fetch`, then `tiles`; the landing page's `img/stage_relief.webp` is rebuilt from the same data with `bake_dem.py --source nasadem` in NASA_Space_Apps_2026); it replaced the Copernicus DEM and the Mapzen Terrarium tiles on AWS. Covers 131 to 135 E, 47 to 49 N, zooms 5 to 11; the map over-zooms past that.
- The regional radar tiles at `pmtiles.voided.systems`, used only for a pin's close-up on The Sanjiang Plains page (they cover far more ground than the scene, so they stay off elsewhere). This server often drops the first request; `v3.js` retries up to three times.

## Run it locally

```bash
npm run build && npm start
```

Then open <http://localhost:8365/>. Any static file server on `packages/web/src` works too, for example `python3 -m http.server 8766 --directory packages/web/src` and <http://localhost:8766/index.html>.

### Test switches

These are for checking the page in a background tab or browser pane, where browsers pause animation frames:

- `?timerframes`: animation frames run off a timer. It also exposes `window.__v3` (the map, the layer opacities, the current map window, `storyTop()`).
- `?timerframes&still`: also turns off CSS transitions, for layout screenshots.

They change nothing unless they are in the address.

## Deploy

Every push to `main` runs the "Deploy to Firebase Hosting" workflow (`.github/workflows/firebase-deploy.yml`): it builds the web package and publishes `dist/public` to the `masksar` site in the `ai-and-the-planet` project. Don't remove `data/`, `vendor/`, `img/` or `models/` from `src/`: the build only copies what is in `src/`, so the live site would lose its scans, charts and satellite scene. Old links under `/site-v3/` no longer resolve, since `firebase.json` has no redirect for them.

## Release and rollback

- **Live URL:** <https://masksar.web.app/> (Firebase Hosting site `masksar`, project `ai-and-the-planet`).
- **Old site:** `sar-world-2026.web.app` still exists (frozen at the last release, no longer deployed to). Delete it in the Firebase console when no shared links need it.
- **How a release happens:** merge to `main`. `.github/workflows/firebase-deploy.yml` runs `npm ci && npm run build` (Rspack build, then `scripts/check_dist.mjs`, which fails the build if `/data`, `/img` or `/models` drift from `src/`) and publishes `dist/public` to the live channel. There is no preview channel in the workflow, so QA before a merge is done on a local production build: `npm run build && python3 -m http.server 8768 --directory dist/public`, then the checks below against `http://localhost:8768/`.
- **Checks before and after a release:**
  - `node packages/web/scripts/qa_release.cjs <url>` drives a real browser (Playwright) on desktop and an iPhone 13 viewport: JSON endpoints are JSON, sampled tiles/scans/images/model decode, results panel wording, all six Sanjiang inspectors (location, chart values against the inspector JSON, dB axis, score wording, optical chips and gaps), Map check layers and wording, California's six examples and an injected missing scan, switching between regions, layout, console and network errors on the site's own host. It must end `N/N checks passed`. (`QA_VERBOSE=1` lists the passes.)
  - `python3 packages/web/scripts/verify_samples.py`, the SHA256SUMS in `data/sanjiang/samples/` and `data/sanjiang/ml_layers/`, `scripts/check_layer_alignment.py`, and `scripts/build_ca_samples.py` (a rebuild from the California zip must be byte-identical to `data/sacramento/`).
- **Previous working release (the rollback target for the 2026-11-15 wording release):** commit `0486567` (Eddy's merge, deploy run #55), which followed `00000ce` (run #54). The release that follows it is recorded below.
- **Deploy fails with HTTP 429 "exceeded the Hosting storage quota":** each release is about 150 MB and Hosting stores every retained release, so the free-tier cap (10 GB) fills after about 65 releases (it did on 2026-11-15: 77 versions, 10,673 MB). Fix: GitHub Actions, "Prune old Firebase Hosting releases", Run workflow. Run it once with `delete` = false (it lists per-site storage and what it would delete), then with `delete` = true. It never deletes a version any channel is serving, or the newest `keep` (default 5, minimum 3). Then re-run the failed deploy. Better long term: set the number of releases to keep per channel in the Firebase console (https://firebase.google.com/docs/hosting/manage-releases#release-storage-settings), or use the Blaze plan.
- **Rollback, fastest first (the console steps were not exercised from the build environment; step 1 only works while that release's version still exists, hence the 5 newest are kept):**
  1. GitHub: Actions, "Deploy to Firebase Hosting", open the run for the previous release commit (above), "Re-run all jobs". It rebuilds that commit and publishes it to live in about a minute.
  2. Firebase console: Hosting, site `masksar`, release history, "Rollback" on the previous release.
  3. Make it stick in git: on a branch, `git revert -m 1 <release merge commit>`, open a PR to `main`, merge. Until then any push to `main` redeploys `main` as it is.
  4. After any rollback run `node packages/web/scripts/qa_release.cjs https://masksar.web.app/`.
- **Release log** (newest last; the same entries, with verification, are in `coordination/will-log.md` in NASA_Space_Apps_2026):

| Release commit | What | Previous release |
| --- | --- | --- |
| `aa59380` (PR #9 merge), live 2026-11-15 15:06 PT | Shuffled-label wording (balanced accuracy), "0.5 is chance" removed, Map check provenance wording, Map check/California panel legibility, release QA script. First deploy attempts (run #56, attempts 1 and 2) failed with the Hosting storage 429 below; attempt 3 succeeded after the old versions were pruned. | `0486567` |

## Needs the team's input

- **River name.** The river pin says "most likely the Heilong Jiang (Amur)". Please confirm.
- **Team roster.** `TEAM` in `v3.js` is empty, so Our Team shows credits only. Add `{ name, role }` entries.
- **Late crop-growth hotspot.** One hotspot (`canopy_gain-1`) shows almost no change until October 21, then 4.9 km² at once, and is gone again by November 2. Its card says the cause is not established.
- **The November 2 scan.** Added on November 15 from NISAR's validated release (scans 1 to 9 are the provisional release, October 21 and November 2 the validated one). 57% of it is left out of the change sums because it differs from June over wide areas; the fields look washed out, probably frozen or snow-covered ground, which is not confirmed. Its radar picture comes from `scripts/bake_scan_image.py`; the map tiles, change tiles and statistics from the NASA_Space_Apps_2026 pipeline (`build_region.py sanjiang`, then `bake_change_tiles.py`). The ML results still cover the first ten scans.
