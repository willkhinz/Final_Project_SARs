# MaskSAR Explorer

An interactive map of one growing season on the Sanjiang Plain in northeast China, read by radar. It uses eleven scans from NISAR, the NASA-ISRO radar satellite (June 23 to November 2, 2026), to show where fields flood, grow and are harvested, and what a crop-mapping model learned from them.

Built for the NASA International Space Apps Challenge 2026, "Dancing with the SARs". An independent project, not affiliated with or endorsed by NASA, ISRO or ESA.

**Live site: <https://masksar.web.app/>**

## What is in it

- **Learn the Map**: a guided scroll from the satellite in orbit, through the four data layers (colour, HH and HV radar, terrain), to what the radar sees on the ground.
- **Explore**: a live 3D map. Step through the eleven scans, see what changed since June, take a guided tour, and open the model's sample locations, the map check and a California comparison.
- **Results**: the machine-learning team's crop-mapping results for the Sanjiang Plain, with the caveats stated next to the numbers.

## Data

| Data | Source |
|---|---|
| Radar | NISAR L2 GCOV (HH and HV), from NASA and ISRO via the Alaska Satellite Facility DAAC. Track 139, frame 26. |
| Colour | Sentinel-2 L2A (EU Copernicus / ESA), cloud-masked mosaic. |
| Terrain | NASADEM, NASA JPL. |
| Basemap | Esri World Imagery. |
| Crop reference | A 2017 to 2019 crop map (Sanjiang) and USDA Cropland Data Layer 2025 (California). |

The first nine scans come from NISAR's provisional release; October 21 and November 2 come from its validated release, so small processing differences are possible. Radar shows that a surface changed, not why.

## Repository layout

```
packages/web/        the site (rspack build)
  src/               index.html, v3.css, v3.js, stage3d.js, img/, models/, data/
  scripts/           build checks and the newer data scripts
  scripts/pipeline/  the data pipeline that made the tiles and statistics (see its README)
packages/api/        a small server for the built site
firebase.json        hosting settings (site "masksar", folder dist/public)
.github/workflows/   deploy to Firebase Hosting on every push to main
```

`packages/web/src/README.md` describes the site's files, views and open questions in detail.

## Run it

Needs Node 24.

```bash
npm install
npm run build -w @gb-nisar/web     # builds into dist/public and checks every file the page needs
```

Serve `dist/public` with any static server (for example `python3 -m http.server -d dist/public 8000`) and open <http://localhost:8000/>.

`npm run dev -w @gb-nisar/web` rebuilds on every change.

## Deploying

Pushing to `main` builds the site and deploys it to Firebase Hosting (`.github/workflows/firebase-deploy.yml`).

## Licence

MIT. See `LICENSE`. NASA, ISRO, ESA, Esri and USDA data keep their own terms.
