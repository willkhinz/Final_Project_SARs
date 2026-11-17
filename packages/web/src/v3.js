// MaskSAR Explorer v3.
// One live MapLibre map sits behind every page. Changing page does not load a new picture: the old page's text leaves,
// a radar sweep crosses the screen, the map camera flies to the new page's pose while its layers cross-fade, and the new
// page's text arrives. The landing page also carries the pinned three.js satellite scene (stage3d.js).

// Test aid: with ?timerframes in the address, animation frames run off a timer, so the page can be checked in a background tab
// (where browsers pause requestAnimationFrame). It changes nothing unless that word is in the address.

import * as ML from "maplibre-gl";

ML.setWorkerUrl("/maplibre-gl-worker.mjs");

import "./v3.css";

if (new URLSearchParams(location.search).has('timerframes')) {
  let id = 0; const live = new Map();
  window.requestAnimationFrame = (f) => { const k = ++id; live.set(k, setTimeout(() => { live.delete(k); f(performance.now()); }, 16)); return k; };
  window.cancelAnimationFrame = (k) => { clearTimeout(live.get(k)); live.delete(k); };
  if (new URLSearchParams(location.search).has('still')) document.head.insertAdjacentHTML('beforeend', '<style>*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: .001s !important; animation-delay: 0s !important; }</style>');      // &still: no CSS motion, for layout screenshots
}
const $ = (s, r = document) => r.querySelector(s), $$ =(s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeIO = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
// Our own eased scroll for the rail and in-page buttons: the browser's smooth scroll steps unevenly over several screens (and Safari's
// is the worst), while the 3D scene is following the scroll. One continuous glide, longer for longer trips; touching the page stops it.
let glideRaf = 0;
function glideTo(el, top, reduce) {
  cancelAnimationFrame(glideRaf);
  const from = el.scrollTop, dist = top - from; if (reduce || Math.abs(dist) < 2) { el.scrollTop = top; return Promise.resolve(); }
  const dur = Math.min(1900, 650 + Math.abs(dist) / el.clientHeight * 190), t0 = performance.now();
  return new Promise((done) => {
    const stop = () => { cancelAnimationFrame(glideRaf); cleanup(); done(); };
    const cleanup = () => ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((e) => el.removeEventListener(e, stop));
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((e) => el.addEventListener(e, stop, { passive: true }));
    const step = (now) => { const t = clamp((now - t0) / dur); el.scrollTop = from + dist * easeIO(t); if (t < 1) glideRaf = requestAnimationFrame(step); else { cleanup(); done(); } };
    glideRaf = requestAnimationFrame(step);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, TOUCH = matchMedia('(hover: none)').matches;
const body = document.body;
const DATA = new URL('/data/sanjiang/', import.meta.url).href;
const fmt = (d, year = true) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });

// ---------------------------------------------------------------- data
// The five change classes of scripts/change_stats.py, in the colours the change masks are painted with.
const CLS = [
  { k: 'water_loss', name: 'Paddy water → crop', c: '#bf5af2', why: 'HV rose from open-water level: rice and other crops grew up through flooded fields.' },
  { k: 'water_gain', name: 'Field → water / bare', c: '#4f86ff', why: 'HV dropped to water level: fields re-flooded, or freshly harvested and smooth.' },
  { k: 'flooded_forest', name: 'Paddy / wetland', c: '#0df2cc', why: 'HH rose: water standing under stems, in paddies and marsh.' },
  { k: 'canopy_gain', name: 'Crop growth', c: '#66ff40', why: 'HV rose: crop canopy building up.' },
  { k: 'canopy_loss', name: 'Harvest / bare', c: '#ff453a', why: 'HV fell: fields harvested or cleared.' },
];
let dates = ['2026-06-23', '2026-07-05', '2026-07-17', '2026-08-10', '2026-08-22', '2026-09-03', '2026-09-15', '2026-09-27', '2026-10-09', '2026-10-21', '2026-11-02'];
let cardOn = false;                                // Explore's top-left panel is open (a dot was clicked); see setCard()
let rows = [], thr = 3.5, hot = {};                // hot: events.json hotspots by id (km² changed inside a 6 km window, per scan)
const dayOf = (i) => Math.round((Date.parse(dates[i]) - Date.parse(dates[0])) / 864e5);
// The roster. Roles follow the team's own roles doc. Team members who are minors are not named on the site: they are credited
// together as the MaskSAR Team, with their roles combined.
const TEAM = [
  { name: 'Pranil', role: 'Machine Learning Lead', link: { href: 'https://scholar.google.com/citations?user=1Tgz85oAAAAJ&hl=en', text: 'Google Scholar profile' } },
  { name: 'MaskSAR Team', role: 'Machine Learning, Data, Full-Stack, UI & Platform Engineering'},
];

// ---------------------------------------------------------------- text preparation
function split(el) {                                // wrap every word of a title in a mask so it can rise into place
  const out = document.createDocumentFragment(), words = []; let wi = 0;
  for (const n of [...el.childNodes]) {
    if (n.nodeType !== 3) { out.append(n); continue; }
    for (const tok of n.nodeValue.split(/(\s+)/)) {
      if (!tok) continue; if (/^\s+$/.test(tok)) { out.append(' '); continue; }
      const w = document.createElement('span'), s = document.createElement('span'); w.className = 'w'; s.textContent = tok; s.style.setProperty('--wi', wi++); w.append(s); out.append(w); words.push(tok);
    }
  }
  el.setAttribute('aria-label', words.join(' ')); el.replaceChildren(out);
}
if (TOUCH) $$('[data-story="plains"] .sub').forEach((el) => { el.lastChild.nodeValue = 'Tap a pin to learn more'; });
$$('.split').forEach(split);
$$('.h-xl.rv, .h-md.rv').forEach((el) => { split(el); el.classList.add('rv-words'); });      // section headings rise word by word as they scroll in
$$('.page').forEach((pg) => { let i = 0; $$('[data-a]', pg).forEach((el) => { if (!el.closest('.story-page')) el.style.setProperty('--i', i++); }); });
$$('.story-page').forEach((ch) => $$('[data-a]', ch).forEach((el, i) => el.style.setProperty('--i', i)));
$$('.rv-group').forEach((g) => [...g.children].forEach((el, i) => el.style.setProperty('--i', i)));
$$('#sheet a').forEach((a, i) => a.style.setProperty('--i', i));

// ---------------------------------------------------------------- routes
const ROUTES = ['home', 'explore', 'team'], CH = ['plains', 'sar', 'polarization'];
const MODE_NAMES = ['satellite', 'radar', 'change', 'samples', 'check', 'california'];      // #/explore/<name> opens Explore on that view
const pages = Object.fromEntries($$('.page').map((p) => [p.dataset.route, p]));
const home = pages.home;
let cur = { route: null, story: null }, navReq = 0, tourT = 0;
let homeWin = null, inStories = false, ctaNear = false;      // which window onto the map the landing page is nearest: 'hero', 'plains' or 'cta'
function parse() {
  const [, r = '', c = ''] = location.hash.replace(/^#/, '').split('/');
  if (r === 'learn') return { route: 'home', story: CH.includes(c) ? c : 'plains' };      // Learn the Map lives in the landing page: its three story pages are full-screen sections there
  if (r === 'see') return { route: 'home', story: null, see: /^[a-z-]+$/.test(c) && document.getElementById(c)?.closest('#p-home') ? c : null };      // #/see/<block id>: a section of the landing page
  const route = ROUTES.includes(r) ? r : 'home', m = MODE_NAMES.indexOf(c);
  return { route, story: null, tour: route === 'explore' && c === 'tour', mode: route === 'explore' && m >= 0 ? m : null };
}
const seeTop = (id) => Math.max(0, $('#' + id).getBoundingClientRect().top - home.getBoundingClientRect().top + home.scrollTop - 70);      // a landing-page block, just below the nav bar
const focusBlock = (id) => { const el = $('#' + id); if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); };      // keyboard focus follows the jump (the skip link and the #/see links), so Tab carries on from there
function setProgress() { /* the thin white progress bar at the top of the page was removed; callers still pass (p, o) */ }

// ---------------------------------------------------------------- the map
// Image corners: the scan images are 1280 px squares covering 5120 px of the 20 m grid (the 5000 px scene plus padding), so
// the corners are those of the 102.4 km square (EPSG:32653, origin 308140 E 5362480 N), not of the 100 km scene itself.
const COORDS = [[132.408488, 48.386279], [133.791133, 48.409123], [133.812427, 47.488004], [132.454091, 47.465882]];
const BOUNDS = [[132.41, 47.49], [133.78, 48.41]], CENTER = [133.10, 47.95];
const CHANGE_BOUNDS = [132.408488, 47.487456, 133.780075, 48.408777];      // change_tiles/index.json: the 100 km data grid
const CA_BOUNDS = [-122.13132, 39.3357, -121.70767, 39.66391], CA_CENTER = [-121.92, 39.5];      // California: data/sacramento grid (EPSG:32610, 36 km square)
const RELIEF = 1.5;                                  // terrain height exaggeration: enough to read the hills, not so much that the photo smears down their sides
const MODE_LOOK = [
  { pm: 0, radar: 0, change: 0 },
  { pm: 0, radar: 0.95, change: 0 },      // the regional radar tiles stay off on Explore: they cover far more than the scene
  { pm: 0, radar: 0.35, change: 0.98 },
  { pm: 0, radar: 0.7, change: 0 },       // Sample locations: the radar, a little see-through so the fields under each point show
  { pm: 0, radar: 0.6, change: 0 },       // Map check: the radar under the ML layer, to judge alignment
  { pm: 0, radar: 0, change: 0 },         // California: the satellite photo under the sampled locations (no Sanjiang layers there)
];
const HANDLERS = ['scrollZoom', 'boxZoom', 'dragRotate', 'dragPan', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch'];
let map = null, flyUntil = 0, driftT = 0, is3D = true, mode = 1, dateIdx = dates.length - 1, dateReq = 0;
const look = { pm: 0, radar: 0, change: 0 }, shown = { radar: null, change: null };
let mapShownDone = () => {}; const mapShown = new Promise((r) => { mapShownDone = r; });      // resolves when the map has drawn its first picture, or cannot
const op = new Map(), fades = new Map(), dateLayers = new Map();

// The Sanjiang Plains page: a top-down view framed on the pins, below the title. The pins run further north to south than east to
// west, so on a landscape screen the map is turned a quarter turn (east at the top) and they spread across the page instead.
function plainsPose() {
  const wide = innerWidth > innerHeight, bearing = wide ? 90 : 0;
  const pad = wide ? { top: Math.round(innerHeight * 0.34), bottom: Math.round(innerHeight * 0.1), left: Math.round(innerWidth * 0.07), right: Math.round(innerWidth * 0.07) }
    : { top: Math.round(innerHeight * (innerWidth < 760 ? 0.25 : 0.31)), bottom: 40, left: 24, right: 24 };
  const lo = PINS.map((q) => q.at[0]), la = PINS.map((q) => q.at[1]), m = 0.03;
  const box = wide ? [[Math.min(...lo) - m, Math.min(...la) - m], [Math.max(...lo) + m, Math.max(...la) + m]] : BOUNDS;
  let c = null; try { c = map?.cameraForBounds(box, { padding: pad, bearing, pitch: 0 }); } catch { /* not ready */ }
  return c ? { center: c.center, zoom: c.zoom, pitch: 0, bearing } : { center: [133.10, 48.02], zoom: 8.5, pitch: 0, bearing };
}
function poseFor(route) {
  const small = innerWidth < 760;
  if (route === 'home') return { center: [133.06, 47.93], zoom: small ? 10.1 : 10.6, pitch: 81, bearing: -24 };
  if (route === 'explore' && mode === 5) return { center: CA_CENTER, zoom: small ? 9.7 : 10.6, pitch: is3D ? 40 : 0, bearing: 0 };      // California
  if (route === 'explore') return { center: CENTER, zoom: small ? 8.9 : 9.8, pitch: is3D ? 58 : 0, bearing: is3D ? 30 : 0 };
  return { center: CENTER, zoom: small ? 8.6 : 9.3, pitch: 42, bearing: -18 };
}
const lookFor = (route) => route === 'explore' ? MODE_LOOK[mode] : route === 'team' ? { pm: 0, radar: 0.75, change: 0 } : route === 'home' && homeWin === 'cta' ? { pm: 0, radar: 0.92, change: 0 } : MODE_LOOK[0];
const winPose = () => homeWin === 'plains' ? plainsPose() : poseFor('home');
function fly(pose, ms = 2300) {
  if (!map) return; flyUntil = performance.now() + ms + 200;
  if (reduced) map.jumpTo(pose); else map.flyTo({ ...pose, duration: ms, essential: true, curve: 1.1 });
}
function setInteractive(on) { if (map) HANDLERS.forEach((h) => map[h]?.[on ? 'enable' : 'disable']()); }
// Explore keeps the camera on the scene: the centre of the view stays over the 100 km data square (a little margin past it), the zoom
// runs from somewhat wider than the opening view down to close field level (the change tiles are about 26 m a pixel at zoom 12), and the
// tilt stops short of the horizon. Not maxBounds: that keeps the whole screen inside the box, which on a wide screen would force the zoom
// in past the opening view. The landing page's camera shots are not held to any of this.
const X_LIM = { w: CHANGE_BOUNDS[0] - 0.06, s: CHANGE_BOUNDS[1] - 0.04, e: CHANGE_BOUNDS[2] + 0.06, n: CHANGE_BOUNDS[3] + 0.04, maxZoom: 14.5, maxPitch: 72 };
const CA_LIM = { w: CA_BOUNDS[0] - 0.05, s: CA_BOUNDS[1] - 0.04, e: CA_BOUNDS[2] + 0.05, n: CA_BOUNDS[3] + 0.04, maxZoom: 15.5, maxPitch: 72 };
const xMinZoom = () => poseFor('explore').zoom - 2;      // room to frame all six sample locations beside the panel on a 1024 px screen
const xConstrain = (c, z) => { const L = mode === 5 ? CA_LIM : X_LIM; return { center: new ML.LngLat(clamp(c.lng, L.w, L.e), clamp(c.lat, L.s, L.n)), zoom: clamp(z, xMinZoom(), L.maxZoom) }; };
let limT = 0;
function setLimits(on, wait = 0) {                  // wait: until the camera has flown in from a landing-page shot, which may sit outside the limits
  clearTimeout(limT); if (!map?.setTransformConstrain) return;
  if (!on) { map.setTransformConstrain(null); map.setMaxPitch(85); return; }
  const apply = () => { if (cur.route === 'explore') { map.setTransformConstrain(xConstrain); map.setMaxPitch(X_LIM.maxPitch); } };
  if (wait) limT = setTimeout(apply, wait); else apply();
}
function syncTab() {                                // pins, hotspot dots and the map itself are reachable by keyboard only on the page that shows them
  $$('.hot').forEach((b) => { b.tabIndex = cur.route === 'explore' && mode === 2 ? 0 : -1; });
  $$('.smp').forEach((b) => { b.tabIndex = cur.route === 'explore' && mode === 3 ? 0 : -1; });
  syncBlocks();                                     // the 10 km evaluation-block (out-of-fold) layer shows only on Explore's Sample locations view
  syncMC();                                         // the map-check layers show only on Explore's Map check view
  syncCA();                                         // the California locations show only on Explore's California view
  const cv = map?.getCanvas(); if (cv) cv.tabIndex = cur.route === 'explore' ? 0 : -1;
}

function setOp(id, v) { op.set(id, v); if (map?.getLayer(id)) { map.setPaintProperty(id, 'raster-opacity', v); tileVis(id); } }
// change-map tile layers fetch tiles only while they are on screen or one date away from it: a hidden layer at opacity 0 would
// still fetch every tile in view, and nine of them at once starve the one you are looking at
const visNow = new Map();
const pmOn = () => (op.get('pm') || 0) > 0;      // the regional radar layer (only for a pin's close-up) fetches tiles only while it can be seen
function tileVis(id) {
  if (id === 'pm' && map?.getLayer('pm')) { const v = pmOn() ? 'visible' : 'none'; if (visNow.get(id) !== v) { visNow.set(id, v); map.setLayoutProperty(id, 'visibility', v); } return; }
  if (!id.startsWith('change-') || !map?.getLayer(id)) return; const i = dates.indexOf(id.slice(7)); if (i <= 0) return;
  const on = (op.get(id) || 0) > 0 || (look.change > 0 && Math.abs(i - dateIdx) <= 1), v = on ? 'visible' : 'none';
  if (visNow.get(id) !== v) { visNow.set(id, v); map.setLayoutProperty(id, 'visibility', v); }
}
function fadeTo(id, to, ms = 700) {                 // opacity tween for one layer; a newer call for the same layer takes over from where it is
  fades.get(id)?.(); const from = op.get(id) ?? 0;
  if (reduced || ms <= 0 || Math.abs(from - to) < 0.004) { setOp(id, to); return Promise.resolve(); }
  return new Promise((res) => {
    const t0 = performance.now(); let raf = 0, over = false;
    const finish = (land) => { if (over) return; over = true; cancelAnimationFrame(raf); clearTimeout(guard); if (fades.get(id) === cancel) fades.delete(id); if (land) setOp(id, to); res(); };
    const cancel = () => finish(false), guard = setTimeout(() => finish(true), ms + 500);      // the guard lands it if frames are paused (hidden tab)
    const step = (now) => { const t = clamp((now - t0) / ms); setOp(id, lerp(from, to, t * t * (3 - 2 * t))); if (t < 1) raf = requestAnimationFrame(step); else finish(true); };
    fades.set(id, cancel); raf = requestAnimationFrame(step);
  });
}
function ensure(kind, i) {                          // add the image layer for one scan (radar picture or change mask); resolves once its image is in
  const id = `${kind}-${dates[i]}`;
  if (!dateLayers.has(id)) dateLayers.set(id, new Promise((res) => {
    // the change map comes as full-resolution map tiles (scripts/bake_change_tiles.py, ~26 m a pixel at z12), so it stays sharp
    // close up; the first scan has no change, and the radar scans are single pictures
    const url = kind === 'radar' ? `${DATA}radar_scans/${dates[i]}.webp` : `${DATA}change_masks/${dates[i]}.webp`;
    map.addSource(id, kind === 'change' && i > 0
      ? { type: 'raster', tiles: [`${DATA}change_tiles/${dates[i]}/{z}/{x}/{y}.webp`], tileSize: 256, minzoom: 5, maxzoom: 12, bounds: CHANGE_BOUNDS }
      : { type: 'image', url, coordinates: COORDS });
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 } }, `${kind}-top`);
    op.set(id, 0); tileVis(id);
    const done = () => { map.off('sourcedata', on); clearTimeout(guard); res(id); };
    const on = (e) => { if (e.sourceId === id && map.isSourceLoaded(id)) done(); };
    const guard = setTimeout(done, 6000); map.on('sourcedata', on);
  }));
  return dateLayers.get(id);
}
async function swap(kind, i, ms) {                  // bring scan i of this kind to the current look's opacity, and everything else of this kind to 0
  const target = look[kind], id = `${kind}-${dates[i]}`;
  const others = () => [...dateLayers.keys()].filter((k) => k.startsWith(kind + '-') && k !== id && (op.get(k) || 0) > 0);
  if (target <= 0) { shown[kind] = null; await Promise.all([...dateLayers.keys()].filter((k) => k.startsWith(kind + '-')).map((k) => fadeTo(k, 0, ms))); return; }
  await ensure(kind, i); if (!map.getLayer(id)) return;
  if (shown[kind] === id) { others().forEach((k) => fadeTo(k, 0, ms)); return fadeTo(id, target, ms); }
  shown[kind] = id; map.moveLayer(id, `${kind}-top`);
  if (target > 0.6) {                               // near-opaque: the new scan fades in on top of the old one, then the old one goes. No dip through to the photo underneath.
    await fadeTo(id, target, ms); if (shown[kind] !== id) return;
    await Promise.all(others().map((k) => fadeTo(k, 0, 320)));
  } else {                                          // faint (the dimmed radar under the change mask): a straight cross-fade keeps the brightness level
    others().forEach((k) => fadeTo(k, 0, ms)); await fadeTo(id, target, ms);
  }
}
function evict() {                                  // keep the textures of the scans around the current one only (on Explore, all of them stay, so the slider never waits)
  if (cur.route === 'explore') return; const n = dates.length;
  for (const id of [...dateLayers.keys()]) {
    const i = dates.indexOf(id.slice(id.indexOf('-') + 1)), d = Math.min((i - dateIdx + n) % n, (dateIdx - i + n) % n);
    if (d > 2 && !(op.get(id) > 0) && !fades.has(id) && map.getLayer(id)) { map.removeLayer(id); map.removeSource(id); dateLayers.delete(id); op.delete(id); visNow.delete(id); }
  }
}
function applyLook(l, ms = 1000) {
  Object.assign(look, l); if (!map) return Promise.resolve();
  return Promise.all([fadeTo('pm', look.pm, ms), swap('radar', dateIdx, ms), swap('change', dateIdx, ms)]);
}
async function showDate(i, ms = 700) {              // step the map (and the Explore panel) to scan i
  dateIdx = i; renderExplore(); if (!map) return; dateLayers.forEach((_, id) => tileVis(id));
  const my = ++dateReq, jobs = [];
  if (look.radar > 0) jobs.push(ensure('radar', i));
  if (look.change > 0) jobs.push(ensure('change', i));
  await Promise.all(jobs); if (my !== dateReq) return;                     // a newer request overtook this one while the image loaded
  await Promise.all([swap('radar', i, ms), swap('change', i, ms)]);
  if (my === dateReq) evict();
}
// On Explore, load every scan of the layers on screen, nearest date first and one at a time, so dragging the slider never waits for a
// download. The scans are 1280 px squares (about 6.5 MB of texture each), so all eleven of a kind are fine to keep. The minimap's pictures
// are held as decoded images too, so its background swaps without a blank frame.
let preReq = 0; const miniImgs = new Map();
async function preloadScans() {
  if (!map || cur.route !== 'explore') return; const my = ++preReq, wait = flyUntil - performance.now();
  if (wait > 0) { await new Promise((r) => setTimeout(r, wait)); if (my !== preReq) return; }      // after the camera has arrived, so the flight stays smooth
  const order = [...dates.keys()].sort((a, b) => Math.abs(a - dateIdx) - Math.abs(b - dateIdx));
  for (const i of order) {
    if (!miniImgs.has(i)) { const im = new Image(); im.src = `${DATA}radar_scans/${dates[i]}.webp`; miniImgs.set(i, im); }
    for (const k of ['radar', 'change']) {
      if (my !== preReq || cur.route !== 'explore') return;
      if (look[k] > 0 && !dateLayers.has(`${k}-${dates[i]}`)) await ensure(k, i);
    }
  }
}

