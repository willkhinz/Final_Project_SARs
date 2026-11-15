// Post-build check of the URL contract: the page fetches /data/..., /img/... and /models/..., so dist/public must hold
// src/data, src/img and src/models at exactly those paths (same files, same sizes), and every asset the built HTML and CSS
// point at must exist. A green rspack build does not catch a copy step that flattens or moves these folders; this does.
// Run after `rspack build` (package.json "build"). Exit 1 on any problem.
import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..'), SRC = join(WEB, 'src'), OUT = resolve(WEB, '../../dist/public');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const problems = [];
let n = 0;
for (const dir of ['data', 'img', 'models']) {
  if (!existsSync(join(OUT, dir))) { problems.push(`missing /${dir}/ in dist/public`); continue; }
  for (const f of walk(join(SRC, dir))) {
    const rel = relative(SRC, f), out = join(OUT, rel); n++;
    if (!existsSync(out)) problems.push(`missing /${rel}`);
    else if (statSync(out).size !== statSync(f).size) problems.push(`size differs: /${rel}`);
  }
}
// the files the app fetches first; named so a failure says what broke
for (const rel of ['data/sanjiang/dates.json', 'data/sanjiang/samples/index.json', 'data/sanjiang/samples/region_manifest.json', 'data/sanjiang/ml/final_results.json',
  'data/sanjiang/ml_layers/layers_manifest.json', 'data/sacramento/points_index.json', 'data/sacramento/examples.json', 'img/hero.webp', 'models/nisar.glb']) {
  if (!existsSync(join(OUT, rel))) problems.push(`missing key file /${rel}`);
}
// relative and root-relative asset references in the built page and stylesheet
for (const f of ['index.html', 'main.css'].filter((x) => existsSync(join(OUT, x)))) {
  const txt = readFileSync(join(OUT, f), 'utf8');
  for (const m of txt.matchAll(/(?:src|href)="([^"#?:]+\.(?:webp|png|jpg|jpeg|glb|json|svg|css|js))"|url\(["']?([^"')?:]+\.(?:webp|png|jpg|jpeg|svg))["']?\)/g)) {
    const ref = (m[1] || m[2]).replace(/^\.?\//, '');
    if (!existsSync(join(OUT, ref))) problems.push(`${f} points at /${ref}, which is not in dist/public`);
  }
}
if (problems.length) { console.error(`check_dist: ${problems.length} problem(s)\n  ` + problems.slice(0, 40).join('\n  ')); process.exit(1); }
console.log(`check_dist: OK (${n} files under /data, /img, /models match src; page and stylesheet references resolve)`);
