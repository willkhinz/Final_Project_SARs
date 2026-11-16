# Data pipeline (how the radar data was made)

These Python scripts turn NISAR scans into everything under `packages/web/src/data/sanjiang/` and the pictures in `packages/web/src/img/`.
They were written in the team's `NASA_Space_Apps_2026` repository and are copied here so the site can be rebuilt from this repository alone.

They expect that repository's layout: a `sar-world/` folder holding `regions.json` (the Sanjiang entry has the track, frame, crop square and
tour text) and `sar-world/data/<region>/` for the baked tiles. Run them from a folder that has `scripts/` (these files) beside `sar-world/`.
The older, smaller copies in `packages/web/scripts/` (NASADEM, intro background, scan picture) work on the site's own `src/data` folder.

| Step | Script | What it makes |
|---|---|---|
| Find scans | `build_region.py <region> --steps list` | `granules.json` (searches NASA's CMR, no login) |
| Radar tiles | `build_region.py <region> --steps radar` | per-scan tile pyramids (needs an Earthdata token, see below) via `bake_tiles.py` |
| Terrain, colour | `bake_dem.py`, `bake_s2.py` | height tiles (NASADEM) and the Sentinel-2 true-colour mosaic |
| Change | `build_region.py <region> --steps change,events` | `changes.json`, correction maps, `events.json` (via `change_stats.py`, `find_events.py`) |
| Map tiles of change | `bake_change_tiles.py <date>` | `change_tiles/<date>/` |
| Pictures | `bake_site_images.py`, `bake_pol_images.py`, `bake_satellite.py` | landing-page images, polarization pictures, satellite model |
| Test-block tint | `bake_block_agreement.py` | the 56 ten-kilometre blocks shown in Sample locations |
| Scan picture | `../bake_scan_image.py <data_dir> <date>` | `radar_scans/<date>.webp` |

## Adding a new scan

1. `build_region.py sanjiang --steps list` finds the new granule.
2. `build_region.py sanjiang --steps radar --only YYYY-MM-DD --token-file ~/.earthdata_token` streams it and bakes its tiles.
3. `build_region.py sanjiang --steps change,events`, then `bake_change_tiles.py YYYY-MM-DD`.
4. `../bake_scan_image.py <data_dir> YYYY-MM-DD`, then copy `dates.json`, `changes.json`, `events.json`, `granules.json`, `radar_scans/` and `change_tiles/` into `packages/web/src/data/sanjiang/`.
5. Update the scan count and dates in the page text.

## Login

Downloading NISAR needs a free NASA Earthdata Login token (https://urs.earthdata.nasa.gov/profile, "Generate Token"). Put it in the
`EARTHDATA_TOKEN` environment variable or in a file passed with `--token-file`. It is never written anywhere by these scripts. Never commit it.

## Python packages

`numpy`, `scipy`, `Pillow`, `h5py`, `pyproj`, `rasterio`, `fsspec`, `requests`, `aiohttp`, `asf_search`, `tifffile`. `bake_satellite.py` also needs Blender's `bpy`.