async function initMap() {
  try {
    const startHome = cur.route === 'home' && homeWin === 'hero' && !reduced, p0 = poseFor(cur.route);
    const m = new ML.Map({
      container: 'map', pixelRatio: Math.min(devicePixelRatio || 1, innerWidth < 760 ? 1.5 : 2), ...p0, ...(startHome ? { zoom: p0.zoom - 0.7, pitch: 66, bearing: p0.bearing - 14 } : {}), maxPitch: 85, maxTileCacheZoomLevels: 8, attributionControl: { compact: true },
      style: {
        version: 8,
        sources: {
          sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 18, attribution: 'Imagery: Esri World Imagery' },
          dem: { type: 'raster-dem', tiles: [`${DATA}dem/{z}/{x}/{y}.webp`], encoding: 'terrarium', tileSize: 256, minzoom: 5, maxzoom: 11, bounds: [131, 47, 135, 49], attribution: 'Elevation: NASADEM, NASA JPL' },      // NASADEM (NASA JPL, SRTM reprocessed, 30 m), baked into terrain tiles by scripts/bake_nasadem.py
          demHill: { type: 'raster-dem', tiles: [`${DATA}dem/{z}/{x}/{y}.webp`], encoding: 'terrarium', tileSize: 256, minzoom: 5, maxzoom: 11, bounds: [131, 47, 135, 49] },      // MapLibre wants the hillshade on its own source, not the 3D terrain's
          pm: { type: 'raster', url: 'https://pmtiles.voided.systems/tiles/nisar.json', tileSize: 512, attribution: 'Radar: NISAR L2 GCOV, NASA/ISRO' },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#1e1e1e' } },
          { id: 'sat', type: 'raster', source: 'sat' },
          { id: 'hill', type: 'hillshade', source: 'demHill', paint: { 'hillshade-exaggeration': 0.14, 'hillshade-shadow-color': 'rgba(0, 0, 0, .55)', 'hillshade-highlight-color': 'rgba(255, 255, 255, .25)', 'hillshade-accent-color': 'rgba(0, 0, 0, 0)' } },      // a light touch: the photo already has its own shading
          { id: 'pm', type: 'raster', source: 'pm', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 150 } },
          { id: 'radar-top', type: 'background', paint: { 'background-opacity': 0 } },        // anchors: scan layers are inserted below these
          { id: 'change-top', type: 'background', paint: { 'background-opacity': 0 } },
        ],
        sky: { 'sky-color': '#1e1e1e', 'horizon-color': '#7a6650', 'fog-color': '#4f463c', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.75, 'fog-ground-blend': 0.35, 'atmosphere-blend': 1 },       // teal glow at the horizon, blue haze over the far ground, as in the Figma hero
      },
    });
    let pmTries = 0;                                  // the regional radar tiles come from a small server that sometimes drops the first request: try again a few times
    m.on('error', (e) => {
      const msg = String(e?.error?.message || e); console.warn('map:', msg);
      if (!msg.includes('pmtiles.voided.systems/tiles/nisar.json') || pmTries >= 3) return;
      setTimeout(() => {
        try {
          if (m.getLayer('pm')) m.removeLayer('pm'); if (m.getSource('pm')) m.removeSource('pm');
          m.addSource('pm', { type: 'raster', url: `https://pmtiles.voided.systems/tiles/nisar.json?try=${pmTries}`, tileSize: 512, attribution: 'Radar: NISAR L2 GCOV, NASA/ISRO' });
          visNow.set('pm', pmOn() ? 'visible' : 'none'); m.addLayer({ id: 'pm', type: 'raster', source: 'pm', layout: { visibility: visNow.get('pm') }, paint: { 'raster-opacity': op.get('pm') || 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 150 } }, m.getStyle().layers.find((l) => l.id.startsWith('radar-')).id);      // under every scan picture, as before
        } catch (err) { console.warn('map: could not re-add the regional radar layer', err); }
      }, 2000 * ++pmTries);
    });
    // 'style.load', not 'load': MapLibre fires 'load' only once every source and every tile in view has arrived, so a single stalled
    // satellite or elevation tile, or a hanging request to the regional radar server, held the whole map back (the canvas stayed hidden
    // over the still image) for minutes. The style is all this code needs before it can add terrain and layers; tiles fill in as they come.
    await new Promise((res) => m.once('style.load', res));
    m.setTerrain({ source: 'dem', exaggeration: RELIEF });
    map = m; op.set('pm', 0); visNow.set('pm', 'none'); tileVis('pm');
    setInteractive(cur.route === 'explore'); eventsReady.then(addPins); initProbe();
    if (startHome) { driftT = 0; flyUntil = performance.now() + 4700; m.easeTo({ ...poseFor('home'), duration: 4500, easing: easeOut }); }
    else m.jumpTo(cur.route === 'home' ? winPose() : poseFor(cur.route));
    if (cur.route === 'explore') setLimits(true);
    applyLook(lookFor(cur.route), 1400).then(preloadScans);
    const ready =() => { body.classList.add('map-ready'); mapShownDone(); }; m.once('idle', ready); setTimeout(ready, 2600);
    // small or short screens: credits fold behind the (i), so they don't sit over Explore's tool row; also when a window shrinks to that
    const attrib = $('#map .maplibregl-ctrl-attrib'), small = () => innerWidth < 900 || innerHeight < 500;
    const foldAttrib = () => { if (attrib) { attrib.classList.remove('maplibregl-compact-show'); attrib.removeAttribute('open'); } };
    let wasSmall = small(); if (wasSmall) foldAttrib();
    addEventListener('resize', () => { const s = small(); if (s && !wasSmall) foldAttrib(); wasSmall = s; });
    // MapLibre only adds its compact classes (shown open) once the first source credits arrive, after this runs: fold that first opening too
    if (attrib) { const mo = new MutationObserver(() => { if (attrib.classList.contains('maplibregl-compact-show')) { mo.disconnect(); if (small()) foldAttrib(); } }); mo.observe(attrib, { attributes: true, attributeFilter: ['class'] }); setTimeout(() => mo.disconnect(), 20000); }
    if (attrib) {      // opening or closing the credits, or new credits arriving, changes their width: keep them clear of the dock
      new MutationObserver(() => fitAttrib()).observe(attrib, { attributes: true, attributeFilter: ['class', 'open'], childList: true, subtree: true, characterData: true });
      fitAttrib();
    }
    m.on('move', () => { placePins(); paintMini(); });
    placePins();
  } catch (e) { console.warn('live map unavailable, showing the still image instead', e); mapShownDone(); }
}
// the landing hero: the camera drifts slowly along the horizon, and sinks toward the plain as the page scrolls
let lastDrift = 0, driftN = false, ctaK = 0;
function drift(now) {
  requestAnimationFrame(drift);
  const dt = Math.min(0.05, (now - lastDrift) / 1000 || 0); lastDrift = now;
  if (!map || reduced || cur.route !== 'home' || now < flyUntil || document.hidden || homeWin === 'plains' || (ctaOn && !ctaNear)) return;
  const s = ctaOn ? 0 : home.scrollTop / innerHeight; if (s > 1.05) return;
  driftT += dt; if (innerWidth < 760 && (driftN = !driftN)) return;      // phones: move the camera on every other frame
  const p = poseFor('home'); ctaK += ((ctaOn ? 1 : 0) - ctaK) * (1 - Math.exp(-dt * 2.2));      // at the closing section the camera tips down a little, to show more ground than sky
  try { map.jumpTo({ center: p.center, bearing: p.bearing + Math.sin(driftT * 0.085) * 9, zoom: p.zoom + s * 0.5, pitch: p.pitch - s * 9 - ctaK * 9 }); }
  catch (e) { if (!driftOff) console.warn('hero camera drift switched off', e); driftOff = true; flyUntil = Infinity; }      // never let the drift break the page
}
let driftOff = false;
requestAnimationFrame(drift);

// ---------------------------------------------------------------- navigation chrome
function navState() {
  const at = cur.route === 'home' && inStories ? 'learn' : cur.route;      // over the story pages, "Learn the Map" is the current place
  $$('.links a').forEach((a) => { if (a.dataset.nav === at) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const a = $(`.links a[data-nav="${at}"]`), pill = $('.links .pill');
  if (a) { pill.style.left = `${a.offsetLeft - 14}px`; pill.style.width = `${a.offsetWidth + 28}px`; }
}
const sheet = $('#sheet'), menuBtn = $('#menuBtn'); let sheetT = 0;
function openSheet(on) {
  clearTimeout(sheetT); menuBtn.setAttribute('aria-expanded', on); menuBtn.setAttribute('aria-label', on ? 'Close menu' : 'Open menu');
  if (on) { sheet.hidden = false; requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('on'))); }
  else { sheet.classList.remove('on'); sheetT = setTimeout(() => { sheet.hidden = true; }, 360); }
}
menuBtn.addEventListener('click', () => openSheet(sheet.hidden));
sheet.addEventListener('click', () => openSheet(false));
function sweep() {
  if (reduced) return; const el = $('#sweep'); el.style.opacity = 1;
  const a = el.firstElementChild.animate([{ transform: 'translateX(-80vw) skewX(-9deg)' }, { transform: 'translateX(125vw) skewX(-9deg)' }], { duration: 1250, easing: 'cubic-bezier(.6,0,.2,1)' });
  a.onfinish = a.oncancel = () => { el.style.opacity = 0; };
}

