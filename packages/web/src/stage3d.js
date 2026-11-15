// The pinned 3D scene of the landing page. One canvas, scrubbed by scroll:
//   1. NISAR flies over the real radar swath (the whole baked scene, level-2 tiles baked by scripts/bake_site_images.py);
//      ahead of the beam the ground is a cloudy optical view, behind it the radar image is painted in.
//   2. Close-up of the spacecraft.
//   3. The swath lifts apart into its four data layers (Sentinel-2 colour, HH, HV, Copernicus terrain), then closes again into one
//      map: the HH and HV composite, shaded by the terrain.
// The NISAR satellite model (built to mission dimensions, see ../../nisar-model/) and its orbit and the clouds are illustrative, not to scale;
// the ground textures are the real data. If the model file cannot load, a hand-built stand-in is used instead.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/jsm/loaders/GLTFLoader.js';

const IMG = new URL('img/', import.meta.url).href, MODELS = new URL('models/', import.meta.url).href;   // the baked textures and the model (first made for site-b) live in v3's own img/ and models/
const MODEL_SPAN = 3.7;                                        // scene units across the solar wings
const W = 10, D = 10;                                           // the scene in scene units (100 x 100 km: the baked Sanjiang Plain window)
const AX = new THREE.Vector2(-0.23, -0.973).normalize();     // along-track on the ground (x east, z south): an ascending pass at 48 N heads north-north-west
const CX = new THREE.Vector2(0.973, -0.23).normalize();      // cross-track, pointing east
const GAP = 1.5, LAYERS = 4;                                  // exploded spacing; layer 0 = terrain (bottom) ... 3 = colour (top)
const SAT_LAT = 5.7, SAT_ALT = 4.5, SAT_SCALE = 0.6, S_END = 7.0, PASS_SECONDS = 11, S_PARK = 0.6;
const S_START = -9.5;                                           // where the first pass begins: well outside the view, so the satellite flies in instead of appearing
const LIGHT = new THREE.Vector3(-0.55, 0.6, -0.58).normalize();

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

