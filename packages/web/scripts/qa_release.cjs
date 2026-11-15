// Release QA for the deployed (or locally served dist/public) app. Not a unit test: it drives a real browser.
//   node packages/web/scripts/qa_release.cjs <base url>        e.g. https://sar-world-2026.web.app/  or  http://localhost:8768/
// Needs Playwright (`require('playwright')`, plus its Chromium). Exit 1 if any check fails.
//
// What it checks (desktop 1440x900 and phone iPhone 13):
//   endpoints   key JSON files return application/json and parse; sampled map tiles, radar scans, chips and the 3D model decode
//   results     the results panel: 4 cards, SegViT card, approved wording, no "0.5 is chance"
//   sanjiang    all six inspectors: location = index.json, chart points = the valid values in the inspector JSON, dB axis,
//               Jun 23 marked as not used, score wording, state, evidence chips decode, every evidence gap listed
//   mapcheck    both layers switch, legend changes, tiles requested come back 200 and decode, exploratory wording present
//   california  six examples: coordinates, CDL 2025 class/code, 12-date axis, chart points = valid values; a deliberately
//               injected missing scan stays a gap (11 points, no 0 dB) and is named in the panel
//   regions     Sanjiang -> California -> Sanjiang -> California -> Sanjiang, reopening inspectors each time
//   health      no page errors, no 4xx/5xx or failed requests on the site's own host, no horizontal overflow
// Requests to other hosts (map imagery, elevation, fonts) are reported separately: they fail in a sandbox with no internet.
const { chromium, devices } = require('playwright');

const BASE = (process.argv[2] || 'http://localhost:8768/').replace(/index\.html$/, '').replace(/([^/])$/, '$1/');
const HOST = new URL(BASE).host;
const res = []; const rec = (ok, name, detail = '') => { res.push({ ok, name, detail }); };
let boot = null;      // reference data is fetched inside the browser (Node's fetch ignores a proxy; the browser's does not)
const J = (p) => boot.evaluate((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); }), BASE + p);