// ---------------------------------------------------------------- the router
function enter(route, first) {
  body.dataset.route = route; setInteractive(route === 'explore'); syncTab(); fitAttrib();
  if (route === 'home') {
    driftT = 0; home.scrollTop = cur.story ? storyTop(cur.story) : cur.see ? seeTop(cur.see) : 0;
    setWin(winAt(home.scrollTop), false); onHomeScroll();      // the camera is moved below, by a flight
    // the satellite scene (three.js, the model, its textures: about 4 MB) waits until the hero map is in and its opening move has
    // settled, then loads in idle time; scrolling down starts it at once (onHomeScroll)
    if (first) mapShown.then(() => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(initStage, { timeout: 3000 }) : initStage()), 3500));
    else setTimeout(initStage, 300);
  } else { setProgress(0, 0); homeWin = null; inStories = false; body.classList.remove('scrolled', 'win-plains', 'in-stories'); }
  navState();
  if (map) { tileVis('pm'); if (!first) fly(route === 'home' ? winPose() : poseFor(route), route === 'explore' ? 2600 : 2200); applyLook(lookFor(route), 1200).then(preloadScans); if (route === 'explore') setLimits(true, first ? 0 : 2900); }
  if (route === 'explore') { renderExplore(); requestAnimationFrame(placeSeg); clearTimeout(tourT); if (cur.tour) tourT = setTimeout(() => { if (cur.route === 'explore' && tourI < 0) setTour(0); }, first ? 3500 : 3000); }      // #/explore/tour: the tour starts once the camera has arrived
  if (route === 'team') pages.team.scrollTop = 0;
  if (route !== 'home') ctaOn = false;
  syncStage();
}
function leave(route) {
  if (route === 'explore') { setLimits(false); clearTimeout(tourT); probeAt = null; shutCard(); preReq++; setTimeout(evict, 2500); setPlay(false); setHelp(false); if (tourI >= 0) setTour(-1); if (!is3D) set3D(true, false); }
  if (route === 'home') closePin(true, true);
}
async function onRoute() {      // also called directly when a link to the current address is clicked
  const next = parse(); openSheet(false);
  if (next.route === cur.route) {
    if (next.route === 'home') { cur.story = next.story; cur.see = next.see; if (next.see) { glideTo(home, seeTop(next.see), reduced); focusBlock(next.see); } else goStory(next.story); }
    if (next.mode != null && next.mode !== mode) setMode(next.mode);
    if (next.tour && tourI < 0) setTour(0); return;
  }
  if (next.mode != null) setMode(next.mode);      // before the route changes, so the camera and the layers are set for that view as Explore opens
  const my = ++navReq, prev = cur.route, first = !prev; cur = next;
  if (first) {
    pages[next.route].classList.add('active'); enter(next.route, true);
    await Promise.all([wait(650), Promise.race([Promise.all([document.fonts?.ready, mapShown]), wait(5000)])]);      // the loading screen stays until the fonts and the map are in
    if (cur.route === 'home' && (cur.story || cur.see)) { home.scrollTop = cur.story ? storyTop(cur.story) : seeTop(cur.see); onHomeScroll(); }      // fonts are in now, so the page has its final height
    body.classList.add('booted'); driftT = 0; await wait(reduced ? 0 : 380); if (my === navReq) { pages[cur.route].classList.add('shown'); glintRun(); } return;
  }
  leave(prev); $$('.page').forEach((p) => p.classList.remove('shown'));      // the old page's text leaves
  sweep(); await wait(reduced ? 0 : 400); if (my !== navReq) return;
  $$('.page').forEach((p) => p.classList.toggle('active', p === pages[next.route]));
  enter(next.route, false);                                                   // the camera flies, the layers cross-fade
  await wait(reduced ? 0 : 320); if (my !== navReq) return;
  pages[next.route].classList.add('shown'); glintRun();                       // the new page's text arrives
  pages[next.route].tabIndex = -1; pages[next.route].focus({ preventScroll: true });      // keyboard and screen readers continue from the new page
}
addEventListener('hashchange', onRoute);
$('.skip-link').addEventListener('click', (e) => { e.preventDefault(); location.hash = '#/see/question'; });      // a plain #question link (so tools know it as a skip link), sent through the router so it scrolls the landing page and moves focus
document.addEventListener('click', (e) => {          // a link to where the address already points (say "Learn the Map" twice): act on it anyway
  const a = e.target.closest?.('a[href^="#/"]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  if (a.getAttribute('href') === location.hash) { e.preventDefault(); onRoute(); }
});
// A story page's pictures are large (1250 px squares, three on the Polarization page) and load lazily and decode off the main thread. A
// jump by the story dots crosses a whole page in about half a second, so on a slower or memory-pressed device (which also drops the
// decoded pictures of a page while another covers it) the page arrived blank and its pictures popped in: a flicker, most of all between
// Synthetic Aperture Radar and Polarization. So the dots get the destination's pictures ready first: one not downloaded yet is fetched and
// decoded before the scroll starts (waiting a moment at most), and one already in is asked to decode at once, without holding the scroll.
function warmStory(id) {
  const pg = id && $(`[data-story="${id}"]`); if (!pg) return Promise.resolve();
  const waits = [];
  for (const im of $$('img', pg)) {
    const loaded = im.complete && im.naturalWidth > 0; im.loading = 'eager';
    const d = im.decode().catch(() => {}); if (!loaded) waits.push(d);
  }
  return waits.length ? Promise.race([Promise.all(waits), wait(450)]) : Promise.resolve();
}
async function goStory(id) {                        // within the landing page: to a story page, or (null) to the top
  const top = id ? storyTop(id) : 0;
  if (reduced || Math.abs(home.scrollTop - top) < home.clientHeight * 3.6) { await warmStory(id); glideTo(home, top, reduced); return; }      // near (say, from one story page to the next): scroll, so the pages visibly slide
  const cov = $('#cover'); cov.classList.add('on'); sweep(); await Promise.all([wait(300), warmStory(id)]);      // a long way: cover, jump, uncover, while the sweep crosses
  home.scrollTop = top; onHomeScroll(); await wait(80); cov.classList.remove('on');
}

// ---------------------------------------------------------------- HOME: scroll, reveals, numbers
const orbit = $('#orbit'), heroTitle = $('.hero-title'), beats = $$('.beat'), tagEls = $$('.tag'), hud = $('#hud'), stText = $('#statementText');
stText.innerHTML = stText.textContent.split(' ').map((w) => `<span>${w}</span>`).join(' '); const stWords = $$('span', stText);
function paintStatement() {                         // words light up as the paragraph crosses the screen
  const r = stText.getBoundingClientRect(), h = home.clientHeight; if (r.bottom < -200 || r.top > h + 200) return;
  const p = clamp((h * 0.86 - r.top) / (h * 0.5 + r.height)) * (stWords.length + 2);
  stWords.forEach((s, i) => { s.style.opacity = (0.16 + 0.84 * clamp(p - i)).toFixed(3); });
}
const RAIL = ['Orbit', 'Instrument', 'Colour', 'HH', 'HV', 'Terrain', 'Map'], rail = $('#rail');
rail.innerHTML = beats.map((b, i) => `<button aria-label="Go to step ${i + 1}: ${RAIL[i]}"><span>${RAIL[i]}</span></button>`).join('');
const railBtns = $$('button', rail); let railAt = -1;
railBtns.forEach((b, i) => b.addEventListener('click', () => { const p = clamp(Math.max(0, +beats[i].dataset.in) + 0.045); glideTo(home, orbit.offsetTop + p * (orbit.offsetHeight - home.clientHeight), reduced); }));
function setHud(i) { const n = dates.length, k = ((i % n) + n) % n; $('#hudScan').textContent = `Scan ${k + 1} of ${n}`; $('#hudDate').textContent = fmt(dates[k]); }
let stage = null, stageTried = false, homeTick = false, ctaOn = false;
const stories = $('#stories'), storyEls = $$('.story-page', stories), plainsEl = $('[data-story="plains"]');
const storyTop = (id) => { const a = $(`#s-${id}`); return a ? a.getBoundingClientRect().top - home.getBoundingClientRect().top + home.scrollTop : 0; };
// The landing page has three see-through windows onto the fixed map: the hero, the Sanjiang Plains page and the closing section.
// Everything between them is opaque, so the camera is switched while it is out of sight, at the midpoints.
function winAt(y) {
  const vh = home.clientHeight, pTop = storyTop('plains'), lTop = storyTop('polarization'), cTop = $('#cta').offsetTop;      // past the last story page, so jumping
  return y < pTop / 2 ? 'hero' : y < (lTop + cTop) / 2 ? 'plains' : 'cta';      // between story pages never reloads the map underneath
}
function setWin(w, cam = true) {
  const was = homeWin; homeWin = w; ctaOn = w === 'cta';
  body.classList.add('win-snap'); body.classList.toggle('win-plains', w === 'plains');
  requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('win-snap')));
  if (was === 'plains' && pinOpen >= 0) closePin(true, true);
  if (!cam || !map) return;
  map.stop(); flyUntil = 0;
  if (w === 'plains') { map.jumpTo(plainsPose()); placePins(); } else if (was === 'plains') map.jumpTo(poseFor('home'));
  applyLook(lookFor('home'), 700);
}
const STORY_NAMES = { plains: 'The Sanjiang Plains', sar: 'Synthetic Aperture Radar', polarization: 'Polarization' };
$('#storyDots').innerHTML = CH.map((id, i) => `<button data-go="${id}" data-label="0${i + 1} · ${STORY_NAMES[id]}" aria-label="Go to ${STORY_NAMES[id]}"></button>`).join('');
const storyDots = $$('#storyDots button'); let storyAt = -1;
$$('[data-go]').forEach((b) => b.addEventListener('click', () => goStory(b.dataset.go)));
const varCache = new WeakMap();
function setVar(el, k, v) {                         // write a CSS variable only when it changes, so a still page is not restyled every frame
  let m = varCache.get(el); if (!m) varCache.set(el, (m = {}));
  if (m[k] !== v) { m[k] = v; el.style.setProperty(k, v); }
}
function paintStories() {                           // the page underneath darkens and steps back as the next one slides over it
  const vh = home.clientHeight, r0 = stories.getBoundingClientRect(); if (r0.bottom < -40 || r0.top > vh + 40) return;
  const tops = storyEls.map((el) => el.getBoundingClientRect().top);      // every read first, then every write: one layout per frame
  let at = 0; tops.forEach((t, i) => { if (t <= vh * 0.5) at = i; });
  if (at !== storyAt) { storyAt = at; storyDots.forEach((b, i) => { if (i === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }); }
  storyEls.forEach((el, i) => {
    const top = tops[i], k = i + 1 < tops.length ? clamp(1 - tops[i + 1] / vh) : 0, moving = Math.abs(top) > 1 || (k > 0.005 && k < 0.995);
    if (moving !== el.classList.contains('moving')) el.classList.toggle('moving', moving);      // phones drop the cards' blur while this is on (see v3.css)
    setVar(el, '--shade', (k * 0.72).toFixed(3));
    if (el.classList.contains('see-through')) { setVar(el, '--fade', clamp(top / (vh * 0.55)).toFixed(3)); return; }
    if (reduced) return;
    setVar(el, '--sc', (1 - k * 0.06).toFixed(4)); setVar(el, '--rb', `${(k * 28).toFixed(1)}px`);
    setVar(el, '--rt', `${Math.max(k * 28, clamp(top / (vh * 0.3)) * 30).toFixed(1)}px`);
  });
}
const gal = $('#views'), galTrack = $('#galleryTrack'), galViews = $$('.view', galTrack);
function paintGallery() {                           // the section is pinned; the scroll carries the three pictures sideways
  if (innerWidth <= 900) { galTrack.style.removeProperty('--tx'); varCache.delete(galTrack); return; }
  const h = home.clientHeight, w = home.clientWidth, y = home.scrollTop - gal.offsetTop; if (y < -h || y > gal.offsetHeight) return;
  const q = clamp((clamp(y / Math.max(1, gal.offsetHeight - h)) - 0.05) / 0.87);
  if (!galGeo || galGeo.w !== w) {                  // the pictures' places in the track only change with the window size: measured once, not every frame
    const last = galViews[galViews.length - 1];
    galGeo = { w, end: last.offsetLeft + last.offsetWidth + galViews[0].offsetLeft, mids: galViews.map((v) => v.offsetLeft + v.offsetWidth / 2) };
  }
  const tx = -q * Math.max(0, galGeo.end - w); setVar(galTrack, '--tx', `${tx.toFixed(1)}px`);
  let best = 0, bd = 1e9;
  galViews.forEach((v, i) => { const c = galGeo.mids[i] + tx - w / 2, d = Math.abs(c); if (d < bd) { bd = d; best = i; } if (!reduced) setVar(v.firstElementChild.firstElementChild, '--px', `${((c / w) * -70).toFixed(1)}px`); });
  if (best !== galBest) { galBest = best; galViews.forEach((v, i) => v.classList.toggle('on', i === best)); $('#galleryN').textContent = `0${best + 1}`; }
  setVar($('#galleryFill'), '--g', q.toFixed(4));
}
let galGeo = null, galBest = -1;
addEventListener('resize', () => { galGeo = null; });
const orbitP = () => clamp((home.scrollTop - orbit.offsetTop) / Math.max(1, orbit.offsetHeight - home.clientHeight));
function paintBeats({ p, tags: pts, active }) {
  const side = innerWidth > 820 && innerWidth / innerHeight > 0.8;
  for (const b of beats) {
    const a = +b.dataset.in, z = +b.dataset.out, f = 0.022, o = smooth(a, a + f, p) * (1 - smooth(z - f, z, p)), off = ((1 - o) * (p < (a + z) / 2 ? 72 : -72)).toFixed(1);
    b.style.opacity = o.toFixed(3); b.style.visibility = o < 0.005 ? 'hidden' : 'visible'; b.style.filter = o > 0.995 ? 'none' : `blur(${((1 - o) * 10).toFixed(1)}px)`;
    b.style.transform = b.classList.contains('center') ? `translate(-50%, ${off}px)` : `translateY(calc(${side ? '-50%' : '0%'} + ${off}px))`;
  }
  hud.style.opacity = (1 - smooth(0.05, 0.085, p)).toFixed(3);
  let at = 0; beats.forEach((b, i) => { if (p >= +b.dataset.in - 0.012) at = i; });
  if (at !== railAt) { railAt = at; railBtns.forEach((b, i) => { b.classList.toggle('on', i === at); b.classList.toggle('done', i < at); if (i === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }); }
  if (pts) pts.forEach((t, i) => { const el = tagEls[i]; el.style.opacity = t.a.toFixed(3); el.style.transform = `translate(${Math.min(t.x, innerWidth - 150).toFixed(1)}px, ${t.y.toFixed(1)}px) translateY(-50%)`; el.classList.toggle('on', active[i] > 0.5); });
}
function syncStage() {
  if (!stage) return; const y = home.scrollTop, top = orbit.offsetTop, h = home.clientHeight;
  stage.setRunning(cur.route === 'home' && !document.hidden && y > top - h * 1.15 && y < top + orbit.offsetHeight + h * 0.15);
  stage.setHold(y < top - h * 0.6);                 // the satellite waits beyond the swath until the scene scrolls into view
}
async function initStage() {
  if (stageTried) return; stageTried = true;
  try {
    const { createStage } = await import('./stage3d.js?v=4');
    stage = createStage($('#scene3d'), { reduced, onFrame: paintBeats, onPass: setHud, onReady: () => orbit.classList.add('ready') });
    stage.setProgress(orbitP()); syncStage();
  } catch (e) { console.warn('3D scene unavailable, showing the still image', e); orbit.classList.add('no-webgl'); paintBeats({ p: orbitP() }); }
}
function onHomeScroll() {
  homeTick = false; if (cur.route !== 'home') return;
  const y = home.scrollTop, s = y / Math.max(1, home.clientHeight), max = Math.max(1, home.scrollHeight - home.clientHeight);
  if (!reduced) heroTitle.style.transform = `translateY(${(y * 0.34).toFixed(1)}px) scale(${(1 - Math.min(s, 1) * 0.08).toFixed(4)})`;      // reduced motion: it only fades
  heroTitle.style.opacity = (1 - smooth(0.2, 0.8, s)).toFixed(3);
  setProgress(y / max, y > 40 ? 1 : 0); body.classList.toggle('scrolled', y > 60);
  const w = winAt(y); if (w !== homeWin) setWin(w);      // the closing section shows the map by radar; the plains page, by satellite from straight above
  const vh = home.clientHeight, pTop = storyTop('plains'), ins = y >= pTop - 2 && y < pTop + stories.offsetHeight - vh;
  ctaNear = y > $('#cta').offsetTop - vh * 1.1;
  if (ins !== inStories) { inStories = ins; body.classList.toggle('in-stories', ins); navState(); }
  if (!stageTried && y > vh * 0.3) initStage();
  const p = orbitP(); stage?.setProgress(p); if (!stage) paintBeats({ p }); syncStage(); paintStatement(); paintGallery(); paintStories();
}
home.addEventListener('scroll', () => { if (!homeTick) { homeTick = true; requestAnimationFrame(onHomeScroll); } }, { passive: true });
document.addEventListener('visibilitychange', syncStage);
$$('[data-scroll-to]').forEach((b) => b.addEventListener('click', () => glideTo(home, $(b.dataset.scrollTo).offsetTop, reduced)));

function countUp(el) {
  const to = +el.dataset.count, node = [...el.childNodes].find((n) => n.nodeType === 3); if (!node || reduced) return;
  const t0 = performance.now(), run = (now) => { const t = clamp((now - t0) / 1500); node.nodeValue = Math.round(to * easeOut(t)); if (t < 1) requestAnimationFrame(run); };
  node.nodeValue = '0'; requestAnimationFrame(run);
}
const rvIO = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return; rvIO.unobserve(e.target); e.target.classList.add('in');
  const c = cmps.find((x) => e.target.contains(x.el)); if (c) { c.preset(); c.sweepIn(); }
  if (e.target.classList.contains('season')) playSeason();       // the June/October divider slides in when it scrolls into view
  setTimeout(() => $$('[data-count]', e.target).forEach(countUp), 150 + 90 * (+e.target.style.getPropertyValue('--i') || 0));
}), { root: home, threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
$$('.rv').forEach((el) => rvIO.observe(el));
$$('.stats li, .steps li').forEach((el) => el.classList.add('glow'));
if (!TOUCH) home.addEventListener('pointermove', (e) => { const g = e.target.closest?.('.glow'); if (!g) return; const r = g.getBoundingClientRect(); g.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(0)}px`); g.style.setProperty('--my', `${(e.clientY - r.top).toFixed(0)}px`); }, { passive: true });

// ---------------------------------------------------------------- HOME: the season chart
let sIdx = dates.length - 1, season = null;
function buildSeason() {
  const svg = $('#seasonChart'); if (!rows.length) return;
  const W = Math.max(300, Math.round(svg.clientWidth || 760)), H = Math.round(clamp(W * 0.5, 230, 380)), m = { l: 44, r: 16, t: 12, b: 30 };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const top = Math.ceil(Math.max(...rows.flatMap((r) => CLS.map((c) => r[c.k] || 0))) / 500) * 500, last = dayOf(dates.length - 1);
  const X = (i) => m.l + (W - m.l - m.r) * dayOf(i) / last, Y = (v) => H - m.b - (H - m.t - m.b) * Math.sqrt(Math.max(0, v) / top);
  const ticks = [0, 100, 500, 1000, 2000, 3000].filter((v) => v <= top), skip = W < 560;
  svg.innerHTML =
    ticks.map((v) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${m.l - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${v.toLocaleString('en-US')}</text>`).join('') +
    dates.map((d, i) => skip && i % 2 && i !== dates.length - 1 ? '' : `<text x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle'}">${fmt(d, false)}</text>`).join('') +
    `<line class="cursor" y1="${m.t}" y2="${H - m.b}"/>` +
    CLS.map((c) => `<path class="line" pathLength="1" stroke="${c.c}" d="${rows.map((r, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(r[c.k] || 0).toFixed(1)}`).join('')}"/>`).join('') +
    CLS.map((c) => `<circle class="dot" r="5.5" fill="${c.c}" data-k="${c.k}"/>`).join('');
  $('#seasonLegend').innerHTML = CLS.map((c) => `<li><i style="background:${c.c}"></i><span>${c.name}</span><b data-k="${c.k}"></b></li>`).join('');
  season = { X, Y }; renderSeason(sIdx);
}
function renderSeason(i) {
  sIdx = i; const r = $('#seasonRange'); r.max = dates.length - 1; r.value = i; r.style.setProperty('--p', `${(i / (dates.length - 1)) * 100}%`);
  $('#seasonDate').textContent = fmt(dates[i]); $('#seasonDays').textContent = i ? `${dayOf(i)} days after the first scan` : 'The first scan: the reference for all the others';
  if (!season) return; const x = season.X(i).toFixed(1), c = $('#seasonChart .cursor'); c.setAttribute('x1', x); c.setAttribute('x2', x);
  $$('#seasonChart .dot').forEach((d) => { d.setAttribute('cx', x); d.setAttribute('cy', season.Y(rows[i][d.dataset.k] || 0).toFixed(1)); });
  $$('#seasonLegend b').forEach((b) => { b.innerHTML = `${Math.round(rows[i][b.dataset.k] || 0).toLocaleString('en-US')}<small>km²</small>`; });
}
let seasonT = 0;
function playSeason() {                             // on arrival the chart steps through the eleven scans once
  if (reduced || !rows.length) return; let i = 0; renderSeason(0);
  const step = () => { if (i >= dates.length - 1) return; renderSeason(++i); seasonT = setTimeout(step, 280); }; seasonT = setTimeout(step, 900);
}
$('#seasonRange').addEventListener('input', (e) => { clearTimeout(seasonT); renderSeason(+e.target.value); });