const VERT = /* glsl */`
  uniform sampler2D tRelief; uniform float uDisp;
  varying vec2 vUv; varying vec3 vW;
  void main() {
    vUv = uv; vec3 p = position; p.y += (texture2D(tRelief, uv).r - 0.46) * uDisp;
    vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D tRadar, tColor, tRelief, tHH, tHV, tBoth;
  uniform int uMode;
  uniform float uBright, uAlpha, uSweep, uFront, uTime, uRelief, uRim, uCombo;
  uniform vec3 uLight; uniform vec2 uAx;
  varying vec2 vUv; varying vec3 vW;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
  vec3 ramp(float h) {                                           // height tint: deep channels blue-black, terraces pale
    vec3 a = vec3(0.02, 0.05, 0.10), b = vec3(0.07, 0.25, 0.36), c = vec3(0.50, 0.66, 0.62), d = vec3(0.9, 0.95, 1.0);
    return h < 0.34 ? mix(a, b, h / 0.34) : h < 0.56 ? mix(b, c, (h - 0.34) / 0.22) : mix(c, d, clamp((h - 0.56) / 0.3, 0.0, 1.0));
  }
  void main() {
    vec4 rd = texture2D(tRadar, vUv);
    float aa = max(fwidth(rd.b), 1e-4), mask = smoothstep(0.5 - aa, 0.5 + aa, rd.b);
    if (mask < 0.004) discard;
    vec3 rl = texture2D(tRelief, vUv).rgb;
    vec2 nxy = rl.gb * 2.0 - 1.0;
    vec3 n = normalize(vec3(nxy.x, sqrt(max(1.0 - dot(nxy, nxy), 0.02)), nxy.y));
    float hill = clamp(1.0 + (dot(n, uLight) / uLight.y - 1.0) * uRelief, 0.2, 2.0);
    float hh = rd.r * 25.0 - 25.0, hv = rd.g * 25.0 - 30.0;
    float vhh = smoothstep(-10.5, -3.0, hh), vhv = smoothstep(-14.5, -8.6, hv);
    vec3 optical = texture2D(tColor, vUv).rgb, col;
    if (uMode == 0) col = optical * 1.15 * mix(1.0, hill, 0.55);
    // the HH and HV layers are the real channels, each on its own: the Polarization page's pictures (the August 10 scan, same 100 km
    // window), HH from black at -18 dB through red to white at 0 dB, HV from black at -21 dB through green to white at -8 dB
    else if (uMode == 1) col = texture2D(tHH, vUv).rgb * mix(1.0, hill, 0.35);
    else if (uMode == 2) col = texture2D(tHV, vUv).rgb * mix(1.0, hill, 0.35);
    else if (uMode == 3) col = ramp(rl.r) * hill;
    else {
      // hero: a two-channel radar composite (warm where HH leads: flooded forest; cool where HV leads), relief-shaded
      float lum = pow(mix(vhh, vhv, 0.5), 1.7);
      vec3 radar = lum * mix(vec3(0.74, 0.90, 1.0), vec3(0.72, 0.62, 1.0), smoothstep(-0.06, 0.2, vhh - vhv)) * mix(1.0, hill, 0.7) * 1.08;
      // once the four layers have closed again ("Four layers. One map."), the sheet shows HH and HV together: the Polarization page's
      // composite (red = HH, green = HV, blue = HH - HV), shaded by the terrain
      if (uCombo > 0.0) radar = mix(radar, texture2D(tBoth, vUv).rgb * mix(1.0, hill, 0.55) * 1.1, uCombo);
      float s = dot(vW.xz, uAx), behind = 1.0 - smoothstep(uSweep - 0.06, uSweep + 0.06, s);
      float cl = smoothstep(0.36, 0.7, fbm(vW.xz * 0.42 + vec2(uTime * 0.02, uTime * 0.007)));
      vec3 opt = mix(optical * 0.55, vec3(0.78, 0.81, 0.86) * (0.62 + 0.5 * fbm(vW.xz * 1.5 + 3.0 - uTime * 0.02)), cl * 0.95) * 0.82;
      col = mix(opt, radar, behind);
      col += vec3(0.4, 0.8, 1.0) * exp(-abs(s - uSweep) * 13.0) * uFront * 1.25;
    }
    float rim = smoothstep(0.5, 0.6, rd.b) * (1.0 - smoothstep(0.62, 0.9, rd.b));
    col += vec3(0.4, 0.8, 1.0) * rim * uRim;
    gl_FragColor = vec4(col * uBright, mask * uAlpha);
  }`;

function loadTexture(name, renderer) {
  return new Promise((res, rej) => new THREE.TextureLoader().load(IMG + name, (t) => {
    t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); res(t);
  }, undefined, rej));
}

function canvasTexture(size, draw, repeat) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (repeat) t.repeat.set(repeat[0], repeat[1]); t.anisotropy = 8; return t;
}

function makeEnvironment(renderer) {                             // a small studio: one hard key, warm fill, blue earth-glow from below
  const s = new THREE.Scene(); s.background = new THREE.Color(0x030304);
  const panel = (hex, k, w, h, p) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(p[0], p[1], p[2]); m.lookAt(0, 0, 0); s.add(m); };
  panel(0xffffff, 16, 5, 5, [7, 9, 5]); panel(0xc2e6ff, 4, 12, 3, [-9, 2, 6]); panel(0x6fa4ff, 2.2, 40, 40, [0, -12, 0]); panel(0xffffff, 2.5, 3, 12, [-2, 4, -10]);
  const pm = new THREE.PMREMGenerator(renderer), t = pm.fromScene(s, 0.04).texture; pm.dispose(); return t;
}

