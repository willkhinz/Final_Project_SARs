# NISAR Explorer (v3)

The site for the Sanjiang Plain, China: ten NISAR radar scans from June 23 to October 21, 2026. It follows the team's Figma file "NISAR Application Design" and keeps everything from the earlier site (`../site-b/`). The Explore page uses the MapLibre map.

Live at <https://sar-world-2026.web.app/> (the site root redirects here, to `/site-v3/`).

In this repository the folder is `packages/web/src/site-v3/`. The web package's build copies `src/` into `dist/public/`, which the API server serves, so the site is at `/site-v3/`. `../site-b/` and `../vendor/` next to it hold only the files v3 uses. `../data/sanjiang/` is the data the web package already has. The copy that is deployed to Firebase lives in the NASA_Space_Apps_2026 repository (`sar-world/site-v3/`).

## Files

| File | What it is |
| --- | --- |
| `index.html` | All the markup: the landing page, Explore, Our Team, the menu sheet, the loading screen. |
| `v3.css` | All the styles. The colours, type and card style come from the Figma file. |
| `v3.js` | The live map, the page router and transitions, the story pages and pins, Explore, the charts. |
| `stage3d.js` | The three.js satellite and four-layer scene on the landing page. It is ported from site-b's `stage.js` and loads site-b's textures and model from `../site-b/`. |
| `img/` | Images baked for v3: the hero still, the HH, HV and combined polarization views, and the aligned radar crop. |

Shared files it reads from outside this folder:

- `../vendor/`: three.js and its glTF loader.
- `../site-b/img/` and `../site-b/models/nisar.glb`.
- `../data/sanjiang/`: `dates.json`, `changes.json`, `events.json`, `radar_scans/*.webp`, `change_masks/*.webp` and `change_tiles/`.

The change map on the map itself comes from `change_tiles/<date>/<z>/<x>/<y>.webp`: standard map tiles, zoom 5 to 12 (about 26 m a pixel at zoom 12), baked from the full-resolution radar tiles by `scripts/bake_change_tiles.py` with the same change rules as `scripts/bake_site_images.py`. The map fetches only the tiles on screen, so the change map stays sharp close up. The single 1280 px `change_masks` pictures (80 m a pixel) are still used by the change readout and by the teammate map in `sar-world/index.html`. To rebake after the data changes, run `python3 scripts/bake_change_tiles.py` in the NASA_Space_Apps_2026 repository (about 40 seconds, needs the dated scan folders, which git ignores).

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

Explore has three views (Satellite, Radar, Change), a date slider with playback, a guided tour, 3D terrain, a top-down minimap and a full-screen button (key <kbd>F</kbd>; hidden in browsers that can't go full screen, such as Safari on iPhone). In Change view, a small label follows the pointer (or appears for a moment where you tap, on touch screens) and names the change class under it. With the keyboard, focus the map and pan with the arrow keys: a ring marks the map centre, the label names the change there, and screen readers hear it. The label reads the colour of the change-map picture for the date on screen, so it describes what the map shows at that spot. The totals in the panel come from `changes.json`. So does the panel's "Biggest jump" line, the largest rise between two scans in a row for the chosen class, which is also shaded on the panel's chart. The pin cards on The Sanjiang Plains page have the same line for their 6 km block, from `events.json`; it stands in for the Figma card's "Highest change in ..." line.

Once you are on Explore, every scan of the layers on screen loads in the background, nearest date first. A quick drag along the date slider then uses short fades, so the picture keeps up. When you leave Explore, the scans more than two dates from the current one are dropped again.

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
- Google Fonts (Inter, Rowdies).
- Esri World Imagery.
- Mapzen Terrarium elevation tiles on AWS.
- The regional radar tiles at `pmtiles.voided.systems`. This server often drops the first request; `v3.js` retries up to three times.

## Run it locally

```bash
npm run build && npm start
```

Then open <http://localhost:8365/site-v3/index.html>. Any static file server on `packages/web/src` works too, for example `python3 -m http.server 8766 --directory packages/web/src` and <http://localhost:8766/site-v3/index.html>.

### Test switches

These are for checking the page in a background tab or browser pane, where browsers pause animation frames:

- `?timerframes`: animation frames run off a timer. It also exposes `window.__v3` (the map, the layer opacities, the current map window, `storyTop()`).
- `?timerframes&still`: also turns off CSS transitions, for layout screenshots.

They change nothing unless they are in the address.

## Deploy

Here, the site goes out with the rest of the web package (`vercel.json`). The Firebase copy is deployed from the NASA_Space_Apps_2026 repository:

```bash
cd NASA_Space_Apps_2026 && npx --yes firebase-tools@latest deploy --only hosting
```

That publishes the whole `sar-world/` folder as it is on disk, including other people's uncommitted files, so check `git status` there first.

## Needs the team's input

- **River name.** The river pin says "most likely the Heilong Jiang (Amur)". Please confirm.
- **Team roster.** `TEAM` in `v3.js` is empty, so Our Team shows credits only. Add `{ name, role }` entries.
- **Late crop-growth hotspot.** One hotspot (`canopy_gain-1`) shows almost no change until October 21, then 4.9 km² at once. Its card says the cause is not established.
- **Social preview image.** `og:image` is a relative path. Give it an absolute URL now that the site has a fixed address.