// ---------------------------------------------------------------- LANDING: the ML team's final results
// data/sanjiang/ml/final_results.json is transcribed from the team's unreviewed technical report (analysis revision b012249):
// the pretrained transformer minus each other model, as a range across the three date encodings, per label budget, and how many
// of the three 95% block-bootstrap intervals clear zero. The chart draws exactly those numbers; the budget buttons switch columns.
let RES = null, resB = 0;
const RES_NOTE = [
  'At 100 labels per crop the honest size of the gain is the LightGBM and TempCNN rows. The bottom row overstates it: without pretraining, the same transformer is the weakest model at this budget.',
  'At 1,000 labels per crop the pretrained model beat both LightGBM setups in all 15 test-split and random-seed combinations, however the date was given.',
  'At 10,000 labels per crop the advantage has shrunk to a few thousandths.',
  'With every label, the models agree with the reference map about equally well: no difference is clearly above zero, and all nine score between 0.856 and 0.859.',
];
const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(3);
const sg4 = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(4);
function renderRes() {
  const sv = $('#resChart'); if (!RES || !sv) return; const pd = RES.paired_differences, rows = pd.rows;
  const W = Math.round(sv.clientWidth) || 700, narrow = W < 560, RH = narrow ? 70 : 50, top = 6, H = top + rows.length * RH + 30;      // narrow: name, value, then the bar, each on its own line
  const L = narrow ? 8 : Math.min(260, W * 0.26), R = narrow ? 12 : 250, lo = -0.01, hi = 0.06, X = (v) => L + (W - L - R) * (v - lo) / (hi - lo);      // wide: names left, values in their own column right
  if (!sv.dataset.built) {
    let g = '';
    for (let v = -0.01; v <= 0.0601; v += 0.01) g += `<line class="grid${Math.abs(v) < 1e-9 ? ' zero' : ''}" data-v="${v.toFixed(2)}"/><text class="ax" data-v="${v.toFixed(2)}" text-anchor="middle">${v === 0 ? '0' : sgn(v).replace(/0$/, '')}</text>`;
    rows.forEach((r, i) => { g += `<text class="nm" data-i="${i}">${esc(r.name)}</text><rect class="rng" data-i="${i}" rx="7"/><text class="val" data-i="${i}" text-anchor="end"></text>`; });
    sv.innerHTML = g; sv.dataset.built = '1';
  }
  sv.setAttribute('viewBox', `0 0 ${W} ${H}`); sv.style.height = `${H}px`;
  $$('line.grid', sv).forEach((l) => { const x = X(+l.dataset.v).toFixed(1); l.setAttribute('x1', x); l.setAttribute('x2', x); l.setAttribute('y1', top); l.setAttribute('y2', H - 24); });
  $$('text.ax', sv).forEach((t) => { t.setAttribute('x', X(+t.dataset.v).toFixed(1)); t.setAttribute('y', H - 6); t.style.display = narrow && Math.round(+t.dataset.v * 100) % 2 ? 'none' : ''; });
  rows.forEach((r, i) => {
    const [a, b, n] = r.cells[resB], y = top + i * RH, by = narrow ? y + 44 : y + (RH - 16) / 2;
    const nm = $(`text.nm[data-i="${i}"]`, sv); nm.setAttribute('x', 0); nm.setAttribute('y', narrow ? y + 16 : by + 12);
    const rc = $(`rect.rng[data-i="${i}"]`, sv), x0 = X(Math.min(a, b)), x1 = X(Math.max(a, b)), w = Math.max(x1 - x0, 6);
    rc.setAttribute('x', (x0 - (w - (x1 - x0)) / 2).toFixed(1)); rc.setAttribute('width', w.toFixed(1)); rc.setAttribute('y', by); rc.setAttribute('height', 16);
    rc.classList.toggle('solid', n === 3);
    const vt = $(`text.val[data-i="${i}"]`, sv); vt.setAttribute('x', narrow ? 0 : W); vt.setAttribute('text-anchor', narrow ? 'start' : 'end'); vt.setAttribute('y', narrow ? y + 34 : by + 12);
    vt.textContent = `${sgn(a)} to ${sgn(b)} · ${n} of 3 above zero`;
  });
  $('#resNote').textContent = RES_NOTE[resB] || '';
  $$('#resSeg button').forEach((x, k) => { x.classList.toggle('on', k === resB); x.setAttribute('aria-pressed', k === resB); });
}
function buildRes() {
  const pd = RES.paired_differences, lab = ['100 labels', '1,000', '10,000', 'All labels'];
  $('#resSeg').innerHTML = pd.budgets.map((b, k) => `<button aria-pressed="${k === resB}"${k === resB ? ' class="on"' : ''} aria-label="${b === 'Full' ? 'every label' : b + ' labelled pixels per crop'}">${lab[k] || b}</button>`).join('');
  $$('#resSeg button').forEach((b, k) => b.addEventListener('click', () => { resB = k; renderRes(); }));
  const ms = RES.missing_scans, f = RES.full_labels_range, sv = RES.segvit;
  // each headline number sits with what it is compared with and what it does not show, so no figure reads as overall accuracy on its own
  $('#resStats').innerHTML = [
    [`${f[0].toFixed(3)} to ${f[1].toFixed(3)}`, `Agreement score (macro-F1) of all ${RES.full_labels_models} models that judge each pixel on its own, trained with every label.`,
      'Each other: with every label, no model is clearly ahead.', 'Agreement with the 2017 to 2019 map, not accuracy against verified 2026 ground truth or mapped rice area.'],
    [`${sgn(ms.transformers[1])} to ${sgn(ms.transformers[0])}`, 'Change in score for the transformer models when 2 or 3 of the 9 scans are missing.',
      `LightGBM, a standard model, lost ${Math.abs(ms.lightgbm[1]).toFixed(3)} to ${Math.abs(ms.lightgbm[0]).toFixed(3)} with the same scans missing.`, 'Full-season models, not retrained for the gaps, in this one season.'],
    [RES.shuffled_label_control.toFixed(3), 'Balanced accuracy of models trained on randomly shuffled labels.',
      'Chance, which is 0.500: the checks found no sign that the labels leaked into the answers.', 'It rules out one kind of error; it does not show the models are right in 2026.'],
    [RES.within_block_shuffle.toFixed(3), 'Score when labels are shuffled only within each 10 km block.',
      `${f[0].toFixed(3)} to ${f[1].toFixed(3)} with the real labels.`, `Most blocks are nearly one crop (${RES.pure_blocks[0]} of ${RES.pure_blocks[1]} are over 90%), so part of any model’s skill is knowing which areas grow rice.`],
    ...(sv ? [[sv.pretrained.toFixed(3), 'Agreement score (macro-F1) of SegViT, the one model that also looks at neighbouring pixels (3 training runs).',
      `LightGBM on the same test pixels: SegViT is ${sgn(sv.minus_e1[0])} ahead (95% range ${sgn(sv.minus_e1[1])} to ${sgn(sv.minus_e1[2])}). SegViT pretrained minus trained from scratch: ${sg4(sv.pretrain_minus_scratch[0])} (${sg4(sv.pretrain_minus_scratch[1])} to ${sg4(sv.pretrain_minus_scratch[2])}), so no clear pretraining benefit.`,
      `Not like for like: SegViT sees neighbouring pixels and trains on every labelled pixel of its training blocks, not the shared sample of ${sv.shared_sample_px.toLocaleString('en-US')} pixels per crop per block, so its lead cannot be put down to either. It is not overall accuracy, mapped rice area or verified 2026 truth.`]] : []),
  ].map(([n, t, vs, but]) => `<li class="rv"><b>${n}</b><p>${t}</p><p class="vs"><span>Compared with</span>${vs}</p><p class="but"><span>Keep in mind</span>${but}</p></li>`).join('');
  $$('#resStats .rv').forEach((el, k) => { el.style.setProperty('--i', k); rvIO.observe(el); glintIO?.observe(el); });
  renderRes();
}
fetch(DATA + 'ml/final_results.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { if (d.is_mock !== false) return; RES = d; buildRes(); })
  .catch((e) => { console.warn('final results unavailable', e); $('#results')?.setAttribute('hidden', ''); });

// ---------------------------------------------------------------- LEARN THE MAP: the story pages, the pins, drag-to-compare
const card = $('#pinCard');
let pinOpen = -1, pinZoomed = -1, pinT = 0, pinZoomT = 0;
// Positions come from the scene grid (events.json, EPSG:32653). Figures are from changes.json / events.json.
const PINS = [
  { at: [133.2861, 47.8663], bearing: 24, cls: 'water_loss', hot: 'water_loss-3', title: 'Rice fields', meta: 'Paddy water → crop · 28.9 km² of this block by Sep 27',
    body: 'In June these paddies are flooded and the radar reads them as open water. By September 27 rice has grown up through the water on 28.9 km² of this 6 by 6 km block. The HV return climbs with it, and the change map marks the fields violet.' },
  { at: [133.6727, 47.7915], bearing: -32, title: 'Honghe wetland reserve', meta: 'Natural marsh, never drained',
    body: 'A piece of the marsh that covered the plain before it was drained for farming. There is no field grid and there are no straight canals. On the radar it stands out as one dark, unbroken patch among the checkerboard of fields, and it stays that way through the season.' },
  { at: [133.1139, 48.0113], bearing: 58, title: 'Forested hills', meta: 'The only real relief in the scene',
    body: 'Low hills that were never ploughed. Trunks and branches scatter the radar in every direction, so the forest stays bright green in the HV channel while the fields around it come and go. The whole scene spans only about 340 m of elevation.' },
  { at: [133.0143, 48.3282], bearing: 12, cls: 'water_gain', hot: 'water_gain-1', title: 'Fields back to water', meta: 'Change hotspot · Field → water / bare',
    body: 'Here the HV return dropped to open-water level: fields that were flooded again, or harvested and left smooth. The area swings from scan to scan instead of building up steadily.' },
  { at: [133.5834, 48.3574], bearing: -20, cls: 'canopy_loss', hot: 'canopy_loss-2', title: 'Harvest and bare ground', meta: 'Change hotspot · Harvest / bare',
    body: 'HV fell here as fields were cut or cleared. It is a small class: a few square kilometres inside this block in every scan after the first.' },
  { at: [132.8198, 47.8747], bearing: 40, cls: 'flooded_forest', hot: 'flooded_forest-1', title: 'Water under the stems', meta: 'Change hotspot · Paddy / wetland',
    body: 'HH rose: the pulse bounces off standing water, then off the stems above it, straight back to the satellite. A camera cannot see water under a canopy. Radar can.' },
  { at: [132.7613, 47.5439], bearing: -44, cls: 'canopy_gain', hot: 'canopy_gain-1', title: 'A late rise in HV', meta: 'Change hotspot · Crop growth',
    body: 'The crop-growth class marks ground where HV rose. Almost nothing registers here until October 21, when 4.9 km² crosses the threshold at once, and it is gone again by the next scan, November 2. We have not established why.' },
  { at: [133.0048, 48.0599], bearing: -12, title: 'The river', meta: 'Open water · most likely the Heilong Jiang (Amur)',
    body: 'Smooth water reflects the radar pulse away from the satellite, so the channel reads black in both HH and HV. In the camera image the same water is brown with silt. Black on the radar map nearly always means open water.' },
];
function addPins() {
  // change hotspots for the Explore map. events.json gives metres from the scene centre; the 100 km scene's corners turn that into degrees.
  const C = [[132.408488, 48.386279], [133.758709, 48.408777], [133.780075, 47.509260], [132.453048, 47.487456]], mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  Object.values(hot).forEach((h) => {
    const cls = CLS.find((c) => c.k === h.cls); if (!cls) return; const u = (h.x + 50000) / 100000, v = (h.z + 50000) / 100000, at = mix(mix(C[0], C[1], u), mix(C[3], C[2], u), v);
    const b = document.createElement('button'); b.className = 'hot'; b.style.setProperty('--c', cls.c); b.setAttribute('aria-label', `${cls.name}: show this hotspot`);
    b.addEventListener('click', (e) => { e.stopPropagation(); openHot(h, cls, b, at); });
    const wrap = document.createElement('div'); wrap.className = 'hot-wrap'; wrap.append(b);      // MapLibre writes transform and opacity on the marker element itself, so the dot is a child
    new ML.Marker({ element: wrap }).setLngLat(at).addTo(map);
  });
  syncTab();
}
function buildPins() {                            // the pins live in the plains page, so they stack with it and show only through it; placePins() lays them over the map
  PINS.forEach((p, i) => {
    const wrap = document.createElement('div'); wrap.className = 'pin-pos'; p.pos = wrap;
    wrap.innerHTML = `<button class="pin" style="--i:${i}" aria-label="${p.title}"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 44s14-12.6 14-24a14 14 0 1 0-28 0c0 11.4 14 24 14 24z"/><circle cx="24" cy="20" r="5"/></svg></button>`;
    const b = wrap.firstElementChild; p.el = b;
    // hover (or keyboard focus) shows the card; a click or tap zooms the map in around the pin, and a second click zooms back out.
    // While the map is zoomed in, hovering other pins leaves it alone.
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'touch' || pinZoomed >= 0) return; openPin(i); });
    b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'touch' || pinZoomed >= 0) return; clearTimeout(pinT); pinT = setTimeout(() => closePin(), 260); });
    let tap = false; b.addEventListener('pointerdown', (e) => { tap = e.pointerType === 'touch'; });
    b.addEventListener('focus', () => { if (!tap && pinZoomed < 0) openPin(i); }); b.addEventListener('blur', () => { if (!tap && pinZoomed < 0) closePin(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation(); if (pinZoomed === i) { closePin(); return; }
      openPin(i); zoomPin(i);
    });
    $('#pins').append(wrap);
  });
}
// The pins and the card are fixed to the screen, as the map is (see v3.css), so they only move when the map does: scrolling the page
// never needs to touch them.
function placePins() {
  if (!map || homeWin !== 'plains' || cur.route !== 'home') return;
  PINS.forEach((p) => { const pt = map.project(p.at); p.pos.style.transform = `translate(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px)`; });
  if (pinOpen >= 0) placeCard();
}
function placeCard() {                              // in screen pixels, within the plains page as it stands at the top of the screen
  const p = PINS[pinOpen]; if (!p || !map) return;
  const pt = map.project(p.at), x0 = pt.x, y0 = pt.y, W = plainsEl.clientWidth, H = plainsEl.clientHeight, w = card.offsetWidth, h = card.offsetHeight;
  if (W < 700) { card.style.left = `${(W - w) / 2}px`; card.style.top = `${H - h - 20}px`; return; }
  let x = x0 + 36; if (x + w > W - 16) x = x0 - 36 - w;
  card.style.left = `${clamp(x, 16, W - w - 16)}px`; card.style.top = `${clamp(y0 - 70, 96, H - h - 24)}px`;
}
function openPin(i) {
  clearTimeout(pinT); pinOpen = i; const p = PINS[i];
  $('h3', card).textContent = p.title; $('.meta', card).innerHTML = p.meta.split(' · ').map((t) => `<span>${t}</span>`).join(''); $('.body', card).textContent = p.body;
  const ser = hot[p.hot]?.series, c = CLS.find((x) => x.k === (p.cls || 'water_loss')).c;
  if (ser) {
    const sv = $('#pinSpark'); if (!sv.firstChild) sv.innerHTML = '<g/>';      // an empty chart is display:none (.pin-spark:empty), so give it something before measuring
    const W = Math.round(sv.clientWidth) || 300, H = Math.round(sv.clientHeight) || 54, B = H - 1; sv.setAttribute('viewBox', `0 0 ${W} ${H}`);      // in the chart's own pixels, not stretched
    const v = ser.map((s) => s.km2), max = Math.max(1, ...v), n = v.length - 1, X = (k) => 5 + (W - 10) * k / n, Y = (x) => (H - 5) - (H - 12) * x / max, line = v.map((x, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(x).toFixed(1)}`).join(''), pk = v.indexOf(Math.max(...v));
    let j = 1; for (let k = 2; k <= n; k++) if (v[k] - v[k - 1] > v[j] - v[j - 1]) j = k;      // the Figma card's "Highest change in ..." line: the biggest rise between two scans in a row
    const jump = v[j] - v[j - 1];
    if (jump >= 0.5) $('.meta', card).insertAdjacentHTML('beforeend', `<span class="jump">Biggest jump ${fmt(ser[j - 1].date, false)} → ${fmt(ser[j].date, false)}, +${jump.toFixed(1)} km²</span>`);
    const band = jump >= 0.5 ? `<rect class="peak" fill="${c}" x="${X(j - 1).toFixed(1)}" width="${(X(j) - X(j - 1)).toFixed(1)}" y="0" height="${B}" rx="4"/>` : '';
    sv.innerHTML = `${band}<path class="area" fill="${c}" d="${line}L${X(n).toFixed(1)} ${B}L${X(0).toFixed(1)} ${B}Z"/><path stroke="${c}" d="${line}"/>`;
    $('#pinSparkCap').textContent = `km² changed in the 6 km block around the pin, ${fmt(dates[0], false)} to ${fmt(dates[n], false)}. Most: ${v[pk].toFixed(1)} km² on ${fmt(ser[pk].date, false)}.`;
  } else $('#pinSpark').innerHTML = '';
  $('.hint', card).textContent = `${TOUCH ? 'Tap' : 'Click'} the pin to zoom in on ${p.cls ? 'the change map, at the scan where it peaked' : 'the full-resolution radar'}.`;
  PINS.forEach((q, k) => q.el?.classList.toggle('on', k === i)); placeCard(); card.classList.add('on');
}
// The zoomed view is the plains view scaled about the pin, so the pin stays where it is on screen (the plains camera looks straight
// down, so this is exact): the pointer stays on it and the card stays beside it. Close up it shows the full-resolution layers: the
// regional radar tiles, or the change-map tiles for a change pin, rather than the 80 m overview pictures.
function pinZoomPose(p) {
  const b = plainsPose(), z = Math.min(b.zoom + 3, 12), k = 2 ** (b.zoom - z), P = ML.MercatorCoordinate.fromLngLat(p.at), C = ML.MercatorCoordinate.fromLngLat(b.center);
  return { center: new ML.MercatorCoordinate(P.x + (C.x - P.x) * k, P.y + (C.y - P.y) * k).toLngLat(), zoom: z, pitch: 0, bearing: b.bearing };
}
function zoomPin(i) {
  if (!map || pinOpen !== i || homeWin !== 'plains' || cur.route !== 'home') return;
  pinZoomed = i; $('.hint', card).textContent = `${TOUCH ? 'Tap' : 'Click'} the pin again, or press Esc, to zoom back out.`; const p = PINS[i]; fly(pinZoomPose(p), 1500);
  if (p.cls) { const ser = hot[p.hot]?.series, at = ser ? dates.indexOf(ser[ser.map((s) => s.km2).indexOf(Math.max(...ser.map((s) => s.km2)))].date) : -1; if (at > 0) dateIdx = at; applyLook({ pm: 0.35, radar: 0, change: 0.98 }, 900); }
  else applyLook({ pm: 0.95, radar: 0, change: 0 }, 900);
}
function closePin(force, still = false) {
  clearTimeout(pinZoomT); const was = pinZoomed >= 0; pinZoomed = -1; pinOpen = -1;
  card.classList.remove('on'); PINS.forEach((q) => q.el?.classList.remove('on'));
  if (was && !still && cur.route === 'home' && homeWin === 'plains') { fly(plainsPose(), 1300); applyLook(lookFor('home'), 900); }      // back to the whole plain
}
document.addEventListener('click', (e) => { if (pinOpen >= 0 && (TOUCH || pinZoomed >= 0) && !e.target.closest('.pin, #pinCard')) closePin(); });      // a click elsewhere zooms back out
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pinZoomed >= 0) closePin(); });

const cmps = $$('.cmp').map((el) => {
  const rest = {}; for (const k of ['x', 'y']) { const v = parseFloat(el.style.getPropertyValue('--' + k)); if (!Number.isNaN(v)) rest[k] = v; }
  const bars = Object.fromEntries($$('.bar', el).map((b) => [b.dataset.bar, b])), val = { ...rest }; let stop = null;
  const raw = (k, v) => { val[k] = v; el.style.setProperty('--' + k, `${v.toFixed(2)}%`); el.parentElement.style.setProperty('--' + k, `${v.toFixed(2)}%`); bars[k].setAttribute('aria-valuenow', Math.round(v)); };
  const set = (k, v) => raw(k, 'y' in rest ? (k === 'x' ? clamp(v, 4, val.y - 8) : clamp(v, val.x + 8, 96)) : clamp(v, 4, 96));
  const preset = () => { stop?.(); raw('x', 'y' in rest ? 86 : 96); if ('y' in rest) raw('y', 96); };
  const sweepIn = () => {                           // on arrival the dividers slide in from the right and settle where the design puts them
    stop?.(); if (reduced) { for (const k in rest) raw(k, rest[k]); return; }
    const from = { ...val }, t0 = performance.now(); let raf = 0, dead = false;
    const step = (now) => { if (dead) return; const t = clamp((now - t0 - 200) / 1500), e = easeOut(t); for (const k of ['y', 'x']) if (k in rest) raw(k, lerp(from[k], rest[k], e)); if (t < 1) raf = requestAnimationFrame(step); };
    stop = () => { dead = true; cancelAnimationFrame(raf); stop = null; }; raf = requestAnimationFrame(step);
  };
  let drag = null;
  const at = (e) => { const r = el.getBoundingClientRect(); return (e.clientX - r.left) / r.width * 100; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return; const hit = e.target.closest('.bar'); if (e.pointerType === 'touch' && !hit) return; stop?.(); const v = at(e);
    drag = hit ? hit.dataset.bar : Object.keys(rest).sort((a, b) => Math.abs(val[a] - v) - Math.abs(val[b] - v))[0];
    bars[drag].classList.add('drag'); el.setPointerCapture(e.pointerId); set(drag, v); e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => { if (drag) set(drag, at(e)); });
  const end = () => { if (drag) bars[drag].classList.remove('drag'); drag = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  for (const k in bars) bars[k].addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -2, ArrowRight: 2, Home: -100, End: 100 }[e.key]; if (d === undefined) return;
    e.preventDefault(); e.stopPropagation(); stop?.(); set(k, val[k] + d * (e.shiftKey ? 5 : 1));
  });
  return { el, preset, sweepIn };
});

buildPins();
storyEls.forEach((el) => cmps.find((c) => el.contains(c.el))?.preset());      // dividers wait at the right edge until their page arrives
const storyIO = new IntersectionObserver((es) => es.forEach((e) => {      // a story page arrives: title rises, cards and pins come in, dividers sweep to their places
  if (!e.isIntersecting || e.target.classList.contains('in')) return; e.target.classList.add('in'); glintRun();
  cmps.find((c) => e.target.contains(c.el))?.sweepIn(); if (e.target === plainsEl) placePins();
}), { root: home, threshold: 0.5 });
storyEls.forEach((el) => storyIO.observe(el));

// ---------------------------------------------------------------- EXPLORE
let xCls = 'water_loss', playing = false, playT = 0, kmNow = 0, kmRaf = 0;
const LEGENDS = [
  [['#3f6a2a', 'crops'], ['#8a7a54', 'bare / harvested'], ['#1c3a24', 'wetland / forest'], ['#7a6242', 'river']],
  [['#5ac040', 'crops and forest (HV strong)'], ['#c8e8a0', 'flooded paddies (HH bright)'], ['#3a2466', 'bare fields'], ['#000', 'open water']],
  CLS.map((c) => [c.c, c.name]),
  [['#5ad1a0', 'State: consistent'], ['#f5b546', 'State: review'], ['#9aa4b2', 'State: insufficient evidence'], ['transparent', 'Rule-based demonstration'], ['linear-gradient(90deg, rgba(255, 77, 109, .08), #ff4d6d)', '10 km evaluation block (out-of-fold): deeper means the model disagreed more with the 2017 to 2019 map']],
];
$('#xClasses').innerHTML = CLS.map((c) => `<button data-k="${c.k}" aria-pressed="false"><i style="background:${c.c}"></i>${c.name}</button>`).join('');
$$('#xClasses button').forEach((b) => b.addEventListener('click', () => { xCls = b.dataset.k; renderExplore(); }));
function tweenKm(to) {
  cancelAnimationFrame(kmRaf); const el = $('#xKm'), from = kmNow, t0 = performance.now();
  if (reduced) { kmNow = to; el.textContent = Math.round(to).toLocaleString('en-US'); return; }
  const run = (now) => { const t = clamp((now - t0) / 500); kmNow = lerp(from, to, easeOut(t)); el.textContent = Math.round(kmNow).toLocaleString('en-US'); if (t < 1) kmRaf = requestAnimationFrame(run); };
  kmRaf = requestAnimationFrame(run);
}
function renderExplore() {
  const d = dates[dateIdx], n = dates.length - 1, t = $('#xTime'), cardEl = $('#xCard'), first = fmt(dates[0], false);
  t.max = n; t.value = dateIdx; t.style.setProperty('--p', `${(dateIdx / n) * 100}%`);
  $('#xDateLbl').textContent = fmt(d); cardEl.dataset.mode = mode; body.classList.toggle('x-change', mode === 2); body.classList.toggle('x-samples', mode === 3); body.classList.toggle('x-mapcheck', mode === 4); body.classList.toggle('x-ca', mode === 5); syncRegion(); syncTab(); syncBlocks();
  if (mode !== 3 && mode !== 4 && mode !== 5) $('#xInsp').replaceChildren();
  fitCard();

  if (cur.route === 'explore') { const u = `url(${DATA}radar_scans/${d}.webp)`, mi = $('#xMiniImg'); if (mi.dataset.u !== u) { mi.dataset.u = u; mi.style.backgroundImage = u; } }      // not downloaded until Explore is open
  paintMini();
  $$('#xModes button').forEach((b) => { const on = +b.dataset.mode === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $('#xLegend').innerHTML = (mode === 4 ? mcLegend() : mode === 5 ? caLegend() : LEGENDS[mode]).map(([c, name]) => `<span><i style="background:${c}"${c === 'transparent' ? ' hidden' : ''}></i>${name}</span>`).join('');
  if (tourI >= 0) {
    const s = TOUR[tourI]; $('#xTitle').textContent = s.title; $('#xMeta').textContent = mode === 2 ? `Change map · ${fmt(d, false)} compared with ${first}` : `Radar · scan of ${fmt(d)}`; $('#xBody').textContent = s.text;
    $('#xTourN').textContent = `Stop ${tourI + 1} of ${TOUR.length}`; $('#xTourPrev').disabled = tourI === 0; $('#xTourNext').textContent = tourI === TOUR.length - 1 ? 'Finish' : 'Next stop';
  } else if (mode === 0) {
    $('#xTitle').textContent = 'The Sanjiang Plain'; $('#xMeta').textContent = 'Satellite photograph · Esri World Imagery';
    $('#xBody').textContent = 'What a camera sees: the field grid, the river, the forested hills. Switch to Radar to see the same ground the way NISAR does, on any of the eleven scan dates.';
  } else if (mode === 1) {
    $('#xTitle').textContent = 'What the radar shows'; $('#xMeta').textContent = `NISAR scan of ${fmt(d)} · scan ${dateIdx + 1} of ${dates.length}`;
    $('#xBody').textContent = 'Every field returns the radar differently. Leafy crops and forest are green, where HV is strong. Bare or harvested fields are purple. Flooded paddies are pale and bright, where HH is strong. Open water is black.';
  } else if (mode === 3) {
    renderSamples();
  } else if (mode === 4) {
    renderMC();
  } else if (mode === 5) {
    renderCA();
  } else {
    const c = CLS.find((x) => x.k === xCls), vals = rows.map((r) => r[xCls] || 0), max = Math.max(1, ...vals);
    $('#xTitle').textContent = c.name; $('#xMeta').textContent = dateIdx ? `${fmt(d, false)} compared with ${first}, ${dayOf(dateIdx)} days apart · changes over ${thr} dB` : `${first} is the first scan, the reference. Step forward to see what changed.`;
    $('#xBody').textContent = c.why; $('#xDate').textContent = fmt(d, false); tweenKm(vals[dateIdx] || 0);
    $$('#xClasses button').forEach((b) => { const on = b.dataset.k === xCls; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    // drawn in the chart's own pixels (it used to be a 300 x 54 box stretched to the card, which flattened the line and squashed the dot)
    const sv = $('#xSpark'), W = Math.round(sv.clientWidth) || 300, H = Math.round(sv.clientHeight) || 54, B = H - 1;
    sv.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const X = (i) => 7 + (W - 14) * i / n, Y = (v) => (H - 6) - (H - 14) * v / max, line = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
    let pk = 1; for (let i = 2; i <= n; i++) if (vals[i] - vals[i - 1] > vals[pk] - vals[pk - 1]) pk = i;      // the biggest rise between two scans in a row
    const jump = Math.round((vals[pk] || 0) - (vals[pk - 1] || 0));
    $('#xPeak').innerHTML = jump > 0 ? `<i style="background:${c.c}"></i><span>Biggest jump <b>${fmt(dates[pk - 1], false)} → ${fmt(dates[pk], false)}</b>, +${jump.toLocaleString('en-US')} km²</span>` : '';
    const band = jump > 0 ? `<rect class="peak" fill="${c.c}" x="${X(pk - 1).toFixed(1)}" width="${(X(pk) - X(pk - 1)).toFixed(1)}" y="0" height="${B}" rx="4"/>` : '';
    sv.innerHTML = vals.length ? `${band}<path class="area" fill="${c.c}" d="${line}L${X(n).toFixed(1)} ${B}L${X(0).toFixed(1)} ${B}Z"/><path stroke="${c.c}" d="${line}"/><circle r="5" fill="${c.c}" cx="${X(dateIdx).toFixed(1)}" cy="${Y(vals[dateIdx]).toFixed(1)}"/>` : '';
  }
}
// ---------------------------------------------------------------- EXPLORE: sample locations (real model output)
// The ML team's export (data/sanjiang/samples, unpacked from export_b51a2b4_20261114_234429.tgz; see its README.md): six sample
// locations, each one 20 m pixel of the model's evaluation set, drawn at random (fixed seed) per kind of result, not hand-picked. Every
// figure on the panel is read from those files: the HH and HV season, the model score, the 2017 to 2019 map's label and the rule-based
// state. The wording follows the build handoff exactly: "Model score" (never probability or confidence), "Sample location (one 20 m
// pixel)", the full-season note on every date, and agreement meaning agreement with the old map, not 2026 truth. Nothing here is
// invented: if the files fail to load, the panel says so, and files marked is_mock get a visible development banner.
const SMP = { idx: null, man: null, e1: null, insp: new Map(), sel: null, els: new Map(), mock: false, err: null };
const SMP_CAT = { agree_rice: 'Map and model agree: rice', agree_dryland: 'Map and model agree: maize or soy', review_map_rice_model_dryland: 'Map says rice, model says maize or soy', review_map_dryland_model_rice: 'Map says maize or soy, model says rice', low_margin: 'Score close to the middle', mixed_block: 'In a mixed block' };
const SMP_STATE = { consistent: 'consistent', review: 'review', insufficient_evidence: 'insufficient evidence' };
const SMP_REASON = { model_disagrees_with_reference: 'the model disagrees with the 2017 to 2019 map', model_agrees_with_reference: 'the model agrees with the 2017 to 2019 map', low_score_margin: 'the score is within 0.2 of the middle (0.5)', low_margin: 'the score is within 0.2 of the middle (0.5)', too_few_scans: 'fewer than 7 usable scans' };
const refName = (l) => (/rice/i.test(l || '') && !/maize|soy|dry/i.test(l || '') ? 'rice' : 'maize or soy');
const dmy = (iso) => { const t = new Date(iso + 'T00:00:00Z'); return `${t.getUTCDate()} ${t.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${t.getUTCFullYear()}`; };
const esc = (x) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let smpReady = null;
function loadSamples() {
  if (smpReady) return smpReady;
  const get = (f) => fetch(`${DATA}samples/${f}`).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); });
  smpReady = Promise.all([get('index.json'), get('region_manifest.json'), get('metrics/E1.json').catch(() => null)]).then(async ([idx, man, e1]) => {
    SMP.idx = idx.locations || []; SMP.man = man; SMP.e1 = e1; SMP.mock = man.is_mock !== false || (e1 != null && e1.is_mock !== false);
    renderExplore(); await mapShown; addSampleMarkers(); addBlocks(); if (cur.route === 'explore' && mode === 3 && !SMP.sel) fitSamples();
  }).catch((e) => { SMP.err = String(e.message || e); console.warn('sample locations unavailable', e); renderExplore(); });
  return smpReady;
}
function addSampleMarkers() {
  if (!map || !ML || SMP.els.size || !SMP.idx) return;
  SMP.idx.forEach((s, k) => {
    const b = document.createElement('button'); b.className = 'smp'; b.dataset.state = s.state; b.textContent = k + 1; b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `Sample location ${k + 1}, ${SMP_CAT[s.fixture] || s.fixture}: show its radar season and model score`);
    b.addEventListener('click', (e) => { e.stopPropagation(); if (SMP.sel === s.id) shutCard(); else openSample(s.id, true); });
    const wrap = document.createElement('div'); wrap.className = 'smp-wrap'; wrap.append(b);      // MapLibre writes its transform on the wrapper, so the button can scale
    new ML.Marker({ element: wrap }).setLngLat(s.lonlat).addTo(map); SMP.els.set(s.id, b);
  });
  syncSampleSel(); syncTab();
}
const sideBySide = () => innerWidth > 900 || innerWidth > innerHeight * 1.4;      // panel on the left and the points to its right (wide or landscape screens)
function fitSamples(ms = 1800) {                   // frame all six points, clear of the panel on the left (or above, on a phone) and the dock below
  if (!map || !SMP.idx?.length) return; const lo = SMP.idx.map((s) => s.lonlat[0]), la = SMP.idx.map((s) => s.lonlat[1]);
  const dk = $('.x-dock').getBoundingClientRect(), lg = $('#xLegend').getBoundingClientRect();      // the panel is shut until a point is clicked, so the whole map is free
  const pad = { top: Math.max(innerHeight < 520 ? 44 : 80, lg.bottom + 30), bottom: Math.max(40, innerHeight - dk.top + 24), left: 50, right: 50 };
  let cam = null; try { cam = map.cameraForBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: pad, bearing: 0, pitch: 0 }); } catch { /* padding larger than the screen */ }
  fly(cam ? { center: cam.center, zoom: Math.min(cam.zoom, 11), pitch: 0, bearing: 0 } : { ...poseFor('explore'), pitch: 0, bearing: 0 }, ms);
}
// The 56 10 km evaluation blocks (out-of-fold), tinted by how often the headline model (E1: LightGBM, full labels, out of fold) disagreed with
// the 2017 to 2019 map inside each: data/sanjiang/ml/E1_blocks.geojson, baked by scripts/bake_block_agreement.py from E1_raw_doy.json.
// It shows where the model and the old map part ways, not where the map is wrong: neither is 2026 truth.
let blocksOn = false;
function addBlocks() {
  if (!map || map.getSource('blocks')) return;
  try {
    map.addSource('blocks', { type: 'geojson', data: `${DATA}ml/E1_blocks.geojson` });
    const vis = cur.route === 'explore' && mode === 3 ? 'visible' : 'none';
    map.addLayer({ id: 'blocks-fill', type: 'fill', source: 'blocks', layout: { visibility: vis }, paint: { 'fill-color': '#ff4d6d', 'fill-opacity': ['interpolate', ['linear'], ['get', 'agree'], 0.45, 0.62, 0.75, 0.42, 0.9, 0.16, 1, 0.02] } });
    map.addLayer({ id: 'blocks-line', type: 'line', source: 'blocks', layout: { visibility: vis }, paint: { 'line-color': 'rgba(255, 255, 255, .5)', 'line-width': 0.8 } });
    blocksOn = vis === 'visible';
    map.on('mousemove', 'blocks-fill', (e) => {
      if (cur.route !== 'explore' || mode !== 3 || TOUCH || e.originalEvent?.target?.closest?.('.smp')) return; const f = e.features?.[0]?.properties; if (!f) return;
      const pc = (v) => `${Math.round(v * 100)}%`;
      $('i', probe).style.background = '#ff4d6d'; $('b', probe).textContent = `${pc(f.agree)} agree with the 2017 to 2019 map`;
      $('small', probe).textContent = `10 km evaluation block (out-of-fold) ${f.block} · map ${pc(f.rice_ref)} rice, model ${pc(f.rice_model)} rice · ${Number(f.n).toLocaleString('en-US')} evaluation pixels`;
      const w = probe.offsetWidth || 260, hgt = probe.offsetHeight || 50; let x = e.point.x + 18, y = e.point.y + 18;
      if (x + w > innerWidth - 12) x = e.point.x - w - 14; if (y + hgt > innerHeight - 12) y = e.point.y - hgt - 14;
      probe.style.left = `${Math.max(12, x)}px`; probe.style.top = `${Math.max(12, y)}px`; probe.classList.add('on');
    });
    map.on('mouseleave', 'blocks-fill', () => { if (mode === 3) probe.classList.remove('on'); });
  } catch (e) { console.warn('block layer unavailable', e); }
}
function syncBlocks() {
  const on = cur.route === 'explore' && mode === 3; if (!map?.getLayer('blocks-fill') || on === blocksOn) return; blocksOn = on;
  for (const id of ['blocks-fill', 'blocks-line']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (!on) probe.classList.remove('on');
}
function syncSampleSel() { SMP.els.forEach((b, id) => { const on = id === SMP.sel; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
async function openSample(id, go) {
  const s = SMP.idx?.find((x) => x.id === id); if (!s) return;
  if (tourI >= 0) setTour(-1); setPlay(false); if (mode !== 3) setMode(3);
  SMP.sel = id; syncSampleSel(); setCard(true);
  if (go && map) {                                  // the point lands in the open map: right of the panel on a wide screen, between the panel and the dock on a phone
    // the panel may still hold the last view's words here, so below it the point is placed clear of its full height (its max-height)
    const card = $('#xCard'), c = card.getBoundingClientRect(), dk = $('.x-dock').getBoundingClientRect(), side = sideBySide();
    const below = c.top + (parseFloat(getComputedStyle(card).maxHeight) || innerHeight * 0.46);
    const offset = side ? [Math.round(c.right / 2), Math.round(-(innerHeight - dk.top) / 2 + 20)] : [0, Math.round((below + dk.top) / 2 - innerHeight / 2)];
    fly({ center: s.lonlat, zoom: 12.6, pitch: is3D ? 45 : 0, bearing: map.getBearing(), offset }, 2000);
  }
  if (!SMP.insp.has(id)) {
    renderExplore();
    try { const r = await fetch(`${DATA}samples/${s.file}`); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json(); if (d.is_mock !== false) SMP.mock = true; SMP.insp.set(id, d); }
    catch (e) { SMP.insp.set(id, { err: String(e.message || e) }); }
  }
  if (SMP.sel !== id) return;
  renderExplore(); const d = SMP.insp.get(id);
  if (d && !d.err) live.textContent = `Sample location ${SMP.idx.indexOf(s) + 1}: model score ${d.model.score_rice.toFixed(2)}, 2017 to 2019 map ${refName(d.reference_map.label)}, state ${SMP_STATE[d.decision.state] || d.decision.state}.`;
}
function sampleChart(d) {                           // HH and HV over the season, in dB, spaced by date. A missing value is a gap, never a zero.
  const r = d.radar, n = r.dates.length, sv = $('#xInspChart'); if (!sv) return;
  const W = Math.round(sv.clientWidth) || 400, H = Math.round(sv.clientHeight) || 150, L = 34, R = 10, T = 10, B = H - 22;
  const day = (iso) => Date.parse(iso + 'T00:00:00Z') / 864e5, d0 = day(r.dates[0]), d1 = day(r.dates[n - 1]);
  const ok = (k, i) => r.valid?.[i] !== false && r[k]?.[i] != null && Number.isFinite(r[k][i]);
  const vals = ['hh_db', 'hv_db'].flatMap((k) => r[k].filter((_, i) => ok(k, i)));
  const lo = Math.floor((Math.min(...vals) - 1) / 5) * 5, hi = Math.ceil((Math.max(...vals) + 1) / 5) * 5;
  const X = (i) => L + (W - L - R) * (day(r.dates[i]) - d0) / (d1 - d0), Y = (v) => T + (B - T) * (hi - v) / (hi - lo);
  let g = '';
  for (let v = lo; v <= hi; v += 5) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ax" x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`;
  r.dates.forEach((dt, i) => { if (r.used_by_model?.[i] === false) g += `<rect class="excl" x="${(X(i) - 9).toFixed(1)}" y="${T}" width="18" height="${B - T}" rx="4"/>`; });
  if (dates.length) { const ci = r.dates.indexOf(dates[dateIdx]); if (ci >= 0) g += `<line class="cur" x1="${X(ci).toFixed(1)}" x2="${X(ci).toFixed(1)}" y1="${T}" y2="${B}"/>`; }
  for (const [k, cls] of [['hh_db', 'hh'], ['hv_db', 'hv']]) {
    let path = '', pen = false;
    r.dates.forEach((_, i) => { if (!ok(k, i)) { pen = false; return; } path += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(r[k][i]).toFixed(1)}`; pen = true; });
    g += `<path class="${cls}" d="${path}"/>`;
    r.dates.forEach((_, i) => { if (ok(k, i)) g += `<circle class="${cls}${r.used_by_model?.[i] === false ? ' off' : ''}" cx="${X(i).toFixed(1)}" cy="${Y(r[k][i]).toFixed(1)}" r="3.6"/>`; });
  }
  const lab = (i, a) => `<text class="ax" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${a}">${fmt(r.dates[i], false)}</text>`;
  g += lab(0, 'start') + lab(Math.round((n - 1) / 2), 'middle') + lab(n - 1, 'end') + `<text class="ax" x="4" y="${T + 4}">dB</text>`;
  sv.setAttribute('viewBox', `0 0 ${W} ${H}`); sv.innerHTML = g;
}
function renderSamples() {
  // no overview card: the panel opens only on a clicked point. Until then it is shut, and keeps whatever it last showed while it fades
  // out, so no "Sample locations" text (loading, error or list) ever flashes up on the way into this view.
  if (!SMP.sel || !SMP.idx) return;
  const box = $('#xInsp'), mock = SMP.mock ? '<p class="x-mock">Development data: these are mock fixtures, not model results.</p>' : '';
  const agree = '<p class="x-fine">Agreement means agreement with the 2017 to 2019 map, not verified 2026 truth.</p>';
  const blocksNote = '<p class="x-fine">The tinted squares are the 56 10 km evaluation blocks (out-of-fold): the deeper the tint, the more often the model disagreed with the 2017 to 2019 map inside it. Point at one for its figures.</p>';
  if (SMP.err) { $('#xTitle').textContent = 'Sample locations'; $('#xMeta').textContent = ''; $('#xBody').textContent = 'The sample location files could not be loaded, so nothing is shown here.'; box.innerHTML = `<p class="x-fine">${esc(SMP.err)}</p>`; return; }
  if (!SMP.idx) { $('#xTitle').textContent = 'Sample locations'; $('#xMeta').textContent = 'Loading the model results…'; $('#xBody').textContent = ''; box.replaceChildren(); return; }
  const sel = SMP.sel && SMP.idx.find((x) => x.id === SMP.sel);
  if (!sel) {
    const e1 = SMP.e1?.metrics?.macro_f1, ci = SMP.e1?.intervals?.macro_f1_ci95;
    $('#xTitle').textContent = 'Six sample locations'; $('#xMeta').textContent = `Real model output · NISAR scans ${fmt(SMP.man.acquisition_dates[0], false)} to ${fmt(SMP.man.acquisition_dates.at(-1), false)}, 2026`;
    $('#xBody').textContent = 'Each point is one 20 m pixel the model was tested on, picked by a fixed random draw for each kind of result, not by hand. Click a point, or one below, to see its radar season, the model score and what the 2017 to 2019 crop map says.';
    box.innerHTML = `${mock}<div class="x-smp-list">${SMP.idx.map((s, k) => `<button data-id="${esc(s.id)}" data-state="${esc(s.state)}"><b>${k + 1}</b><span>${esc(SMP_CAT[s.fixture] || s.fixture)}</span><small>${esc(SMP_STATE[s.state] || s.state)}</small></button>`).join('')}</div>`
      + (e1 != null ? `<p class="x-fine">Headline model (${esc(SMP.e1.model_version)}): macro-F1 ${e1.toFixed(3)}${ci ? `, 95% interval ${ci[0].toFixed(3)} to ${ci[1].toFixed(3)}` : ''}, over ${SMP.e1.block_count} 10 km evaluation blocks (out-of-fold).</p>` : '') + blocksNote + agree;
    $$('.x-smp-list button', box).forEach((b) => b.addEventListener('click', () => openSample(b.dataset.id, true)));
    return;
  }
  const k = SMP.idx.indexOf(sel), d = SMP.insp.get(sel.id), [lng, lat] = sel.lonlat;
  $('#xTitle').textContent = 'Sample location (one 20 m pixel)';
  $('#xMeta').textContent = `Point ${k + 1} · ${SMP_CAT[sel.fixture] || sel.fixture} · ${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
  $('#xBody').textContent = '';
  // const back = '<button class="x-smp-back" id="xSmpBack" aria-label="Close this sample location">Close</button>';
  if (!d) { box.innerHTML = `${mock}<p class="x-fine">Loading this location…</p>`; return; }
  if (d.err) { box.innerHTML = `${mock}<p class="x-fine">This location's file could not be loaded (${esc(d.err)}).</p>`; return; }
  const m = d.model, dec = d.decision, sc = m.score_rice, thru = (m.prediction_basis || '').match(/\d{4}-\d{2}-\d{2}/)?.[0] || d.radar.dates.at(-1);
  const exIdx = d.radar.used_by_model?.findIndex((u) => u === false), why = SMP.man?.excluded_dates?.[d.radar.dates[exIdx]];
  const reasons = (dec.reason_codes || []).map((c) => SMP_REASON[c] || c.replace(/_/g, ' ')).join('; ');
  box.innerHTML = `${mock}
    <div class="x-chart-key"><span class="hh">HH</span><span class="hv">HV</span><span>radar brightness, dB${exIdx >= 0 ? ` · <i class="excl-key"></i><span title="${esc(why || '')}">${fmt(d.radar.dates[exIdx], false)}: shown, not used by the model</span>` : ''}</span></div>
    <svg id="xInspChart" aria-label="HH and HV radar brightness in dB at this location for the ${d.radar.dates.length} scans" role="img"></svg>
    <div class="x-score"><div class="x-score-row"><b>Model score: ${sc.toFixed(2)}</b><span>(not a calibrated probability)</span></div>
      <div class="x-score-scale"><span>0 · maize or soy-like</span><div class="x-score-bar" style="--s:${(sc * 100).toFixed(1)}%"><i></i></div><span>1 · rice-like</span></div>
      <p class="x-fine">Full-season result, using scans through ${dmy(thru)}${m.secondary ? `. Second model (pretrained transformer) score: ${m.secondary.score_rice.toFixed(2)}` : ''}</p></div>
    <dl class="x-facts">
      <dt>Old map</dt><dd>2017 to 2019 map: ${refName(d.reference_map.label)}</dd>
      <dt>State</dt><dd data-state="${esc(dec.state)}">State: ${esc(SMP_STATE[dec.state] || dec.state)} (rule-based demonstration)${reasons ? `<small>${esc(reasons)}</small>` : ''}</dd>
      <dt>Applicability</dt><dd>Applicability: not assessed</dd>
      <dt>Evidence</dt><dd>${d.evidence?.length ? `${d.evidence.length} dated optical image${d.evidence.length > 1 ? 's' : ''}${d.evidence_gaps?.length ? `, ${d.evidence_gaps.length} radar date${d.evidence_gaps.length > 1 ? 's' : ''} without one` : ''}` : 'No dated optical evidence supplied'}</dd>
    </dl>${evidenceHTML(d)}${agree}`;
  $$('.x-ev-tog', box).forEach((t) => t.addEventListener('click', () => { const fc = t.getAttribute('aria-pressed') !== 'true'; t.setAttribute('aria-pressed', fc); t.textContent = fc ? 'Show true colour' : 'Show false colour'; $$('.x-ev img', box).forEach((im) => { im.src = im.dataset[fc ? 'fc' : 'tc']; }); }));
  $('#xSmpBack')?.addEventListener('click', closeSample); sampleChart(d);      // the Close button is gone (bugfixes-15); without the ?. this threw and the chart never drew
}
// Optical evidence from Naman's Sentinel-2 merge (schema: sanjiang-ml/payloads/inspector.example.json @ fa7f72a). Chips are context for
// a human, not validation: each shows its date, signed days from the radar date, clear fraction and the image-quality review; radar dates
// with no clear pass are listed as gaps, never filled. Pre-season chips are kept apart (before the NISAR series). Asset paths are relative
// to data/sanjiang/samples/.
const EV_PRE = 'Earlier optical context, before the NISAR series begins';
function evidenceHTML(d) {
  const ev = d.evidence || [], gaps = d.evidence_gaps || []; if (!ev.length && !gaps.length) return '';
  const src = (p) => `${DATA}samples/${String(p || '').replace(/^\.?\//, '')}`;
  const q = (e) => { const r = e.quality_review || {}; return      /* r.reviewer is left out: team members who are minors are not named on the site */ `Image-quality check: ${esc(r.status || 'not recorded')}${r.note ? ` · ${esc(r.note)}` : ''}`; };
  const chip = (e) => { const dd = e.days_from_radar, rel = dd == null ? '' : e.kind === 'pre_season' ? `${Math.abs(dd)} days before the first radar scan` : dd === 0 ? `same day as radar ${dmy(e.nearest_radar_date)}` : `${dd > 0 ? '+' : '−'}${Math.abs(dd)} day${Math.abs(dd) === 1 ? '' : 's'} from radar ${dmy(e.nearest_radar_date)}`;      // agreed wording (EXPORT.md item 5): "Optical 2026-08-11, +1 day from radar 2026-08-10"
    return `<figure class="x-ev-chip"><img src="${esc(src(e.asset?.true_colour))}" data-tc="${esc(src(e.asset?.true_colour))}" data-fc="${esc(src(e.asset?.false_colour))}" width="128" height="128" loading="lazy" alt="Sentinel-2 image of about 1.3 km around this location, ${esc(e.date)}; the 20 m pixel is outlined">
      <figcaption><b>Optical ${dmy(e.date)}</b>${rel ? `<span>${rel}</span>` : ''}<span>Clear ${Math.round((e.clear_fraction ?? 0) * 100)}%${e.centre_clear ? ', pixel clear' : ''}${e.rendering?.reprojected ? ' · reprojected' : ''}</span><small>${q(e)}</small></figcaption></figure>`; };
  const pre = ev.filter((e) => e.kind === 'pre_season'), ins = ev.filter((e) => e.kind !== 'pre_season');
  const note = d.evidence_note || 'Optical chips are context for a human viewer, not validation and not 2026 truth.';      // Naman's note carries the Copernicus credit; add it only if missing
  return `<section class="x-ev" aria-label="Optical evidence"><div class="x-ev-head"><h4>Sentinel-2 views of this spot</h4>${ev.length ? '<button class="x-ev-tog" aria-pressed="false">Show false colour</button>' : ''}</div>
    ${pre.length ? `<p class="x-ev-sub">${EV_PRE}</p><div class="x-ev-row">${pre.map(chip).join('')}</div>` : ''}
    ${ins.length ? `<p class="x-ev-sub">Near the radar scans</p><div class="x-ev-row">${ins.map(chip).join('')}</div>` : ''}
    ${gaps.length ? `<p class="x-ev-sub">No clear optical pass</p><ul class="x-ev-gaps">${gaps.map((g) => `<li><b>${dmy(g.radar_date)}</b> ${esc(g.reason || '')}</li>`).join('')}</ul>` : ''}
    <p class="x-fine">${esc(note)} False colour: growing crops green, bare or harvested soil pink, open water dark.${/Copernicus/.test(note) ? '' : ' Contains modified Copernicus Sentinel data 2026, processed via Microsoft Planetary Computer.'}</p></section>`;
}
// ---------------------------------------------------------------- EXPLORE: Map check (mode 4)
// Naman's layer hand-off (NASA_Space_Apps_2026 PR #20, merge 7bc4838; sanjiang-ml/app_layers/), copied unchanged into
// data/sanjiang/ml_layers/ and checked against its SHA256SUMS. Two XYZ tile sets on the same grid and scheme as change_tiles:
// the rice score and the rule-based review state on old rice. Both come from the EXPLORATORY U-Net (its own folds, which include
// the contract's frozen test blocks, whole-scene normalisation, all ten dates), not from SegViT, E1 or E2: stitched out-of-fold
// model scores, not a deployed model. Scores are not calibrated probabilities; review flags are rule-based and unvalidated. The
// wording and every number shown come from layers_manifest.json; if it is missing or not real data, the view says so and shows nothing.
const MC = { man: null, err: null, layer: 'rice_score_2026', added: false, tiles: null, min: 0, old: true, op: {}, cut: null, key: '' };
const MC_EMPTY = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));      // 1 px, transparent
const MC_PAINT = { rice_score_2026: 0.85, review_state_2026: 0.95 };
// The rice-score tiles are a straight line of colours from (247, 252, 245) at 0 to (0, 68, 27) at 100, one colour a score (checked: the
// 101 colours in the zoom-12 tiles fall evenly on that line), so a pixel's score can be read back exactly. Review tiles: orange (230, 97, 1)
// is a flag, translucent blue-grey (118, 148, 188) is old rice not flagged, transparent is neither.
const mcScore = (D, k) => clamp(((247 - D[k]) / 247 + (252 - D[k + 1]) / 184 + (245 - D[k + 2]) / 218) / 3) * 100;
const mcFlag = (D, k) => D[k] > D[k + 2];
const mcSrc = (L) => `mctile://${L.files.tiles}?min=${L.id === 'rice_score_2026' ? MC.min : 0}&old=${L.id === 'review_state_2026' && !MC.old ? 0 : 1}`;
async function mcFilter(buf, keep) {               // the filters in the panel: hide the pixels they leave out, in the tile itself
  const bm = await createImageBitmap(new Blob([buf], { type: 'image/webp' }));
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bm.width, bm.height) : Object.assign(document.createElement('canvas'), { width: bm.width, height: bm.height });
  const g = c.getContext('2d'); g.drawImage(bm, 0, 0); const im = g.getImageData(0, 0, c.width, c.height), D = im.data;
  for (let k = 0; k < D.length; k += 4) if (D[k + 3] && !keep(D, k)) D[k + 3] = 0;
  g.putImageData(im, 0, 0);
  const blob = c.convertToBlob ? await c.convertToBlob({ type: 'image/png' }) : await new Promise((res) => c.toBlob(res, 'image/png'));
  return blob.arrayBuffer();
}
function loadMC() {
  if (MC.man || MC.err || MC.loading) return MC.loading;
  const get = (f, as) => fetch(`${DATA}ml_layers/${f}`).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r[as](); });
  MC.loading = Promise.all([get('layers_manifest.json', 'json'), get('SHA256SUMS', 'text')])
    .then(([m, sums]) => { if (m.is_mock !== false) throw new Error('not real data'); MC.tiles = new Set(sums.split('\n').map((l) => l.split(/\s+/)[1]).filter(Boolean)); MC.man = m; })
    .catch((e) => { MC.err = String(e.message || e); })
    .finally(() => { MC.loading = null; addMCLayers(); if (mode === 4) renderExplore(); });
  return MC.loading;
}
function addMCLayers() {
  if (!MC.man || MC.added) return;
  if (!map) { if (!MC.waiting) { MC.waiting = true; mapShown.then(() => { if (map) addMCLayers(); }); } return; }      // the map may come up after the manifest
  MC.added = true;
  ML.addProtocol('mctile', async (params, ac) => {      // listed tiles from the package, a transparent pixel for tiles it left out as empty
    const [path, q = ''] = params.url.slice('mctile://'.length).split('?'); if (!MC.tiles.has(path)) return { data: MC_EMPTY.slice().buffer };
    const r = await fetch(`${DATA}ml_layers/${path}`, { signal: ac.signal }); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    const buf = await r.arrayBuffer(), f = new URLSearchParams(q), min = +f.get('min') || 0, old = f.get('old') !== '0';
    if (min > 0) return { data: await mcFilter(buf, (D, k) => mcScore(D, k) >= min - 0.5) };
    if (!old) return { data: await mcFilter(buf, mcFlag) };
    return { data: buf };
  });
  for (const L of MC.man.layers) {
    map.addSource(`mc-${L.id}`, { type: 'raster', tiles: [mcSrc(L)], tileSize: 256, minzoom: 5, maxzoom: 12, bounds: CHANGE_BOUNDS, attribution: 'Map check: exploratory U-Net, out-of-fold' });
    map.addLayer({ id: `mc-${L.id}`, type: 'raster', source: `mc-${L.id}`, layout: { visibility: 'none' }, paint: { 'raster-opacity': MC.op[L.id] ?? MC_PAINT[L.id] ?? 0.9, 'raster-fade-duration': 150, 'raster-resampling': 'nearest' } });
  }
  syncMC();
}
function syncMC() {                                 // only the chosen layer, only on Explore's Map check view (hidden layers fetch no tiles)
  if (!MC.added) return;
  for (const L of MC.man.layers) { const v = cur.route === 'explore' && mode === 4 && MC.layer === L.id ? 'visible' : 'none'; if (map.getLayoutProperty(`mc-${L.id}`, 'visibility') !== v) map.setLayoutProperty(`mc-${L.id}`, 'visibility', v); }
}
function refilterMC() {                             // a filter changed: the visible layer reloads its tiles through the protocol, once the slider rests
  clearTimeout(refilterMC.t); refilterMC.t = setTimeout(() => { if (!MC.added) return; for (const L of MC.man.layers) map.getSource(`mc-${L.id}`)?.setTiles([mcSrc(L)]); }, 140);
}
const mcLegend = () => MC.layer === 'review_state_2026'
  ? [['#e66101', 'Review: rule-based flag, not validated'], ...(MC.old ? [['#7896be', 'Old rice (2017 to 2019 map), not flagged']] : [])]
  : [['linear-gradient(90deg, #f7fcf5, #00441b)', `Rice score ${MC.min ? `${MC.min} to 100 shown` : '0 to 100'} (not a calibrated probability)`]];