function buildSatellite() {
  const g = new THREE.Group();
  const foilBump = canvasTexture(256, (x, n) => {                // crinkled thermal blanket
    x.fillStyle = '#808080'; x.fillRect(0, 0, n, n);
    for (let i = 0; i < 900; i++) { const v = 90 + Math.random() * 90 | 0; x.fillStyle = `rgba(${v},${v},${v},.5)`; x.beginPath(); const px = Math.random() * n, py = Math.random() * n; x.moveTo(px, py); for (let k = 0; k < 3; k++) x.lineTo(px + (Math.random() - .5) * 46, py + (Math.random() - .5) * 46); x.fill(); }
  }, [2, 2]);
  const foil = new THREE.MeshStandardMaterial({ color: 0xb8c4d6, metalness: 1, roughness: 0.3, bumpMap: foilBump, bumpScale: 1.6, envMapIntensity: 1.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1c20, metalness: 0.6, roughness: 0.45 });
  const white = new THREE.MeshStandardMaterial({ color: 0xe9eaee, metalness: 0.1, roughness: 0.55 });
  const tube = new THREE.MeshStandardMaterial({ color: 0x2a2b30, metalness: 0.9, roughness: 0.35 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const strut = (a, b, r, mat = tube, parent = g) => { const d = new THREE.Vector3().subVectors(b, a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), mat); m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); parent.add(m); return m; };

  add(new THREE.BoxGeometry(0.62, 0.8, 0.62), foil, 0, 0, 0);                                  // bus
  add(new THREE.BoxGeometry(0.72, 0.1, 0.72), dark, 0, 0.45, 0);                               // instrument deck
  add(new THREE.BoxGeometry(0.3, 0.24, 0.5), white, -0.08, 0.62, 0);                           // radar feed
  add(new THREE.BoxGeometry(0.66, 0.06, 0.66), dark, 0, -0.43, 0);
  add(new THREE.CylinderGeometry(0.1, 0.16, 0.16, 20), white, 0.12, -0.52, 0.1);               // star tracker / antenna stubs
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 10), tube, -0.2, -0.6, -0.18);

  const cells = canvasTexture(256, (x, n) => {                   // solar cells
    x.fillStyle = '#0a1230'; x.fillRect(0, 0, n, n); x.strokeStyle = '#3a4c8a'; x.lineWidth = 2;
    for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo(i * 32, 0); x.lineTo(i * 32, n); x.moveTo(0, i * 32); x.lineTo(n, i * 32); x.stroke(); }
    x.strokeStyle = 'rgba(160,180,255,.25)'; x.lineWidth = 1; for (let i = 0; i < 16; i++) { x.beginPath(); x.moveTo(0, i * 16 + 8); x.lineTo(n, i * 16 + 8); x.stroke(); }
  }, [2, 5]);
  const solar = new THREE.MeshStandardMaterial({ map: cells, color: 0xffffff, metalness: 0.75, roughness: 0.28, envMapIntensity: 1.4 });
  for (const sgn of [-1, 1]) {
    const p = add(new THREE.BoxGeometry(0.7, 0.025, 1.75), [dark, dark, solar, dark, dark, dark], -0.05, -0.05, sgn * 1.32);
    p.rotation.z = -0.5;
    strut(new THREE.Vector3(0, -0.05, sgn * 0.31), new THREE.Vector3(-0.05, -0.05, sgn * 0.46), 0.025);
  }

  // 12 m mesh reflector on its boom: a shallow gold paraboloid facing the feed
  const R = 1.72, F = 2.6, C = new THREE.Vector3(1.9, 2.25, 0), feed = new THREE.Vector3(-0.08, 0.66, 0);
  const n = new THREE.Vector3().subVectors(feed, C).normalize();
  const dish = new THREE.Group(); dish.position.copy(C); dish.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); g.add(dish);
  const prof = []; for (let i = 0; i <= 18; i++) { const r = (R * i) / 18; prof.push(new THREE.Vector2(r, (r * r) / (4 * F))); }
  const weave = canvasTexture(256, (x, s) => { x.fillStyle = '#000'; x.fillRect(0, 0, s, s); x.strokeStyle = '#fff'; x.lineWidth = 1.6; for (let i = 0; i <= 16; i++) { x.beginPath(); x.moveTo(i * 16, 0); x.lineTo(i * 16, s); x.moveTo(0, i * 16); x.lineTo(s, i * 16); x.stroke(); } }, [14, 5]);
  const gold = new THREE.MeshStandardMaterial({ color: 0xc9d3e0, metalness: 1, roughness: 0.34, envMapIntensity: 1.5 });
  dish.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 72), new THREE.MeshStandardMaterial({ color: 0xd0d9e6, metalness: 1, roughness: 0.3, alphaMap: weave, transparent: true, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.7, opacity: 0.95 })));
  const rimY = (R * R) / (4 * F), back = rimY - 0.24;
  for (const y of [rimY, back]) { const t = new THREE.Mesh(new THREE.TorusGeometry(R, 0.022, 8, 96), gold); t.rotation.x = Math.PI / 2; t.position.y = y; dish.add(t); }
  const NS = 36; for (let i = 0; i < NS; i++) {                   // perimeter truss between the two rings
    const a0 = (i / NS) * Math.PI * 2, a1 = ((i + 1) / NS) * Math.PI * 2, P = (a, y) => new THREE.Vector3(Math.cos(a) * R, y, Math.sin(a) * R);
    strut(P(a0, rimY), P(a0, back), 0.012, gold, dish); strut(P(a0, back), P(a1, rimY), 0.009, gold, dish);
  }
  const ribs = []; for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; for (let k = 0; k < 18; k++) for (const q of [prof[k], prof[k + 1]]) ribs.push(Math.cos(a) * q.x, q.y - 0.004, Math.sin(a) * q.x); }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(ribs, 3));
  dish.add(new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.55 })));
  const u = new THREE.Vector3(n.y, -n.x, 0), top = C.clone().addScaledVector(u, R).addScaledVector(n, rimY - 0.12);
  strut(new THREE.Vector3(0.2, 0.5, 0), top, 0.032); strut(new THREE.Vector3(0.2, 0.5, 0.2), top, 0.014); strut(new THREE.Vector3(0.2, 0.5, -0.2), top, 0.014);

  g.userData.beamOrigin = C.clone().addScaledVector(n, 0.1);
  g.scale.setScalar(SAT_SCALE); g.rotation.y = Math.asin(0.193);  // local +x points east (cross-track): the dish looks back over the swath
  return g;
}