(async () => {
  const b = await chromium.launch(); boot = await b.newPage(); await boot.goto(BASE + 'data/sanjiang/dates.json');
  const idx = await J('data/sanjiang/samples/index.json'), ex = await J('data/sacramento/examples.json');
  const insp = await Promise.all(idx.locations.map((l) => J('data/sanjiang/samples/' + l.file)));
  await boot.close();
  for (const [vp, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone', { ...devices['iPhone 13'] }]].filter(([n]) => !process.env.QA_ONLY || process.env.QA_ONLY === n)) {      // QA_ONLY=desktop|phone runs one viewport (two processes in parallel are faster on a remote site)
    const T = (n) => `${vp}: ${n}`;
    const ctx = await b.newContext(opts); const p = await ctx.newPage();
    const own = { bad: [], failed: [], tiles: { ok: 0, bad: 0 } }, ext = new Set(), errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    const cons = []; p.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /shader|WebGL|THREE/i.test(m.text()))) { const t = m.text(); if (!/Failed to load resource|AJAXError|Failed to fetch|net::ERR|GPU stall|GL Driver|ERR_TUNNEL/.test(t)) cons.push(t.slice(0, 160)); } });
    ctx.on('response', (r) => { const u = new URL(r.url()); if (u.host !== HOST) return; if (r.status() >= 400) own.bad.push(`${r.status()} ${u.pathname}`); else if (u.pathname.includes('/ml_layers/') && u.pathname.endsWith('.webp')) own.tiles.ok++; });
    ctx.on('requestfailed', (r) => { const u = new URL(r.url()); if (u.host === HOST) own.failed.push(`${u.pathname} ${r.failure()?.errorText}`); else ext.add(u.host); });
    const click = (s) => p.evaluate((x) => document.querySelector(x).click(), s);
    const settle = (ms = 1200) => p.waitForTimeout(ms);
    const txt = (s) => p.$eval(s, (e) => e.innerText);

    // ---------- landing + results panel
    await p.goto(BASE + '?timerframes', { waitUntil: 'load' }); await settle(3000);
    await p.$eval('#results', (e) => e.scrollIntoView()); await p.waitForSelector('#resStats li', { timeout: 20000 }).catch(() => {});
    const H0 = await p.evaluate(() => document.documentElement.scrollHeight); for (let y = 0; y < H0; y += 700) { await p.evaluate((v) => window.scrollTo(0, v), y); await p.waitForTimeout(120); }      // the whole landing page, so the satellite scene (shaders) loads
    rec((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, T('landing: no horizontal overflow'));
    const R = await p.evaluate(() => ({ hidden: document.querySelector('#results')?.hasAttribute('hidden'), cards: document.querySelectorAll('#resStats li').length, stats: document.querySelector('#resStats')?.innerText || '', bars: document.querySelectorAll('#resChart rect.rng').length, section: document.querySelector('#results')?.innerText || '' }));
    rec(!R.hidden && R.cards === 4 && R.bars === 4, T('results panel: 4 cards, 4 bars'), JSON.stringify({ hidden: R.hidden, cards: R.cards, bars: R.bars }));
    rec(/SegViT/.test(R.stats) && /no established full-budget pretraining benefit/.test(R.stats) && /Unequal training pools/.test(R.stats), T('results: SegViT card with caveats'));
    rec(/similar reference-map agreement/.test(R.section) && /SegViT scored higher under a protocol using spatial neighbourhoods and a larger training-label pool/.test(R.section), T('results: approved full-budget wording'));
    rec(/0\.5 balanced accuracy, which is chance; these controls did not reveal label-predictive leakage/.test(R.stats), T('results: shuffled-label wording (balanced accuracy)'));
    rec(!/0\.5 is chance/.test(R.section) && !/not coming from a leak/.test(R.section) && !/exactly chance/.test(R.section), T('results: no unsupported chance/leak claims'));
    rec(!/test block/i.test(R.section) && /evaluation blocks/.test(R.section), T('results: "evaluation block (out-of-fold)" wording'));

    // ---------- endpoints (in-page so the same network path is used)
    if (vp === 'desktop') {
      const E = await p.evaluate(async (urls) => {
        const out = [];
        for (const u of urls) { try { const r = await fetch(u); const ct = r.headers.get('content-type') || ''; let ok = r.ok && /json/.test(ct); if (ok) await r.clone().json(); out.push([u, r.status, ct, ok]); } catch (e) { out.push([u, 0, String(e), false]); } }
        return out;
      }, ['data/sanjiang/dates.json', 'data/sanjiang/changes.json', 'data/sanjiang/events.json', 'data/sanjiang/samples/index.json', 'data/sanjiang/samples/region_manifest.json', 'data/sanjiang/samples/metrics/E1.json', 'data/sanjiang/samples/EVIDENCE_MERGE.json',
        'data/sanjiang/ml/final_results.json', 'data/sanjiang/ml/E1_blocks.geojson', 'data/sanjiang/ml_layers/layers_manifest.json', 'data/sanjiang/ml_layers/index.json', 'data/sacramento/points_index.json', 'data/sacramento/examples.json', 'data/sacramento/SOURCE.json', 'data/sacramento/package/export/region_manifest.json']);
      const badE = E.filter((e) => !e[3]); rec(badE.length === 0, T(`endpoints: ${E.length} JSON files are 200, JSON content-type and parse`), JSON.stringify(badE));
      const D = await p.evaluate(async (base) => {
        const sums = (await (await fetch('data/sanjiang/ml_layers/SHA256SUMS')).text()).split('\n').map((l) => l.split(/\s+/)[1]).filter(Boolean);
        const dates = (await (await fetch('data/sanjiang/dates.json')).json()); const ds = (Array.isArray(dates) ? dates : (dates.dates || [])).map((d) => (typeof d === 'string' ? d : d.date || d.d));
        const urls = [...sums.filter((_, i) => i % 40 === 0).map((f) => 'data/sanjiang/ml_layers/' + f), ...ds.slice(0, 3).map((d) => `data/sanjiang/radar_scans/${d}.webp`), 'data/sanjiang/change_masks/2026-06-23.webp', 'img/hero.webp', 'img/poster.webp', 'img/pol_both.webp'];
        const out = [];
        for (const u of urls) { try { const r = await fetch(u); const bm = await createImageBitmap(await r.blob()); out.push([u, r.status, bm.width, bm.height]); } catch (e) { out.push([u, 0, 0, 0]); } }
        const g = await fetch('models/nisar.glb'); const head = new Uint8Array((await g.arrayBuffer()).slice(0, 4)); out.push(['models/nisar.glb', g.status, String.fromCharCode(...head), 0]);
        return out;
      }, BASE);
      const badD = D.filter((d) => d[1] !== 200 || (d[0].endsWith('.glb') ? d[2] !== 'glTF' : !(d[2] > 0 && d[3] > 0))); rec(badD.length === 0, T(`endpoints: ${D.length} sampled tiles, scans, images and the model decode`), JSON.stringify(badD));
    }

    // ---------- Explore: Sanjiang inspectors
    await p.goto(BASE + '?timerframes#/explore', { waitUntil: 'load' }); await settle(5000);
    const openSanjiang = async (k) => {
      await p.waitForSelector('.smp:not(.ca-smp)', { state: 'attached', timeout: 40000 }).catch(() => {});      // the markers arrive after the sample files and the map, slower on a remote site
      await p.evaluate((i) => document.querySelectorAll('.smp:not(.ca-smp)')[i].click(), k);
      await p.waitForFunction(() => /Model score: \d\.\d\d/.test(document.querySelector('#xInsp').innerText), null, { timeout: 15000 }).catch(() => {});
      await p.$$eval('#xInsp .x-ev img', (l) => l.forEach((i) => { i.loading = 'eager'; })); await settle(1400);
    };
    const checkSanjiang = async (k, tag) => {
      const L = idx.locations[k], d = insp[k], r = d.radar, n = r.dates.length;
      await openSanjiang(k);
      const meta = await txt('#xMeta'), body = await txt('#xInsp');
      const expectPts = r.hh_db.filter((v, i) => r.valid?.[i] !== false && v != null).length, expectOff = r.used_by_model.filter((u, i) => u === false && r.valid[i] !== false).length;
      const G = await p.evaluate(() => ({ hh: document.querySelectorAll('#xInspChart circle.hh').length, hv: document.querySelectorAll('#xInspChart circle.hv').length, off: document.querySelectorAll('#xInspChart circle.hh.off').length, axis: [...document.querySelectorAll('#xInspChart text.ax')].map((e) => e.textContent), excl: document.querySelectorAll('#xInspChart rect.excl').length,
        chips: [...document.querySelectorAll('#xInsp .x-ev img')].map((i) => [i.complete, i.naturalWidth]), gaps: [...document.querySelectorAll('#xInsp .x-ev-gaps li')].map((l) => l.textContent), pre: !![...document.querySelectorAll('#xInsp .x-ev-sub')].find((e) => /Earlier optical context, before the NISAR series begins/.test(e.textContent)) }));
      const ok = (c, n2, det = '') => rec(c, T(`sanjiang ${k + 1} ${tag}: ${n2}`), det);
      ok(meta.includes(L.lonlat[1].toFixed(4)) && meta.includes(L.lonlat[0].toFixed(4)), 'location = index.json lon/lat', meta);
      ok(G.hh === expectPts && G.hv === expectPts, `chart has ${expectPts} HH and HV points (valid values in the inspector JSON)`, JSON.stringify(G));
      ok(G.axis.includes('dB') && G.axis[G.axis.length - 1] && /Jun 23/.test(G.axis.join(' ')) && /Oct 21/.test(G.axis.join(' ')), 'dB unit and Jun 23 to Oct 21 axis', G.axis.join(','));
      ok(G.excl === 1 && G.off === expectOff && /not used by the model/.test(body), 'Jun 23 marked shown, not used by the model');
      const sc = d.model.score_rice.toFixed(2);
      ok(body.includes(`Model score: ${sc}`) && /not a calibrated probability/.test(body) && /Full-season result, using scans through 21 Oct 2026/.test(body), 'score wording (uncalibrated, full season)');
      ok(/2017 to 2019 map: (rice|maize or soy)/.test(body) && /State: (consistent|review|insufficient evidence) \(rule-based demonstration\)/.test(body) && /Applicability: not assessed/.test(body) && /Agreement means agreement with the 2017 to 2019 map, not verified 2026 truth/.test(body), 'reference, rule-based state, applicability, agreement wording');
      ok(G.chips.length === d.evidence.length && G.chips.every((c) => c[0] && c[1] > 0), `${d.evidence.length} optical chips present and decoded`, JSON.stringify(G.chips.filter((c) => !c[0] || !c[1]).length) + ' broken');
      ok(G.gaps.length === d.evidence_gaps.length && d.evidence_gaps.every((g) => G.gaps.some((t) => t.includes(g.reason.slice(0, 30)))), `${d.evidence_gaps.length} evidence gaps listed with their reasons`, G.gaps.join(' | ').slice(0, 200));
      ok(G.pre === d.evidence.some((e) => e.kind === 'pre_season') && /not validation and not 2026 truth/.test(body) && /Copernicus Sentinel data 2026/.test(body), 'pre-season strip only if present; context-not-truth wording; credit');
      await p.keyboard.press('Escape'); await settle(500);
    };
    await click('#xModes button[data-mode="3"]'); await settle(3500);
    for (let k = 0; k < 6; k++) await checkSanjiang(k, '');

    // ---------- Map check
    await click('#xModes button[data-mode="4"]'); await settle(4000);
    const mc1 = await p.evaluate(() => { const m = window.__v3.map; return { s: m.getLayoutProperty('mc-rice_score_2026', 'visibility'), r: m.getLayoutProperty('mc-review_state_2026', 'visibility'), leg: document.querySelector('#xLegend').innerText, card: document.querySelector('#xCard').innerText }; });
    await click('.x-mc-tabs button[data-l="review_state_2026"]'); await settle(3500);
    const mc2 = await p.evaluate(() => { const m = window.__v3.map; return { s: m.getLayoutProperty('mc-rice_score_2026', 'visibility'), r: m.getLayoutProperty('mc-review_state_2026', 'visibility'), leg: document.querySelector('#xLegend').innerText, card: document.querySelector('#xCard').innerText }; });
    rec(mc1.s === 'visible' && mc1.r === 'none' && mc2.s === 'none' && mc2.r === 'visible', T('map check: layers switch one at a time'));
    rec(/0 to 100/.test(mc1.leg) && /Review: rule-based flag, not validated/.test(mc2.leg), T('map check: legend follows the layer'), mc1.leg + ' || ' + mc2.leg);
    rec(/Exploratory U-Net, not SegViT, E1 or E2/.test(mc1.card) && /reported out-of-fold model scores, not a deployed model/.test(mc1.card) && /Not a calibrated probability/.test(mc1.card) && /three-class U-Net/.test(mc1.card), T('map check: exploratory three-class U-Net, reported out-of-fold, uncalibrated'));
    rec(/Reported provenance, not independently verified/.test(mc1.card) && /not tuned or validated/.test(mc2.card) && /rule-based, not validated/.test(mc2.card) && /It marks a place to inspect, not a finding that rice stopped/.test(mc2.card), T('map check: provenance caveat, fixed unvalidated review threshold'));
    rec(!/0\.89|0\.85[6-9]|0\.898|0\.040/.test(mc1.card + mc2.card), T('map check: no SegViT/C1/E1/E2 numbers on the layers'));
    // the layers' tiles: those the browser asked for came back 200, and a few decode
    await p.evaluate(() => window.__v3.map.jumpTo({ center: [133.29, 47.87], zoom: 11.5, pitch: 0, bearing: 0 })); await settle(4000);
    rec(own.tiles.ok > 0 && own.bad.filter((u) => u.includes('ml_layers')).length === 0, T(`map check: ${own.tiles.ok} layer tiles requested by the map, all 200`), own.bad.filter((u) => u.includes('ml_layers')).join(','));

    // ---------- California: six examples + injected gap
    const caOpen = async (k) => { await p.waitForSelector('.x-insp .x-smp-list button, #xCaBack', { timeout: 40000 }).catch(() => {});
      if (!(await p.$('.x-insp .x-smp-list button'))) { await click('#xCaBack'); await p.waitForSelector('.x-insp .x-smp-list button', { timeout: 8000 }).catch(() => {}); }      // a returning visit restores the last open point
      await p.evaluate((i) => document.querySelectorAll('.x-insp .x-smp-list button')[i].click(), k); await p.waitForSelector('#xInspChart circle', { timeout: 15000 }).catch(() => {}); await settle(500); };
    const caBack = async () => { await click('#xCaBack'); await p.waitForSelector('.x-insp .x-smp-list button', { timeout: 8000 }).catch(() => {}); };
    await click('#xModes button[data-mode="5"]'); await settle(4500);
    const C0 = await p.evaluate(() => { const m = window.__v3.map, c = m.getCenter(); return { c: [c.lng, c.lat], dots: m.getLayoutProperty('ca-pts', 'visibility'), n: document.querySelectorAll('.x-insp .x-smp-list button').length, markers: [...document.querySelectorAll('.ca-smp')].filter((e) => getComputedStyle(e).opacity === '1').length, slider: getComputedStyle(document.querySelector('.x-time')).display, card: document.querySelector('#xCard').innerText }; });
    rec(Math.abs(C0.c[0] + 121.92) < 0.3 && Math.abs(C0.c[1] - 39.5) < 0.3 && C0.dots === 'visible' && C0.n === 6 && C0.markers === 6, T('california: camera in the Sacramento Valley, dots on, six examples'), JSON.stringify(C0).slice(0, 160));
    rec(/June to October 2026 NISAR radar observations with historical USDA CDL 2025 reference labels\. Reference labels are not independently verified 2026 crop ground truth\./.test(C0.card) && !/prediction|accuracy|macro-F1/i.test(C0.card), T('california: required wording, no model results'));
    for (let k = 0; k < 6; k++) {
      const P = ex.points[k], r = P.radar; await caOpen(k);
      const meta = await txt('#xMeta'), body = await txt('#xInsp');
      const exp = r.hh_db.filter((v, i) => r.valid[i] && v != null).length;
      const G = await p.evaluate(() => ({ hh: document.querySelectorAll('#xInspChart circle.hh').length, hv: document.querySelectorAll('#xInspChart circle.hv').length, axis: [...document.querySelectorAll('#xInspChart text.ax')].map((e) => e.textContent), ys: [...document.querySelectorAll('#xInspChart circle.hh')].map((c) => +c.getAttribute('cy')) }));
      const okc = (c, n2, det = '') => rec(c, T(`california ${k + 1} ${P.cdl_2025_class}: ${n2}`), det);
      okc(meta.includes(P.id) && meta.includes(P.lat.toFixed(4)) && meta.includes(Math.abs(P.lon).toFixed(4)), 'id and coordinates', meta);
      okc(P.lat > 39.3 && P.lat < 39.7 && P.lon > -122.2 && P.lon < -121.6, 'coordinates inside the Colusa-Glenn grid');
      okc(body.includes(`USDA CDL 2025: ${P.cdl_2025_class} (code ${P.cdl_2025_code})`) && /2025 label, one season before the radar; not a verified 2026 crop/.test(body), 'original CDL 2025 class and code, labelled as a 2025 reference');
      okc(r.dates.length === 12 && G.hh === exp && G.hv === exp && /Jun 4/.test(G.axis.join(' ')) && /Oct 26/.test(G.axis.join(' ')) && G.axis.includes('dB'), `12-date axis, ${exp} HH and HV points, dB`, JSON.stringify({ hh: G.hh, axis: G.axis }));
      okc(new RegExp(`${r.dates.length - r.n_missing - r.n_not_extracted} of ${r.dates.length} scans valid`).test(body) && /June to October 2026 NISAR radar observations with historical USDA CDL 2025/.test(body) && /not a detected map error or a confirmed crop change/.test(body), 'scan count and historical-reference wording');
      await caBack();
    }
    // injected missing scan: must stay a gap
    const inj = JSON.parse(JSON.stringify(ex)); const q = inj.points[0].radar; q.valid[3] = false; q.hh_db[3] = null; q.hv_db[3] = null; q.quality[3] = 'masked'; q.n_missing = 1;
    await p.route('**/data/sacramento/examples.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(inj) }));
    await p.reload({ waitUntil: 'load' }); await settle(5000); await click('#xModes button[data-mode="5"]'); await settle(4500); await caOpen(0);
    const GI = await p.evaluate(() => ({ hh: document.querySelectorAll('#xInspChart circle.hh').length, hv: document.querySelectorAll('#xInspChart circle.hv').length, d: document.querySelector('#xInspChart path.hh')?.getAttribute('d') || '', body: document.querySelector('#xInsp').innerText, ys: [...document.querySelectorAll('#xInspChart circle')].map((c) => +c.getAttribute('cy')) }));
    rec(GI.hh === 11 && GI.hv === 11 && (GI.d.match(/M/g) || []).length === 2 && /11 of 12 scans valid/.test(GI.body) && /gaps: .*masked/.test(GI.body) && !GI.ys.some((y) => !Number.isFinite(y)), T('california: an injected missing scan stays a gap (11 points, line broken, named, no fabricated value)'), JSON.stringify({ hh: GI.hh, subpaths: (GI.d.match(/M/g) || []).length, body: GI.body.slice(200, 420) }));
    await p.unroute('**/data/sacramento/examples.json');

    // ---------- region switching and reopening
    await p.reload({ waitUntil: 'load' }); await settle(5000);
    await click('#xModes button[data-mode="3"]'); await settle(3500); await checkSanjiang(2, 'after reload');
    await click('#xModes button[data-mode="5"]'); await settle(4000);
    const swC = await p.evaluate(() => ({ dots: window.__v3.map.getLayoutProperty('ca-pts', 'visibility'), sanjiangMarkers: [...document.querySelectorAll('.smp:not(.ca-smp)')].filter((e) => getComputedStyle(e).opacity === '1').length }));
    await caOpen(3); const body3 = await txt('#xInsp');
    rec(swC.dots === 'visible' && swC.sanjiangMarkers === 0 && /Fallow\/Idle Cropland/.test(body3), T('regions: Sanjiang -> California shows only California'));
    await click('#xModes button[data-mode="3"]'); await settle(4000);
    const swS = await p.evaluate(() => { const c = window.__v3.map.getCenter(); return { c: [c.lng, c.lat], dots: window.__v3.map.getLayoutProperty('ca-pts', 'visibility'), ca: [...document.querySelectorAll('.ca-smp')].filter((e) => getComputedStyle(e).opacity === '1').length, title: document.querySelector('#xTitle')?.textContent }; });
    rec(swS.c[0] > 132 && swS.c[0] < 134.5 && swS.dots === 'none' && swS.ca === 0, T('regions: California -> Sanjiang: camera returns, California hidden'), JSON.stringify(swS));
    await checkSanjiang(4, 'after region switch'); await checkSanjiang(0, 'reopened');
    await click('#xModes button[data-mode="5"]'); await settle(4000); await caOpen(5); await caBack(); await caOpen(5);
    rec(/Almonds/.test(await txt('#xInsp')), T('regions: California inspector reopens after switching back and forth'));
    await click('#xModes button[data-mode="1"]'); await settle(1500);
    rec(/What the radar shows/.test(await txt('#xTitle')) && (await p.$eval('#xInsp', (e) => !e.childElementCount)), T('regions: Radar view clean after leaving California'));

    // ---------- health
    const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const card = await p.evaluate(() => { const r = document.querySelector('#xCard').getBoundingClientRect(); return [r.left >= -1, r.right <= innerWidth + 1]; });
    rec(ov <= 1 && card[0] && card[1], T('layout: no horizontal overflow, panel inside the viewport'), `overflow ${ov}`);
    rec(errs.length === 0, T('health: no page errors'), errs.slice(0, 3).join(' | '));
    rec(cons.length === 0, T('health: no console errors or shader/WebGL warnings (blocked external requests excluded)'), [...new Set(cons)].slice(0, 3).join(' | '));
    rec(own.bad.length === 0 && own.failed.length === 0, T('health: no 4xx/5xx or failed requests on the site\'s own host'), [...own.bad, ...own.failed].slice(0, 8).join(', '));
    if (ext.size) console.log(`note (${vp}): requests to other hosts failed (expected in a sandbox with no internet): ${[...ext].join(', ')}`);
    await ctx.close();
  }
  await b.close();
  const bad = res.filter((r) => !r.ok);
  for (const r of res) if (!r.ok || process.env.QA_VERBOSE) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : '  <- ' + r.detail}`);      // QA_VERBOSE=1 lists the passes too
  console.log(`\n${res.length - bad.length}/${res.length} checks passed against ${BASE}`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('QA script error:', e); process.exit(2); });