// The panel: two layer tabs, one line on what the layer is, its headline numbers, the controls that change the map (a score filter or the
// unflagged old rice, and the layer's strength over the radar), a readout of the value under the pointer, and the fine print folded away.
// The review tab's chart is the manifest's threshold sensitivity, to compare cut-offs; the map itself only has the 0.2 flags.
// Built once per layer (the date slider redraws Explore often), so a slider being dragged or the open fine print is never reset.
function mcSens() {
  const s = MC.man.layers.find((l) => l.id === 'review_state_2026')?.interpretation?.find((x) => /^Sensitivity/.test(x)) || '';
  const pts = [...(s.split('so the flagged')[0].matchAll(/(\d+(?:\.\d+)?)% at (\d+(?:\.\d+)?)/g))].map((m) => ({ pc: +m[1], t: +m[2] }));
  const hi = (s.match(/(\d+)% of eligible old rice scores ([\d.]+) or higher/) || []);
  return { pts, hi: hi.length ? { pc: +hi[1], s: Math.round(+hi[2] * 100) } : null };
}
function renderMC() {
  const box = $('#xInsp'); $('#xTitle').textContent = 'Map check';
  if (MC.err) { MC.key = ''; $('#xMeta').textContent = ''; $('#xBody').textContent = `The map-check layers could not be loaded (${MC.err}), so nothing is shown.`; box.replaceChildren(); return; }
  if (!MC.man) { MC.key = ''; $('#xMeta').textContent = 'Loading the layer manifest…'; $('#xBody').textContent = ''; box.replaceChildren(); loadMC(); return; }
  $('#xMeta').textContent = 'Exploratory U-Net, not SegViT, E1 or E2 · reported out-of-fold model scores, not a deployed model';
  $('#xBody').textContent = '';
  if (MC.key === MC.layer && box.firstElementChild?.classList.contains('x-mc-tabs')) return;
  MC.key = MC.layer;
  const L = MC.man.layers.find((l) => l.id === MC.layer), cov = L.coverage, sc = MC.man.layers.find((l) => l.id === 'rice_score_2026'), rev = MC.layer === 'review_state_2026';
  const cv = (sc.provenance.cross_validation_agreement.match(/[\d.]+(?:, [\d.]+){4}/) || [''])[0], sens = mcSens(), km = (v) => Math.round(v).toLocaleString('en-US');
  const tab = (id, name) => `<button data-l="${id}" aria-pressed="${MC.layer === id}"${MC.layer === id ? ' class="on"' : ''}>${name}</button>`;
  const stat = (b, s) => `<div><b>${b}</b><small>${s}</small></div>`;
  const op = Math.round((MC.op[MC.layer] ?? MC_PAINT[MC.layer]) * 100);
  const cut = MC.cut ?? 0.2, cutAt = sens.pts.find((p) => p.t === cut);
  const bars = sens.pts.length ? (() => {
    const max = Math.max(...sens.pts.map((p) => p.pc));
    return `<div class="x-mc-sens"><p class="x-mc-h">How the cut-off changes the flagged share</p>
      <div class="x-mc-bars" role="group" aria-label="Review cut-off">${sens.pts.map((p) => `<button data-t="${p.t}" aria-pressed="${p.t === cut}"${p.t === cut ? ' class="on"' : ''}${p.t === 0.2 ? ' data-map' : ''} aria-label="Cut-off ${p.t}: ${p.pc}% of old rice flagged"><i style="height:${(18 + 82 * p.pc / max).toFixed(0)}%"></i><span>${p.t.toFixed(2).replace(/^0/, '')}</span></button>`).join('')}</div>
      <p class="x-mc-out" aria-live="polite"></p></div>`;
  })() : '';
  const ctl = rev
    ? `${bars}<label class="x-mc-check"><input type="checkbox" id="mcOld"${MC.old ? ' checked' : ''}> Show old rice that is not flagged</label>`
    : `<div class="x-mc-ctl"><label for="mcMin"><span>Show scores from <b id="mcMinV">${MC.min}</b> up</span><small id="mcMinN">${MC.min ? 'lower scores hidden' : 'all scores shown'}</small></label><input type="range" id="mcMin" min="0" max="95" step="5" value="${MC.min}" style="--p:${(MC.min / 95 * 100).toFixed(1)}%"></div>`;
  box.innerHTML = `<div class="x-mc-tabs" role="group" aria-label="Map-check layer">${tab('rice_score_2026', 'Rice score')}${tab('review_state_2026', 'Review flags')}</div>
    <p class="x-mc-lead">${rev
      ? 'Rice on the 2017 to 2019 map in all three years, but a 2026 rice score below 0.2, in a patch of at least 1 ha. A place to inspect, not a finding that rice stopped.'
      : 'How much each place’s 2026 radar season looks like rice, from 0 to 100. A model score, not a calibrated probability.'}</p>
    <div class="x-mc-stats">${rev
      ? stat(`${km(cov.review_area_km2)}<small> km²</small>`, 'flagged for review') + stat(esc(cov.review_share_of_eligible), `of ${km(cov.eligible_area_km2)} km² of old rice`)
      : stat(`${km(cov.valid_area_km2)}<small> km²</small>`, 'scored') + (sens.hi ? stat(`${sens.hi.pc}%`, `of old rice scores ${sens.hi.s} or higher`) : '')}</div>
    ${ctl}
    <div class="x-mc-ctl"><label for="mcOp">Layer strength over the radar <b id="mcOpV">${op}%</b></label><input type="range" id="mcOp" min="0" max="100" step="5" value="${op}" style="--p:${op}%"></div>
    <p class="x-mc-hint">${TOUCH ? 'Tap' : 'Point at'} the map to read the ${rev ? 'state' : 'score'} under it.</p>
    <details class="x-mc-about"${MC.about ? ' open' : ''}><summary>About these layers</summary>
      <p class="x-fine">Everything here is agreement or disagreement with the 2017 to 2019 map, not validated 2026 land cover.</p>
      ${rev ? `<p class="x-fine">The 0.2 cut-off is a fixed operating point, not tuned or validated; the map shows the 0.2 flags only. Review flags are rule-based and not validated. Small patches can drop out when zoomed out.</p>`
        : `<p class="x-fine">${cov.nodata_px} pixels without a full radar season are left blank. Scores are not a probability of being correct.</p>`}
      <p class="x-fine">Reported provenance, not independently verified here: each pixel's score comes from the fold model that did not train on its 10 km block, or, in the 34 blocks never used in training, the mean of all five (the code that wrote the scores is not in the repository, and one check the team notes would close the question has not been run). The model is a three-class U-Net (rice, dryland crop, non-crop) on HH and HV for all ten scans including Jun 23, so it is not the rice versus maize or soy study. It used its own folds (they include the contract's frozen test blocks), and whole-scene normalisation, so its fold agreement${cv ? ` (macro-F1 ${esc(cv)})` : ''} is exploratory and not comparable to SegViT, E1 or E2.</p>
      <p class="x-fine">2023 map check: inconclusive. Hand check: 0 of 300 points labelled. Full season, all scans through ${dmy(dates.at(-1))}.</p>
    </details>`;
  $$('.x-mc-tabs button', box).forEach((b) => b.addEventListener('click', () => { MC.layer = b.dataset.l; hideProbe(); syncMC(); renderExplore(); }));
  $('details', box).addEventListener('toggle', (e) => { MC.about = e.currentTarget.open; });
  const opIn = $('#mcOp', box); opIn.addEventListener('input', () => { const v = +opIn.value; MC.op[MC.layer] = v / 100; opIn.style.setProperty('--p', `${v}%`); $('#mcOpV', box).textContent = `${v}%`; if (MC.added) map.setPaintProperty(`mc-${MC.layer}`, 'raster-opacity', v / 100); });
  const minIn = $('#mcMin', box); if (minIn) minIn.addEventListener('input', () => { MC.min = +minIn.value; minIn.style.setProperty('--p', `${(MC.min / 95 * 100).toFixed(1)}%`); $('#mcMinV', box).textContent = MC.min; $('#mcMinN', box).textContent = MC.min ? 'lower scores hidden' : 'all scores shown'; refilterMC(); legendMC(); });
  const oldIn = $('#mcOld', box); if (oldIn) oldIn.addEventListener('change', () => { MC.old = oldIn.checked; refilterMC(); legendMC(); });
  const out = $('.x-mc-out', box), say = (p) => { if (out && p) out.innerHTML = `At a cut-off of <b>${p.t.toFixed(2)}</b>, <b>${p.pc}%</b> of old rice would be flagged${p.t === 0.2 ? ' (the cut-off on the map)' : `; the map uses 0.20 (${sens.pts.find((x) => x.t === 0.2)?.pc ?? '4.8'}%)`}.`; };
  say(cutAt);
  $$('.x-mc-bars button', box).forEach((b) => b.addEventListener('click', () => {
    MC.cut = +b.dataset.t; $$('.x-mc-bars button', box).forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); say(sens.pts.find((p) => p.t === MC.cut));
  }));
}
function legendMC() { if (mode === 4) $('#xLegend').innerHTML = mcLegend().map(([c, name]) => `<span><i style="background:${c}"></i>${name}</span>`).join(''); }
// The value under the pointer (on touch, a tap shows it for a moment; with the keyboard, the map centre), read from the zoom-12 tile of
// the layer on screen, like Change view's readout. Each tile is fetched once and kept as pixels; the last 48 are held.
const mctiles = new Map();
function mcTile(id, tx, ty) {
  const path = `${id}/${PZ}/${tx}/${ty}.webp`; let t = mctiles.get(path);
  if (t) { mctiles.delete(path); mctiles.set(path, t); return t; }
  t = { im: null, loading: null };
  if (MC.tiles?.has(path)) t.loading = new Promise((res) => {
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); t.im = g.getImageData(0, 0, 256, 256); t.loading = null; res(); };
    img.onerror = () => { t.loading = null; res(); }; img.src = `${DATA}ml_layers/${path}`;
  });
  mctiles.set(path, t); if (mctiles.size > 48) mctiles.delete(mctiles.keys().next().value);
  return t;
}
let mcAt = null, mcT = 0;
function queueMC(e) { mcAt = e; if (!mcT) mcT = requestAnimationFrame(runMC); }
function runMC() {
  mcT = 0; if (hotSel) return; const e = mcAt; if (!e || !MC.man || cur.route !== 'explore' || mode !== 4 || map.isMoving()) { hideProbe(); return; }
  const at = tileAt(e.lngLat.lng, e.lngLat.lat), t = at && mcTile(MC.layer, at.tx, at.ty);
  if (t?.loading) { t.loading.then(() => { if (mcAt === e) queueMC(e); }); return; }
  if (!at) { hideProbe(); return; }
  const D = t?.im?.data, k = (at.py * 256 + at.px) * 4, has = D && D[k + 3] > 0, rev = MC.layer === 'review_state_2026';
  let col, name, note;
  if (rev) {
    if (!has) { col = 'transparent'; name = 'Not rated here'; note = 'not rice in all of 2017 to 2019, or outside the 66 labelled blocks'; }
    else if (mcFlag(D, k)) { col = '#e66101'; name = 'Review flag'; note = 'old rice with a 2026 score below 0.2'; }
    else { col = '#7896be'; name = 'Old rice, not flagged'; note = 'rice on the 2017 to 2019 map, 2026 score 0.2 or more'; }
  } else {
    if (!has) { col = 'transparent'; name = 'No score here'; note = 'no full radar season at this spot'; }
    else { const s = Math.round(mcScore(D, k)); col = `rgb(${D[k]}, ${D[k + 1]}, ${D[k + 2]})`; name = `Rice score ${s}`; note = s < MC.min ? `below ${MC.min}, hidden by your filter` : 'out of 100, not a probability'; }
  }
  if (e.kbd) { aim.classList.add('on'); live.textContent = `Map centre: ${name}, ${note}.`; }
  $('i', probe).style.background = col; $('b', probe).textContent = name; $('small', probe).textContent = note;
  const w = probe.offsetWidth || 220, hgt = probe.offsetHeight || 50;
  let x = e.point.x + 18, y = e.point.y + 18; if (x + w > innerWidth - 12) x = e.point.x - w - 14; if (y + hgt > innerHeight - 12) y = e.point.y - hgt - 14;
  probe.style.left = `${Math.max(12, x)}px`; probe.style.top = `${Math.max(12, y)}px`; probe.classList.add('on');
}
// ---------------------------------------------------------------- EXPLORE: California (mode 5)
// Pranil's Sacramento Valley export (ca_export_09add54f.zip, code 09add54f), turned into data/sacramento/ by
// scripts/build_ca_samples.py: every point as a compact row for the map dots, the original point objects in one file per 2 km block
// (fetched only when a dot is opened), six reproducibly chosen examples, and the package's provenance files unchanged.
// What it is: June to October 2026 NISAR radar at sampled 20 m locations, with the USDA CDL 2025 class at each as a historical
// reference label. No model output is shown. CDL 2025 is not 2026 ground truth, and a mismatch between the two is not a finding.
// HH/HV are already in dB; a scan marked invalid stays a gap (never 0, never interpolated).
const DATA_CA = new URL('/data/sacramento/', import.meta.url).href;      // absolute, like DATA: rspack leaves /data/ URLs alone (externals)
const CA = { idx: null, ex: null, src: null, man: null, err: null, sel: null, pts: new Map(), shards: new Map(), els: new Map(), added: false, loading: null };
const CA_COL = { 'Rice': '#4fc3f7', 'Corn': '#f5b546', 'Tomatoes': '#ff6b6b', 'Fallow/Idle Cropland': '#d8c08a', 'Herbaceous Wetlands': '#5ad1a0', 'Almonds': '#c79bff' }, CA_OTHER = '#9aa4b2';
const caCol = (c) => CA_COL[c] || CA_OTHER;
const CA_DISTINCT = 'June to October 2026 NISAR radar observations with historical USDA CDL 2025 reference labels. Reference labels are not independently verified 2026 crop ground truth.';
function loadCA() {
  if (CA.idx || CA.err || CA.loading) return CA.loading;
  const get = (f) => fetch(`${DATA_CA}${f}`).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); });
  CA.loading = Promise.all([get('points_index.json'), get('examples.json'), get('SOURCE.json'), get('package/export/region_manifest.json')])
    .then(([idx, ex, src, man]) => { if (man.is_mock !== false) throw new Error('not real data'); CA.idx = idx; CA.ex = ex; CA.src = src; CA.man = man; ex.points.forEach((p) => CA.pts.set(p.id, p)); })
    .catch((e) => { CA.err = String(e.message || e); console.warn('California data unavailable', e); })
    .finally(() => { CA.loading = null; addCALayers(); if (mode === 5) renderExplore(); });
  return CA.loading;
}
function addCALayers() {
  if (!CA.idx || CA.added) return;
  if (!map || !ML) { if (!CA.waiting) { CA.waiting = true; mapShown.then(() => { if (map) addCALayers(); }); } return; }
  CA.added = true; const I = CA.idx;
  const fc = { type: 'FeatureCollection', features: I.rows.map(([id, lon, lat, c]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { id, c: I.classes[c] } })) };
  map.addSource('ca-pts', { type: 'geojson', data: fc });
  const col = ['match', ['get', 'c'], ...Object.entries(CA_COL).flat(), CA_OTHER];
  map.addLayer({ id: 'ca-pts', type: 'circle', source: 'ca-pts', layout: { visibility: 'none' }, paint: { 'circle-color': col, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.6, 12, 3.4, 15, 6], 'circle-opacity': 0.9, 'circle-stroke-color': 'rgba(11, 14, 14, .7)', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0, 12, 0.8] } });
  map.addLayer({ id: 'ca-sel', type: 'circle', source: 'ca-pts', filter: ['==', ['get', 'id'], ''], layout: { visibility: 'none' }, paint: { 'circle-color': 'rgba(0, 0, 0, 0)', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 6, 12, 8, 15, 11], 'circle-stroke-color': '#ffe9cc', 'circle-stroke-width': 3 } });
  map.on('click', 'ca-pts', (e) => { if (mode !== 5 || cur.route !== 'explore' || e.originalEvent?.target?.closest?.('.smp')) return; const f = e.features?.[0]; if (f) openCA(f.properties.id, false); });
  map.on('mouseenter', 'ca-pts', () => { if (mode === 5) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'ca-pts', () => { map.getCanvas().style.cursor = ''; });
  CA.ex.points.forEach((p, k) => {                  // the six examples get numbered markers, like Sanjiang's sample locations
    const b = document.createElement('button'); b.className = 'smp ca-smp'; b.style.setProperty('--r', caCol(p.cdl_2025_class)); b.textContent = k + 1; b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `California example ${k + 1}, CDL 2025 ${p.cdl_2025_class}: show its radar season`);
    b.addEventListener('click', (e) => { e.stopPropagation(); if (CA.sel === p.id) closeCA(); else openCA(p.id, true); });
    const wrap = document.createElement('div'); wrap.className = 'smp-wrap'; wrap.append(b);
    new ML.Marker({ element: wrap }).setLngLat([p.lon, p.lat]).addTo(map); CA.els.set(p.id, b);
  });
  syncCA();
}
function syncCA() {
  const on = cur.route === 'explore' && mode === 5;
  if (CA.added) for (const id of ['ca-pts', 'ca-sel']) if (map.getLayoutProperty(id, 'visibility') !== (on ? 'visible' : 'none')) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (CA.added) map.setFilter('ca-sel', ['==', ['get', 'id'], CA.sel && !CA.els.has(CA.sel) ? CA.sel : '']);      // a ring on the chosen dot (the six examples ring their own marker)
  CA.els.forEach((b, id) => { b.tabIndex = on ? 0 : -1; const s = id === CA.sel; b.classList.toggle('on', s); b.setAttribute('aria-pressed', s); });
}
async function caPoint(id) {                        // a point's original object: from the examples, else from its 2 km block's file
  if (CA.pts.has(id)) return CA.pts.get(id);
  const row = CA.idx.rows.find((r) => r[0] === id); if (!row) throw new Error(`unknown point ${id}`);
  const b = row[4]; if (!CA.shards.has(b)) CA.shards.set(b, fetch(`${DATA_CA}points/${b}.json`).then((r) => { if (!r.ok) throw new Error(`block ${b}: HTTP ${r.status}`); return r.json(); }));
  const ps = await CA.shards.get(b); ps.forEach((p) => CA.pts.set(p.id, p)); if (!CA.pts.has(id)) throw new Error(`point ${id} not in block ${b}`); return CA.pts.get(id);
}
async function openCA(id, go) {
  if (tourI >= 0) setTour(-1); if (mode !== 5) setMode(5);
  setPlay(false); CA.sel = id; CA.selErr = null; syncCA(); setCard(true); renderExplore();
  let p = null; try { p = await caPoint(id); } catch (e) { CA.selErr = String(e.message || e); }
  if (CA.sel !== id) return;
  if (p && go && map) {                             // as for Sanjiang's sample locations: right of the panel on a wide screen, between the panel and the dock on a phone
    const card = $('#xCard'), c = card.getBoundingClientRect(), dk = $('.x-dock').getBoundingClientRect(), side = sideBySide();
    const below = c.top + (parseFloat(getComputedStyle(card).maxHeight) || innerHeight * 0.46);
    const offset = side ? [Math.round(c.right / 2), Math.round(-(innerHeight - dk.top) / 2 + 20)] : [0, Math.round((below + dk.top) / 2 - innerHeight / 2)];
    fly({ center: [p.lon, p.lat], zoom: 14, pitch: is3D ? 45 : 0, bearing: map.getBearing(), offset }, 2000);
  }
  renderExplore();
  if (p) live.textContent = `California location: USDA CDL 2025 reference ${p.cdl_2025_class}; ${p.radar.dates.length - p.radar.n_missing - p.radar.n_not_extracted} of ${p.radar.dates.length} radar scans valid.`;
}
function closeCA() { shutCard(); }
const caLegend = () => [...Object.entries(CA_COL).map(([c, col]) => [col, `CDL 2025: ${c}`]), [CA_OTHER, 'CDL 2025: other sampled classes'], ['transparent', 'Historical reference labels, not 2026 truth']];
function caProvenance() {
  const m = CA.man, r = m.radar, s = CA.src, D = r.dates, notEx = r.not_extracted_dates || [];
  return `<details class="x-ca-prov"><summary>Provenance and data status</summary>
    <dl class="x-facts">
      <dt>Radar</dt><dd>${esc(r.source)}; track ${r.track}, frame ${r.frame}, ${esc(r.direction)}; ${D.length} scans, ${dmy(D[0])} to ${dmy(D.at(-1))}; ${esc(r.units)}; 20 m grid (UTM 10N).</dd>
      <dt>Reference</dt><dd>${esc(m.reference.source)}: ${esc(m.reference.meaning)}. Year 2025, one season before the radar.</dd>
      <dt>Missing</dt><dd>${notEx.length ? `${notEx.length} date(s) not extracted. ` : 'All scans extracted. '}${s.observations_valid.toLocaleString('en-US')} of ${s.observations_total.toLocaleString('en-US')} point-date observations valid in this package. Any invalid scan is drawn as a gap.</dd>
      <dt>Sample</dt><dd>${s.n_points.toLocaleString('en-US')} sampled 20 m locations, stratified by CDL 2025 class (not a map). The series misses the start of the California rice season (planted late April to May).</dd>
      <dt>Package</dt><dd>${esc(s.package)} · code ${esc(s.code_revision.slice(0, 8))} · sha256 ${esc(s.package_sha256.slice(0, 12))}…</dd>
    </dl></details>`;
}
function renderCA() {
  // no overview card, as in Sample locations: the panel opens only on a clicked dot (one of the six numbered examples or any other).
  // Until then it is shut, and keeps whatever it last showed while it fades out.
  if (!CA.sel || !CA.idx) { if (!CA.idx && !CA.err) loadCA(); return; }
  const box = $('#xInsp'), p = CA.pts.get(CA.sel), k = CA.ex.points.findIndex((x) => x.id === CA.sel);
  $('#xTitle').textContent = 'California location (one 20 m pixel)';
  $('#xMeta').textContent = p ? `${k >= 0 ? `Example ${k + 1} · ` : ''}CDL 2025: ${p.cdl_2025_class} · ${p.lat.toFixed(4)}° N, ${Math.abs(p.lon).toFixed(4)}° W` : 'Sacramento Valley, California';
  $('#xBody').textContent = '';
  const note = `<p class="x-ca-note">${esc(CA_DISTINCT)}</p>`;
  if (CA.selErr) { box.innerHTML = `<p class="x-fine">This location could not be loaded (${esc(CA.selErr)}).</p>`; return; }
  if (!p) { box.innerHTML = '<p class="x-fine">Loading this location…</p>'; return; }
  const r = p.radar, n = r.dates.length, bad = r.dates.map((d, i) => (r.valid[i] ? null : `${fmt(d, false)}: ${r.quality[i]}`)).filter(Boolean);
  box.innerHTML = `${note}
    <div class="x-chart-key"><span class="hh">HH</span><span class="hv">HV</span><span>NISAR radar brightness, dB, 2026</span></div>
    <svg id="xInspChart" aria-label="HH and HV radar brightness in dB at this location for ${n} scans in 2026" role="img"></svg>
    <dl class="x-facts">
      <dt>Reference</dt><dd>USDA CDL 2025: ${esc(p.cdl_2025_class)} (code ${p.cdl_2025_code})<small>a 2025 label, one season before the radar; not a verified 2026 crop</small></dd>
      <dt>Radar</dt><dd>NISAR, ${dmy(r.dates[0])} to ${dmy(r.dates.at(-1))}<small>${n - r.n_missing - r.n_not_extracted} of ${n} scans valid${r.n_not_extracted ? `, ${r.n_not_extracted} not extracted` : ''}${bad.length ? `; gaps: ${esc(bad.join(', '))}` : '; no gaps'}</small></dd>
      <dt>Block</dt><dd>2 km block ${p.block_2km}</dd>
    </dl>
    <p class="x-fine">If the radar season looks unlike the 2025 class, that could be crop rotation, reference error or something else; it is not a detected map error or a confirmed crop change.${k >= 0 ? ' The six numbered examples are chosen by a fixed rule (per class, the complete point with the lowest hash of its id); they are illustrations, not independently verified case studies.' : ''} No model results are shown for California.</p>
    ${caProvenance()}`;
  sampleChart({ radar: { dates: r.dates, hh_db: r.hh_db, hv_db: r.hv_db, valid: r.valid } });
}
// Switching between Sanjiang and California flies the camera across the Pacific: lift the camera limits for the flight, then
// apply the new region's. A tour stop flies on its own after this (its later fly wins).
let regionNow = 'sanjiang';
function syncRegion() {
  const r = mode === 5 ? 'ca' : 'sanjiang'; if (r === regionNow) return; regionNow = r; syncCA();
  if (!map || cur.route !== 'explore') return;
  setLimits(false); fly(poseFor('explore'), 2600); setLimits(true, 3200);
}
// the minimap: scene picture <-> lng/lat by interpolating between the picture's four corners
function uvOf(lng, lat) { let u = 0.5, v = 0.5; for (let k = 0; k < 3; k++) { const t = lerp(COORDS[0][1], COORDS[1][1], u), b = lerp(COORDS[3][1], COORDS[2][1], u); v = (t - lat) / (t - b); const l = lerp(COORDS[0][0], COORDS[3][0], v), r = lerp(COORDS[1][0], COORDS[2][0], v); u = (lng - l) / (r - l); } return [u, v]; }
function llOf(u, v) { return [lerp(lerp(COORDS[0][0], COORDS[1][0], u), lerp(COORDS[3][0], COORDS[2][0], u), v), lerp(lerp(COORDS[0][1], COORDS[1][1], u), lerp(COORDS[3][1], COORDS[2][1], u), v)]; }
function paintMini() {
  if (!map || cur.route !== 'explore') return; const c = map.getCenter(), [u, v] = uvOf(c.lng, c.lat), d = $('#xMiniDot'), k = 1.024;      // the picture is shown 2.4% oversize, to hide its padding
  d.style.left = `${clamp(u * k, 0.02, 0.98) * 100}%`; d.style.top = `${clamp(v * k, 0.02, 0.98) * 100}%`; d.style.setProperty('--b', `${map.getBearing().toFixed(1)}deg`);
}
// Change mode: name the change under the pointer, read from the change map picture of the date on screen (the colour, by hue).
// It describes what the map shows at that spot; the totals in the panel come from changes.json.
// The change readout reads the same full-resolution change tiles the map draws (zoom 12, about 26 m a pixel), so the label names
// exactly the colour under the pointer. Each 256 px tile is fetched once (the browser usually has it cached from the map already) and
// kept as pixels; the last 48 are held.
const probe = $('#xProbe'), PZ = 12, ptiles = new Map();
function probeTile(d, tx, ty) {
  const key = `${d}/${tx}/${ty}`; let t = ptiles.get(key);
  if (t) { ptiles.delete(key); ptiles.set(key, t); return t; }      // most recently used last
  t = { im: null, loading: null };
  t.loading = new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); t.im = g.getImageData(0, 0, 256, 256); t.loading = null; res();
    };
    img.onerror = () => { t.loading = null; res(); }; img.src = `${DATA}change_tiles/${d}/${PZ}/${tx}/${ty}.webp`;
  });
  ptiles.set(key, t); if (ptiles.size > 48) ptiles.delete(ptiles.keys().next().value);
  return t;
}
function tileAt(lng, lat) {                         // the zoom-12 tile and the pixel in it under a point, or null outside the data
  const [w, s, e, n] = CHANGE_BOUNDS; if (lng < w || lng > e || lat < s || lat > n) return null;
  const N = 2 ** PZ, fx = (lng + 180) / 360 * N, fy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N, tx = Math.floor(fx), ty = Math.floor(fy);
  return { tx, ty, px: Math.floor((fx - tx) * 256), py: Math.floor((fy - ty) * 256) };
}
function loadMask(d) {                              // warm the tiles under the map centre when Change view opens
  if (!map) return; const c = map.getCenter(), at = tileAt(c.lng, c.lat); if (at) probeTile(d, at.tx, at.ty);
}
function classAt(im, cx, cy) {
  if (!im) return null;
  const W = im.width, H = im.height, D = im.data; let o = -1, best = 120;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {      // the most solid pixel of the 3 x 3 around the pointer (edges are soft)
    const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue; const k = (y * W + x) * 4; if (D[k + 3] > best) { best = D[k + 3]; o = k; }
  }
  if (o < 0) return null;
  const r = D[o], g = D[o + 1], b = D[o + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (mx < 40 || d / mx < 0.25) return null;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
  return h < 20 || h >= 335 ? 'canopy_loss' : h < 70 ? null : h < 140 ? 'canopy_gain' : h < 195 ? 'flooded_forest' : h < 250 ? 'water_gain' : 'water_loss';
}
let probeT = 0, probeAt = null, kbdNav = false;
const aim = $('#xAim'), live = $('#xLive');
// Clicking a hotspot dot opens its card beside the dot: the class and its peak in the dot's 6 km block. The panel switches to that change
// class, the map to the scan where it peaked, and the camera flies to the dot, with the card following it. A click anywhere else, Esc, or
// leaving Change view closes the card. While it is open, the readout of the change under the pointer waits.
let hotSel = null;                                  // { b: the dot, ... } of the open card
function hideProbe() { probe.classList.remove('on'); aim.classList.remove('on'); if (hotSel) { hotSel.b.classList.remove('on'); hotSel.b.setAttribute('aria-expanded', 'false'); hotSel = null; } }
const hideReadout = () => { if (!hotSel) hideProbe(); };      // the passing pointer readout only, never an open hotspot card
function openHot(h, cls, b, at) {
  hideProbe(); probeAt = null; if (tourI >= 0) setTour(-1); setPlay(false); xCls = h.cls;
  const v = h.series.map((x) => x.km2), top = Math.max(...v), peak = h.series[v.indexOf(top)].date, pk = dates.indexOf(peak);
  hotSel = { b }; b.classList.add('on'); b.setAttribute('aria-expanded', 'true'); setCard(true);
  $('i', probe).style.background = cls.c; $('b', probe).textContent = `${cls.name} hotspot`;
  $('small', probe).textContent = `Peak ${top.toFixed(1)} km² on ${fmt(peak, false)} in this 6 km block`;
  live.textContent = `${cls.name} hotspot: peak ${top.toFixed(1)} square kilometres on ${fmt(peak)}, in this 6 km block.`;
  probe.classList.add('on'); placeHot();
  fly({ center: at, zoom: 11.6, pitch: is3D ? 58 : 0, bearing: map.getBearing() + 25 }, 2200); showDate(pk > 0 ? pk : dateIdx);
}
function placeHot() {                               // beside the dot; flipped to its other side near an edge
  if (!hotSel) return; const r = hotSel.b.getBoundingClientRect(), w = probe.offsetWidth || 240, hgt = probe.offsetHeight || 50;
  let x = r.right + 14, y = r.top - 8; if (x + w > innerWidth - 12) x = r.left - w - 14; if (y + hgt > innerHeight - 12) y = innerHeight - hgt - 12;
  probe.style.left = `${Math.max(12, x)}px`; probe.style.top = `${Math.max(12, y)}px`;
}
// In Change, Sample locations and California views the panel at the top left stays shut until a dot is clicked (a change hotspot, a sample or California
// location). A click anywhere else, Esc, a change of view or leaving Explore shuts it again, and lets go of the dot. Satellite and Radar
// views have no dots, so their panel always shows (v3.css), and so does the guided tour's. Only a panel that will show rises in on a
// change of view, so a shut one never flashes. Its height is held above the dock (--x-room), so on a narrow or short screen it
// scrolls rather than running under the controls.
function setCard(on) { cardOn = on; $('#xCard').classList.toggle('shut', !on); if (on) fitCard(); }
function fitCard() {                              // the room down to the highest control below the card that shares its columns (the dock, the minimap)
  const c = $('#xCard'), l = c.offsetLeft, r = l + c.offsetWidth;
  let bottom = c.offsetParent ? c.offsetParent.clientHeight : innerHeight;
  for (const el of [$('.x-dock'), $('.x-mini')]) {
    if (!el?.offsetParent || getComputedStyle(el).display === 'none') continue;      // laid out, not as it is caught mid-animation
    if (el.offsetLeft < r && el.offsetLeft + el.offsetWidth > l) bottom = Math.min(bottom, el.offsetTop);
  }
  const a = $('#map .maplibregl-ctrl-attrib');      // the map credits, when lifted over the dock into the card's columns
  if (a?.offsetParent && $('#map .maplibregl-ctrl-bottom-right').style.bottom) { const A = layBox(a, $('#map')); if (A.l < r && A.r > l) bottom = Math.min(bottom, A.t); }
  c.style.setProperty('--x-room', `${Math.max(48, bottom - c.offsetTop - 12)}px`);
}
// The map credits sit in MapLibre's bottom-right corner, under Explore's dock: lift them just above any dock control they would
// run under (opening the (i) widens them across the dock). Measured from layout, not from boxes caught mid-animation.
function layBox(el, root) { let x = 0, y = 0; for (let e = el; e && e !== root; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { l: x, t: y, r: x + el.offsetWidth, b: y + el.offsetHeight }; }
function fitAttrib() {
  const a = $('#map .maplibregl-ctrl-attrib'), box = a?.parentElement, was = box?.style.bottom; if (!box) return;
  box.style.bottom = '';
  const page = $('#p-explore');
  if (body.dataset.route === 'explore' && a.offsetParent && page) {
    const A = layBox(a, $('#map')); let lift = 0;
    const parts = $$('.x-dock > :not(.x-row), .x-dock > .x-row > *').filter((p) => p.offsetParent && p.offsetWidth && getComputedStyle(p).visibility !== 'hidden')
      .map((p) => layBox(p, page)).filter((p) => p.l < A.r && p.r > A.l).sort((p, q) => q.b - p.b);      // lowest first, so a stack is climbed in order
    for (const p of parts) if (p.t < A.b - lift && p.b > A.t - lift) lift = A.b - p.t + 8;
    if (lift) box.style.bottom = `${lift}px`;
  }
  if (box.style.bottom !== was) fitCard();
}
addEventListener('resize', () => { fitCard(); fitAttrib(); });
if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(() => { fitCard(); fitAttrib(); }); for (const el of [$('.x-dock'), $('.x-mini'), $('#xCard').offsetParent || $('#xCard').parentElement]) if (el) ro.observe(el); }
function shutCard() { setCard(false); if (hotSel) hideProbe(); if (SMP.sel) { SMP.sel = null; syncSampleSel(); renderExplore(); } if (CA.sel) { CA.sel = null; syncCA(); } }
document.addEventListener('click', (e) => {         // a click anywhere else closes the card (on the map itself, MapLibre's click below decides, so a drag does not)
  // the path is taken at dispatch, so a button the panel has since redrawn (a sample in its list, "All six locations") still counts as inside
  if (cur.route !== 'explore' || !(cardOn || hotSel) || e.composedPath().some((el) => el.matches?.('.hot, .smp, .x-card, .x-time, .maplibregl-canvas'))) return;
  shutCard();
});
function probeCentre() {                            // keyboard: the map was panned with the arrow keys, so read the change at its centre
  if (!map || !kbdNav || hotSel || cur.route !== 'explore' || (mode !== 2 && mode !== 4) || document.activeElement !== map.getCanvas()) return;
  const c = map.getContainer(), pt = { x: c.clientWidth / 2, y: c.clientHeight / 2 }, e = { point: pt, lngLat: map.unproject([pt.x, pt.y]), kbd: true };
  if (mode === 4) queueMC(e); else queueProbe(e);
}
function runProbe() {
  probeT = 0; if (hotSel) return; const e = probeAt; if (!e || cur.route !== 'explore' || mode !== 2 || dateIdx === 0 || map.isMoving()) { hideProbe(); return; }
  const d = dates[dateIdx], at = tileAt(e.lngLat.lng, e.lngLat.lat), t = at && probeTile(d, at.tx, at.ty);
  if (t?.loading) { t.loading.then(() => { if (probeAt === e) queueProbe(e); }); return; }
  const k = t ? classAt(t.im, at.px, at.py) : null, c = CLS.find((x) => x.k === k);
  if (e.kbd) { aim.classList.add('on'); live.textContent = c ? `Map centre: ${c.name}, changed between ${fmt(dates[0], false)} and ${fmt(d, false)}.` : 'Map centre: no change marked here.'; }
  if (!c) { probe.classList.remove('on'); if (!e.kbd) aim.classList.remove('on'); return; }
  $('i', probe).style.background = c.c; $('b', probe).textContent = c.name; $('small', probe).textContent = `changed between ${fmt(dates[0], false)} and ${fmt(d, false)}`;
  const w = probe.offsetWidth || 220, hgt = probe.offsetHeight || 50;      // below and right of the pointer; flipped to the other side near an edge
  let x = e.point.x + 18, y = e.point.y + 18; if (x + w > innerWidth - 12) x = e.point.x - w - 14; if (y + hgt > innerHeight - 12) y = e.point.y - hgt - 14;
  probe.style.left = `${Math.max(12, x)}px`; probe.style.top = `${Math.max(12, y)}px`; probe.classList.add('on');
}
function queueProbe(e) { probeAt = e; if (!probeT) probeT = requestAnimationFrame(runProbe); }
function initProbe() {
  map.on('mousemove', (e) => { if (cur.route !== 'explore' || hotSel) return; if (mode === 2) { aim.classList.remove('on'); queueProbe(e); } else if (mode === 4) { aim.classList.remove('on'); queueMC(e); } });
  map.on('mouseout', () => { probeAt = null; mcAt = null; hideReadout(); });
  map.on('movestart', hideReadout);
  map.on('move', placeHot);                         // an open hotspot card rides along with its dot
  map.on('moveend', probeCentre);
  const cv = map.getCanvas();                       // only keyboard moves get the centre readout, not a drag with the mouse
  cv.addEventListener('keydown', () => { kbdNav = true; }); cv.addEventListener('pointerdown', () => { kbdNav = false; }); cv.addEventListener('blur', hideReadout);
  map.on('click', (e) => {                          // a click on the map closes an open hotspot card; on touch, which has no hover, a tap shows the readout for a moment
    if (mode === 5 && map.getLayer('ca-pts') && map.queryRenderedFeatures(e.point, { layers: ['ca-pts'] }).length) return;      // the dot's own click opens it
    if (cardOn || hotSel) { shutCard(); return; }
    if (!TOUCH || cur.route !== 'explore' || (mode !== 2 && mode !== 4)) return; if (mode === 4) queueMC(e); else queueProbe(e); clearTimeout(initProbe.t); initProbe.t = setTimeout(hideReadout, 2600);
  });
}
$('#xMiniImg').addEventListener('click', (e) => { const r = e.currentTarget.getBoundingClientRect(); if (tourI >= 0) setTour(-1); fly({ center: llOf((e.clientX - r.left) / r.width / 1.024, (e.clientY - r.top) / r.height / 1.024) }, 1500); });
function placeSeg() {                              // the highlight follows the chosen view, on either row when the bar wraps (phones)
  const b = $('#xModes button.on'), pill = $('#xModes .seg-pill'); if (!b) return;
  pill.style.left = `${b.offsetLeft}px`; pill.style.width = `${b.offsetWidth}px`; pill.style.top = `${b.offsetTop}px`; pill.style.height = `${b.offsetHeight}px`;
}
function setMode(m) {
  if (tourI >= 0) { tourI = -1; $('#xTourBtn').classList.remove('on'); $('#xTour').hidden = true; $('#xCard').classList.remove('touring'); }
  const was = mode; if (was !== m) shutCard(); mode = m; if (m === 2 && dateIdx === 0) dateIdx = dates.length - 1;       // the first scan has no changes to show
  if (m === 3) { loadSamples(); if (was !== 3 && SMP.idx && !SMP.sel) fitSamples(); }
  if (m === 4) loadMC();
  if (m === 5) loadCA();
  if (m !== 2) hideProbe(); else loadMask(dates[dateIdx]);
  renderExplore(); placeSeg();
  if (was !== m && !reduced && cur.route === 'explore') {      // the panel's words and the legend rise in with the new view, while the map cross-fades
    for (const el of [m < 2 ? $('#xCard') : null, $('.x-legend')]) el?.animate([{ opacity: 0, transform: 'translateY(8px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'none' }], { duration: 520, easing: 'cubic-bezier(.22, .8, .24, 1)' });
  } if (cur.route === 'explore') { applyLook(MODE_LOOK[m], 800).then(preloadScans); }
}
function setPlay(on) {
  playing = on; clearTimeout(playT); const b = $('#xPlay'); b.dataset.state = on ? 'playing' : 'paused'; b.setAttribute('aria-label', on ? 'Pause' : 'Play through the scans');
  if (on) stepPlay();
}
async function stepPlay() {                         // paced by the picture: step, wait for the fade to finish, hold, step again
  if (!playing) return; const n = (dateIdx + 1) % dates.length; await showDate(n); if (!playing) return;
  if (map) { const nn = (n + 1) % dates.length; if (look.radar > 0) ensure('radar', nn); if (look.change > 0) ensure('change', nn); }
  playT = setTimeout(stepPlay, 1300);
}
function set3D(on, move = true) {
  is3D = on; const b = $('#x3d'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); if (!map) return;
  map.setTerrain(on ? { source: 'dem', exaggeration: RELIEF } : null);
  if (move) map.easeTo({ pitch: on ? 58 : 0, bearing: on ? 30 : 0, duration: reduced ? 0 : 1200 });
}
let scrubAt = 0;
$('#xTime').addEventListener('input', (e) => {      // a quick drag across the dates gets quick fades, so the picture keeps up with the thumb; a single step gets the full one
  setPlay(false); const now = performance.now(), quick = now - scrubAt < 180; scrubAt = now; showDate(+e.target.value, quick ? 160 : 450);
});
$('#xPlay').addEventListener('click', () => setPlay(!playing));
$$('#xModes button').forEach((b) => b.addEventListener('click', () => setMode(+b.dataset.mode)));
$('#x3d').addEventListener('click', () => set3D(!is3D));
$('#xHome').addEventListener('click', () => fly(poseFor('explore'), 1800));
$('#xIn').addEventListener('click', () => map?.zoomIn()); $('#xOut').addEventListener('click', () => map?.zoomOut());
function setHelp(on) { $('#xHelp').hidden = !on; const b = $('#xHelpBtn'); b.classList.toggle('on', on); b.setAttribute('aria-expanded', on); }
$('#xHelpBtn').addEventListener('click', () => setHelp($('#xHelp').hidden));
// full screen, as site-b's live-map frame had: the whole page goes full screen, so the map and its controls stay together
const fsEl = document.documentElement, fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
if (document.fullscreenEnabled || document.webkitFullscreenEnabled) fsEl.classList.add('can-fs');
function toggleFs() {
  try {
    if (fsOn()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else { const r = (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl); r?.catch?.(() => {}); }
  } catch { /* refused: stay as we are */ }
}
function syncFs() { const on = fsOn(), b = $('#xFs'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); b.title = on ? 'Leave full screen (F)' : 'Full screen (F)'; }
$('#xFs').addEventListener('click', toggleFs); document.addEventListener('fullscreenchange', syncFs); document.addEventListener('webkitfullscreenchange', syncFs);

$$('#cmpSeg button').forEach((b) => b.addEventListener('click', () => {      // June against October: radar, or what the change map makes of it
  const chg = b.dataset.cmp === 'change'; $$('#cmpSeg button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
  $('#cmpAfter').src = `img/${chg ? 'cmp_change' : 'cmp_after'}.webp`; $('#cmpRight').textContent = chg ? 'Change since Jun 23' : 'Oct 21';
}));

// ---------------------------------------------------------------- EXPLORE: the guided tour
const TOUR = [
  { title: 'NISAR over the Sanjiang Plain', mode: 1, pose: () => poseFor('explore'), text: 'One of China’s main grain bases. The straight edges are fields and canals, cut into what was once continuous wetland. The tour visits five places the radar picks out.' },
  { title: 'Honghe wetland reserve', mode: 1, pose: () => ({ center: [133.6727, 47.7915], zoom: 11.4, pitch: 62, bearing: 45 }), text: 'A piece of the marsh that covered the plain before it was drained. No field grid here: on the radar it is one dark, unbroken patch among the checkerboard, and it stays that way through the season.' },
  { title: 'Paddies fill with crop', mode: 2, cls: 'water_loss', date: '2026-09-27', pose: () => ({ center: [133.2855, 47.8661], zoom: 11.3, pitch: 60, bearing: 70 }), text: 'Violet marks fields whose radar return started at open-water level in June and climbed as rice grew up through the water. By September 27 that is 28.9 km² of this 6 by 6 km block.' },
  { title: 'Water under the stems', mode: 2, cls: 'flooded_forest', date: '2026-10-21', pose: () => ({ center: [132.8198, 47.8747], zoom: 11.2, pitch: 62, bearing: 15 }), text: 'Teal marks ground where HH jumped: the pulse bounces off standing water and then off stalks, straight back to the satellite. A camera cannot see this.' },
  { title: 'Fields back to water', mode: 2, cls: 'water_gain', date: '2026-09-15', pose: () => ({ center: [133.0143, 48.3282], zoom: 11.2, pitch: 60, bearing: 130 }), text: 'Blue marks fields whose HV dropped to water level: flooded again, or harvested and left smooth. Step through the dates and the blue comes and goes.' },
  { title: 'Harvest', mode: 2, cls: 'canopy_loss', date: '2026-09-15', pose: () => ({ center: [133.5834, 48.3574], zoom: 11.3, pitch: 60, bearing: 100 }), text: 'Red marks ground where HV fell as fields were cut or cleared. It is the smallest class in the scene. Use the date slider to see which fields drop out first.' },
];
let tourI = -1;
function setTour(i) {
  tourI = i; const on = i >= 0, b = $('#xTourBtn'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); $('#xTour').hidden = !on; $('#xCard').classList.toggle('touring', on);
  if (!on) { renderExplore(); return; }
  setCard(false); hideProbe();
  const s = TOUR[i]; setPlay(false); if (s.cls) xCls = s.cls; const di = s.date ? dates.indexOf(s.date) : -1;
  mode = s.mode; if (di >= 0) dateIdx = di; else if (mode === 2 && dateIdx === 0) dateIdx = dates.length - 1;
  renderExplore(); placeSeg(); fly(s.pose(), 3000); applyLook(MODE_LOOK[mode], 1200);
}
$('#xTourBtn').addEventListener('click', () => setTour(tourI >= 0 ? -1 : 0));
$('#xTourPrev').addEventListener('click', () => setTour(Math.max(0, tourI - 1)));
$('#xTourNext').addEventListener('click', () => setTour(tourI + 1 >= TOUR.length ? -1 : tourI + 1));
$('#xTourEnd').addEventListener('click', () => { setTour(-1); fly(poseFor('explore'), 2000); });

// ---------------------------------------------------------------- keys, resize
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!sheet.hidden) openSheet(false); else if (!$('#xHelp').hidden) setHelp(false); else if (cur.route === 'explore' && (cardOn || hotSel)) shutCard(); else closePin(true); return; }
  if (e.target.closest('input, .bar') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (cur.route === 'explore' && !e.target.closest('.maplibregl-canvas')) {
    if (e.code === 'Space') { e.preventDefault(); setPlay(!playing); }
    else if (e.key === 'ArrowLeft') { setPlay(false); showDate(Math.max(0, dateIdx - 1)); }
    else if (e.key === 'ArrowRight') { setPlay(false); showDate(Math.min(dates.length - 1, dateIdx + 1)); }
    else if ('123456'.includes(e.key)) setMode(+e.key - 1);
    else if (e.key.toLowerCase() === 't') setTour(tourI + 1 >= TOUR.length ? -1 : tourI + 1);
    else if (e.key.toLowerCase() === 'o') fly(poseFor('explore'), 1800);
    else if (e.key === '?') setHelp($('#xHelp').hidden);
    else if (e.key.toLowerCase() === 'f' && fsEl.classList.contains('can-fs')) toggleFs();
  }
});
let rzT = 0;
addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { navState(); placeSeg(); if (cur.route === 'explore') renderExplore(); buildSeason(); renderRes(); onHomeScroll(); if (map && cur.route === 'home' && homeWin === 'plains' && pinZoomed < 0) map.jumpTo(plainsPose()); placePins(); }, 160); });