async function loadSatelliteModel(renderer) {
  const gltf = await new GLTFLoader().loadAsync(MODELS + 'nisar.glb');
  const root = gltf.scene;
  root.traverse((o) => {
    if (o.isMesh && o.material) {
      o.material.envMapIntensity = 1.35;
      if (o.material.transparent) o.material.depthWrite = false;   // the semi-transparent reflector mesh
    }
  });

  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  const k = MODEL_SPAN / Math.max(size.x, size.y, size.z);

  // g (moved and yawed by the animation; local +x = east, cross-track) > aim > inner (scale, half-turn) > model.
  // The model's radar looks towards its own +x, so a half-turn about the vertical makes it look west, at the swath,
  // and `aim` rolls it about the along-track axis until the real boresight hits the swath centre line.
  const g = new THREE.Group(), aim = new THREE.Group(), inner = new THREE.Group();
  inner.scale.setScalar(k); inner.rotation.y = Math.PI;
  inner.add(root); aim.add(inner); g.add(aim);
  g.updateMatrixWorld(true);
  const bs = root.getObjectByName('Boresight'), refl = root.getObjectByName('Reflector_Centre');
  if (bs) {
    const d = new THREE.Vector3(0, -1, 0).applyQuaternion(bs.getWorldQuaternion(new THREE.Quaternion())).setZ(0).normalize();
    aim.quaternion.setFromUnitVectors(d, new THREE.Vector3(-SAT_LAT, -SAT_ALT, 0).normalize());
    g.updateMatrixWorld(true);
  }
  g.userData.beamOrigin = refl ? g.worldToLocal(refl.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(0, -size.y * k / 2, 0);
  g.rotation.y = Math.asin(0.193);
  return g;
}

export function createStage(canvas, { reduced = false, onFrame = () => {}, onPass = () => {}, onReady = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x0b0e0e, 1);                              // the v3 page background
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  scene.environment = makeEnvironment(renderer);
  const sun = new THREE.DirectionalLight(0xf0f6ff, 2.6); sun.position.set(6, 9, 5); scene.add(sun, new THREE.AmbientLight(0x8fa8d0, 0.25));

  // ---- the swath: one hero sheet + four layer sheets, all cut from the same three textures
  const world = new THREE.Group(); scene.add(world);
  const geo = new THREE.PlaneGeometry(W, D, 288, 280).rotateX(-Math.PI / 2);
  const tex = { tRadar: { value: null }, tColor: { value: null }, tRelief: { value: null }, tHH: { value: null }, tHV: { value: null }, tBoth: { value: null } };
  const sheet = (mode, disp, relief) => {
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, side: THREE.DoubleSide,
      uniforms: { ...tex, uMode: { value: mode }, uDisp: { value: disp }, uRelief: { value: relief }, uBright: { value: 1 }, uAlpha: { value: 1 }, uSweep: { value: -99 }, uFront: { value: 1 }, uTime: { value: 0 }, uRim: { value: 0.55 }, uCombo: { value: 0 }, uLight: { value: LIGHT }, uAx: { value: AX } },
    }));
    m.frustumCulled = false; world.add(m); return m;
  };
  const hero = sheet(4, 0.16, 1.5);
  const layers = [sheet(3, 0.62, 2.4), sheet(2, 0.14, 1.2), sheet(1, 0.14, 1.2), sheet(0, 0.14, 1.3)];     // bottom -> top
  layers.forEach((l, i) => { l.renderOrder = 1 + i; l.visible = false; });

  // ---- satellite + beam
  let sat = new THREE.Group(); sat.userData.beamOrigin = new THREE.Vector3(); sat.rotation.y = Math.asin(0.193); scene.add(sat);   // filled in once the model has loaded
  const setSatellite = (g) => { scene.remove(sat); sat = g; scene.add(sat); };
  const beamGeo = new THREE.BufferGeometry();
  beamGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  beamGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0.5, 0, 0, 1, 1, 1]), 2));
  const beam = new THREE.Mesh(beamGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uTime, uAlpha; varying vec2 vUv;
      void main(){ float t = vUv.y, x = abs(vUv.x - 0.5) / max(0.5 * t, 1e-3);
        float edge = smoothstep(1.0, 0.82, x), core = mix(0.16, 0.05, t), pulse = smoothstep(0.86, 1.0, fract(t * 7.0 - uTime * 1.6)) * 0.16 * (1.0 - t * 0.5);
        float side = smoothstep(0.9, 1.0, x) * 0.18;
        gl_FragColor = vec4(vec3(0.45, 0.82, 1.0) * (core + pulse + side) * edge * uAlpha * smoothstep(0.0, 0.06, t), 1.0); }`,
  }));
  beam.frustumCulled = false; beam.renderOrder = 20; scene.add(beam);

  // ---- state
  let target = 0, p = 0, time = 0, sLoop = S_START, hold = !reduced, pass = 0, running = false, ready = false, raf = 0, last = 0, w = 1, h = 1, fit = 1, narrow = false;
  const satPos = new THREE.Vector3(), tmp = new THREE.Vector3(), camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), A2 = new THREE.Vector3(), B2 = new THREE.Vector3();
  const satAt = (s, out) => out.set(AX.x * s + CX.x * SAT_LAT, SAT_ALT, AX.y * s + CX.y * SAT_LAT);
  const tagPts = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, a: 0 }));

  // camera poses: [position, look-at]. `fit` pulls the wide shots back on tall, narrow screens.
  function pose(k, outP, outT) {
    const drift = reduced ? 0 : 1;
    if (k === 0) { outT.set(0.5, narrow ? 3.4 : 3.1, 0); outP.set(0.3 + Math.sin(time * 0.11) * 0.5 * drift, 8.2, 15.6).sub(outT).multiplyScalar(fit).add(outT); }
    else if (k === 1) {
      satAt(S_PARK, tmp);
      if (narrow) { outT.copy(tmp).add(A2.set(0.1, 0.5, 0)); outP.copy(tmp).add(A2.set(-0.6, 2.0, 18)); }
      else { const far = w / h < 1.5 ? 11.2 : 9.8; outT.copy(tmp).add(A2.set(-1.8, 1.2, 0)); outP.copy(tmp).add(A2.set(-1.5 + Math.sin(time * 0.17) * 0.25 * drift, 1.8, far)); }
    } else if (k === 2) {
      const az = Math.sin(time * 0.09) * 0.05 * drift + (p - 0.65) * 0.5, r = 18.6 * fit, cx = narrow ? 0 : -2.3;
      outT.set(cx, narrow ? 0.6 : 2.25, 0); outP.set(cx - Math.sin(0.62 - az) * r, (narrow ? 8.4 : 7.4) * (narrow ? fit * 0.8 : 1), Math.cos(0.62 - az) * r * 0.86);
    } else { outT.set(0, 0, narrow ? 1.2 : 0.9); outP.set(0, 17.5 * fit, 8); }
  }
  const SEG = [[0.085, 0.165, 0, 1], [0.305, 0.4, 1, 2], [0.895, 0.975, 2, 3]];      // [from, to, poseA, poseB]
  function updateCamera() {
    let k0 = 0, k1 = 0, t = 0;
    if (p < SEG[0][0]) { k0 = k1 = 0; } else if (p < SEG[0][1]) { k0 = 0; k1 = 1; t = (p - SEG[0][0]) / (SEG[0][1] - SEG[0][0]); }
    else if (p < SEG[1][0]) { k0 = k1 = 1; } else if (p < SEG[1][1]) { k0 = 1; k1 = 2; t = (p - SEG[1][0]) / (SEG[1][1] - SEG[1][0]); }
    else if (p < SEG[2][0]) { k0 = k1 = 2; } else if (p < SEG[2][1]) { k0 = 2; k1 = 3; t = (p - SEG[2][0]) / (SEG[2][1] - SEG[2][0]); } else { k0 = k1 = 3; }
    pose(k0, A, B); if (k1 !== k0) { pose(k1, camPos, camTgt); t = smoother(t); A.lerp(camPos, t); B.lerp(camTgt, t); }
    camera.position.copy(A); camera.lookAt(B);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; time += dt;
    p += (target - p) * (reduced ? 1 : 1 - Math.exp(-dt * 7));
    // the pass: loops while the hero is on screen, parks for the close-up
    if (hold && !reduced) sLoop = S_START;                      // parked beyond the edge of the swath while the page is still black
    else if (!reduced || sLoop < S_END) sLoop += (dt * 2 * S_END) / PASS_SECONDS;
    if (sLoop > S_END) { if (reduced) sLoop = S_END; else { sLoop = -S_END; pass++; onPass(pass); } }
    const park = smooth(0.07, 0.15, p), lift = smooth(0.3, 0.385, p), s = lerp(sLoop, S_PARK, park);
    satAt(s, satPos); satPos.y += lift * lift * 16; sat.position.copy(satPos);
    if (!reduced) { sat.rotation.x = Math.sin(time * 0.5) * 0.012; sat.rotation.y = Math.asin(0.193) + Math.sin(time * 0.3) * 0.16 * park; }
    sat.visible = lift < 0.995; beam.visible = lift < 0.9;
    // beam: from the reflector to the lit line across the swath
    tmp.copy(sat.userData.beamOrigin); sat.localToWorld(tmp);
    const bp = beamGeo.attributes.position, half = 3.9, gx = AX.x * s, gz = AX.y * s;
    bp.setXYZ(0, tmp.x, tmp.y, tmp.z); bp.setXYZ(1, gx - CX.x * half, 0.12, gz - CX.y * half); bp.setXYZ(2, gx + CX.x * half, 0.12, gz + CX.y * half); bp.needsUpdate = true;
    beam.material.uniforms.uTime.value = time; beam.material.uniforms.uAlpha.value = (1 - smooth(0.27, 0.33, p)) * smooth(-S_END, -S_END + 1.2, s) * (1 - smooth(S_END - 1.2, S_END, s));

    // the stack
    const e = smooth(0.335, 0.435, p) * (1 - smooth(0.9, 0.968, p));
    const acts = LAYER_WINDOWS.map(([a, b]) => smooth(a, a + 0.02, p) * (1 - smooth(b - 0.02, b, p))), any = Math.max(...acts);
    hero.visible = e < 0.999; hero.material.uniforms.uAlpha.value = 1 - smooth(0.02, 0.2, e);
    hero.material.uniforms.uSweep.value = lerp(sLoop, 30, park); hero.material.uniforms.uFront.value = (1 - park) * beam.material.uniforms.uAlpha.value;
    hero.material.uniforms.uTime.value = time; hero.material.uniforms.uRim.value = 0.55 * (1 - e);
    hero.material.uniforms.uCombo.value = smooth(0.6, 0.85, p);          // switched while the hero sheet is hidden behind the open stack
    layers.forEach((l, i) => {
      const act = acts[LAYERS - 1 - i];                         // beat 0 = colour = top sheet
      l.visible = e > 0.001; l.position.y = i * GAP * e + i * 0.004 + act * 0.12;
      const u = l.material.uniforms; u.uAlpha.value = smooth(0, 0.16, e) * (i === LAYERS - 1 ? 1 : smooth(0.03, 0.2, e));
      u.uBright.value = 1 - 0.74 * any * (1 - act); u.uRim.value = 0.35 + 0.5 * act;
    });
    updateCamera();
    // label anchors: east edge of each sheet, projected to the screen
    for (let i = 0; i < LAYERS; i++) { tmp.set(4.55, layers[i].position.y + 0.05, 0.7).project(camera); const t = tagPts[LAYERS - 1 - i]; t.x = (tmp.x * 0.5 + 0.5) * w; t.y = (-tmp.y * 0.5 + 0.5) * h; t.a = smooth(0.55, 0.95, e); }
    renderer.render(scene, camera);
    onFrame({ p, explode: e, active: acts, tags: tagPts });
  }
  const LAYER_WINDOWS = [[0.415, 0.545], [0.555, 0.655], [0.665, 0.765], [0.775, 0.885]];

  function resize() {
    const r = canvas.getBoundingClientRect(); w = Math.max(1, r.width); h = Math.max(1, r.height);
    narrow = w / h < 0.85; fit = Math.max(1, 1.42 / (w / h)); if (narrow) fit = 1 + (fit - 1) * 0.6;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, w < 700 ? 1.75 : 2)); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize); resize();

  const model = loadSatelliteModel(renderer).catch((e) => { console.warn('satellite model unavailable, using the stand-in', e); return buildSatellite(); });
  Promise.all([loadTexture('stage_radar.webp', renderer), loadTexture('stage_color.webp', renderer), loadTexture('stage_relief.webp', renderer), loadTexture('pol_hh_red.webp', renderer), loadTexture('pol_hv_green.webp', renderer), loadTexture('pol_both.webp', renderer), model]).then(([r, c, rl, hh, hv, both, m]) => {
    setSatellite(m);
    tex.tRadar.value = r; tex.tColor.value = c; tex.tRelief.value = rl; tex.tHH.value = hh; tex.tHV.value = hv; tex.tBoth.value = both; ready = true;
    if (reduced) sLoop = S_END;
    onReady(); if (running) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); }
  });

  return {
    setProgress(v) { target = Math.min(1, Math.max(0, v)); },
    setHold(v) { hold = !!v; },                                  // true: keep the satellite out of frame; false: let it fly in
    setRunning(on) { if (on === running) return; running = on; cancelAnimationFrame(raf); if (on && ready) { last = performance.now(); raf = requestAnimationFrame(frame); } },
    get pass() { return pass; },
  };
}