// ---------------------------------------------------------------- team
$('#teamGrid').innerHTML = TEAM.map((m) => `<div class="member" data-a><b>${m.name}</b><span>${m.role || ''}</span>${m.link ? `<a class="m-link" href="${m.link.href.replace(/&/g, '&amp;')}" target="_blank" rel="noopener">${m.link.text}</a>` : ''}</div>`).join('');

// ---------------------------------------------------------------- go
if (new URLSearchParams(location.search).has('timerframes')) window.__v3 = { get map() { return map; }, get stage() { return stage; }, get win() { return homeWin; }, op, look, plainsPose, poseFor, storyTop };
const eventsReady = fetch(DATA + 'events.json').then((r) => r.json()).then((e) => { hot = Object.fromEntries((e.hotspots || []).map((h) => [h.id, h])); }).catch((e) => console.warn('hotspot data unavailable', e));
onRoute();
initMap();
document.fonts?.ready.then(() => { navState(); placeSeg(); });
Promise.all([fetch(DATA + 'dates.json').then((r) => r.json()), fetch(DATA + 'changes.json').then((r) => r.json())]).then(([d, c]) => {
  dates = d.dates.map((x) => x.date); rows = dates.map((dt) => c.dates.find((r) => r.date === dt) || {}); thr = c.threshold_db ?? thr;
  $$('[data-fill="thr"]').forEach((el) => { el.textContent = thr; });
  dateIdx = Math.min(dateIdx, dates.length - 1); sIdx = dates.length - 1; buildSeason(); renderExplore(); setHud(stage?.pass || 0);
}).catch((e) => console.warn('scan data unavailable', e));

// ---------------------------------------------------------------- glass outlines
// The glint runs once round each outlined box, the first time the box is on screen: in view, on the page being shown, on a story page
// that has arrived, and outlined at all (the top bar only has its outline on Explore). v3.css keeps the sweep paused until .gl-on.
var glintIO = null; const glintIn = new Set();
function glintRun() {
  if (!glintIO) return;
  for (const el of glintIn) {
    const pg = el.closest('.page'), sp = el.closest('.story-page');
    if ((pg && !pg.classList.contains('shown')) || (sp && !sp.classList.contains('in')) || getComputedStyle(el, '::before').content === 'none') continue;
    el.classList.add('gl-on'); glintIn.delete(el); glintIO.unobserve(el);
  }
}
glintIO = new IntersectionObserver((es) => { es.forEach((e) => (e.isIntersecting ? glintIn.add(e.target) : glintIn.delete(e.target))); glintRun(); }, { threshold: 0.3 });
$$('.info, .x-time, .seg, .x-legend, .x-mini, .hud, .rail, .chips li, .member, .story-dots, .menu-btn, .nav-bar, .btn.ghost, .stats li, .steps li').forEach((el) => glintIO.observe(el));
