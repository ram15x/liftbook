// Rotatable 3D hologram body (three.js, loaded only when the Map is opened in 3D).
// One WebGL canvas lives for the whole session and is moved into each re-rendered page, so selecting a muscle
// does not rebuild the scene. Falls back to the 2D body if WebGL or the import fails (the caller handles it).
import { PARTS, MUSCLE_IDS, VIEW_ANGLES, focusFor, angleDelta, LEVEL_3D } from './body3d-spec.js';

let T = null, inst = null;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function webglSupported() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
}

const VERT = `varying vec3 vN; varying vec3 vV; varying float vY;
void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = -mv.xyz; vY = (modelMatrix * vec4(position,1.0)).y; gl_Position = projectionMatrix * mv; }`;
const FRAG = `uniform vec3 uColor; uniform float uTime; uniform float uSweep; uniform float uSel; uniform float uHover; uniform float uDim; uniform float uBase;
varying vec3 vN; varying vec3 vV; varying float vY;
void main(){
  vec3 n = normalize(vN);
  float f = pow(1.0 - abs(dot(n, normalize(vV))), 2.2);
  float diff = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.55, 0.7)));
  float lines = smoothstep(0.7, 1.0, 0.5 + 0.5 * sin(vY * 260.0 - uTime * 1.2));
  float sweep = smoothstep(0.05, 0.0, abs(vY - uSweep));
  vec3 col = uBase > 0.5 ? uColor * (0.35 + 0.9 * f + 0.5 * diff) + sweep * vec3(0.3, 0.8, 0.8)
                         : uColor * (0.45 + 0.75 * diff + 0.9 * f + 0.12 * lines) + sweep * vec3(0.3, 0.7, 0.7) + uSel * 0.3 + uHover * 0.22;
  float a = (uBase > 0.5 ? (0.08 + 0.38 * f + 0.1 * diff + sweep * 0.3) : (0.66 + 0.3 * f + uSel * 0.25 + uHover * 0.15)) * uDim;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.97));
}`;

async function load() { if (!T) T = await import('./vendor/three.min.js'); return T; }

function build(host) {
  const wrap = document.createElement('div');
  wrap.className = 'b3wrap'; wrap.tabIndex = 0;
  wrap.setAttribute('role', 'application');
  wrap.setAttribute('aria-label', '3D body map. Drag or use arrow keys to rotate, plus and minus to zoom, Enter on the list below to pick a muscle.');
  const label = document.createElement('div'); label.className = 'b3label'; label.setAttribute('aria-hidden', 'true');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement; canvas.className = 'b3canvas';
  wrap.append(canvas, label); host.appendChild(wrap);

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, 0.1, 50), body = new T.Group();
  scene.add(body);
  const matCache = [];
  const mk = (color, base) => {
    const m = new T.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: !base, blending: base ? T.AdditiveBlending : T.NormalBlending,
      uniforms: { uColor: { value: new T.Color(color) }, uTime: { value: 0 }, uSweep: { value: 0 }, uSel: { value: 0 }, uHover: { value: 0 }, uDim: { value: 1 }, uBase: { value: base ? 1 : 0 } } });
    matCache.push(m); return m;
  };
  const baseMat = mk('#2dd4bf', true);
  const occluder = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
  const muscleMats = Object.fromEntries(MUSCLE_IDS.map((m) => [m, mk(LEVEL_3D[0], false)]));
  const muscleMeshes = [], flat = [];
  const geo = (p) => {
    if (p.kind === 'cap') return new T.CapsuleGeometry(p.size[0], p.size[1], 6, 14);
    const g = new T.SphereGeometry(1, 28, 20); g.scale(p.size[0], p.size[1], p.size[2]); return g;
  };
  for (const p of PARTS) {
    for (const sx of p.mirror ? [1, -1] : [1]) {
      const g = geo(p);
      const place = (mesh) => { mesh.position.set(p.pos[0] * sx, p.pos[1], p.pos[2]); mesh.rotation.set(p.rot[0], p.rot[1] * sx, p.rot[2] * sx); return mesh; };
      if (p.muscle) {
        const mesh = place(new T.Mesh(g, muscleMats[p.muscle])); mesh.userData.muscle = p.muscle; mesh.renderOrder = 2; body.add(mesh); muscleMeshes.push(mesh);
      } else {
        const occ = place(new T.Mesh(g, occluder)); occ.scale.setScalar(0.985); occ.renderOrder = 0; body.add(occ);
        const vis = place(new T.Mesh(g, baseMat)); vis.renderOrder = 1; body.add(vis);
      }
      flat.push(g);
    }
  }
  // stage: two glowing rings on the floor
  const ringMat = new T.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.5, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
  for (const [r0, r1, o] of [[0.34, 0.355, 0.55], [0.5, 0.508, 0.3], [0.64, 0.645, 0.18]]) {
    const ring = new T.Mesh(new T.RingGeometry(r0, r1, 64), ringMat.clone()); ring.material.opacity = o; ring.rotation.x = -Math.PI / 2; ring.position.y = 0.004; scene.add(ring);
  }

  const st = { az: 0, pol: 0.12, r: 3.5, ty: 0.9, tAz: 0, tPol: 0.1, tR: 3.5, tTy: 0.9, user: false, last: performance.now(), spin: !reduced(), hover: null, sel: null, down: null, raf: 0, w: 0, h: 0, lost: false };
  const ray = new T.Raycaster(), ndc = new T.Vector2();

  const place = () => {
    const c = Math.cos(st.pol);
    camera.position.set(Math.sin(st.az) * c * st.r, st.ty + Math.sin(st.pol) * st.r, Math.cos(st.az) * c * st.r);
    camera.lookAt(0, st.ty, 0);
  };
  const size = () => {
    const w = wrap.clientWidth || 300, h = wrap.clientHeight || 400;
    if (w === st.w && h === st.h) return; st.w = w; st.h = h;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const pick = (cx, cy) => {
    const r = canvas.getBoundingClientRect(); ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(muscleMeshes, false)[0];
    // a muscle only counts if nothing of the body shell is in front of it (the occluder hides the far side)
    return hit ? hit.object.userData.muscle : null;
  };

  const api = {
    wrap, canvas, onSelect: null,
    view(name) { const a = VIEW_ANGLES[name]; if (a === undefined) return; st.tAz = st.az + angleDelta(st.az, a); st.user = true; st.last = performance.now(); if (reduced()) { st.az = st.tAz; } },
    reset() { st.tAz = st.az + angleDelta(st.az, 0); st.tPol = 0.1; st.tR = 3.5; st.tTy = 0.9; if (reduced()) { st.az = st.tAz; st.pol = st.tPol; st.r = st.tR; st.ty = st.tTy; } },
    spin(on) { st.spin = on === undefined ? !st.spin : !!on; return st.spin; },
    isSpinning: () => st.spin,
    set(levels, sel) {
      for (const m of MUSCLE_IDS) muscleMats[m].uniforms.uColor.value.set(LEVEL_3D[levels?.[m] ?? 0] || LEVEL_3D[0]);
      if (sel !== st.sel) {
        st.sel = sel;
        if (sel) { const f = focusFor(sel); st.tAz = st.az + angleDelta(st.az, f.az); st.tTy = f.y; st.tR = 2.1; st.tPol = 0.08; st.user = true; }
        else api.reset();
        if (reduced()) { st.az = st.tAz; st.ty = st.tTy; st.r = st.tR; st.pol = st.tPol; }
      }
      for (const m of MUSCLE_IDS) { const u = muscleMats[m].uniforms; u.uSel.value = sel === m ? 1 : 0; u.uDim.value = sel && sel !== m ? 0.45 : 1; }
    },
    frame(t) {
      if (!wrap.isConnected) { st.raf = 0; return; }
      const dt = Math.min(0.05, (t - st.last2 || 0.016) / 1000); st.last2 = t;
      size();
      if (!reduced()) {
        const k = 1 - Math.pow(0.001, dt);       // frame-rate independent easing
        st.az += (st.tAz - st.az) * k; st.pol += (st.tPol - st.pol) * k; st.r += (st.tR - st.r) * k; st.ty += (st.tTy - st.ty) * k;
        if (st.spin && !st.sel && !st.down && t - st.last > 3500) { st.az += dt * 0.35; st.tAz = st.az; }
      }
      const time = reduced() ? 0 : t / 1000;
      for (const m of matCache) { m.uniforms.uTime.value = time; m.uniforms.uSweep.value = reduced() ? -1 : ((time * 0.4) % 1.4) * 1.5 - 0.1; }
      for (const m of MUSCLE_IDS) muscleMats[m].uniforms.uHover.value = st.hover === m ? 1 : 0;
      place(); renderer.render(scene, camera);
      st.raf = requestAnimationFrame(api.frame);
    },
    start() { if (!st.raf && !st.lost) { st.last2 = 0; st.raf = requestAnimationFrame(api.frame); } },
    stop() { cancelAnimationFrame(st.raf); st.raf = 0; },
    // test/debug helpers
    debug: {
      muscles: () => [...new Set(muscleMeshes.map((m) => m.userData.muscle))],
      meshCount: () => muscleMeshes.length,
      colour: (m) => '#' + muscleMats[m].uniforms.uColor.value.getHexString(),
      state: () => ({ az: st.az, tAz: st.tAz, r: st.r, tR: st.tR, ty: st.ty, sel: st.sel, spin: st.spin }),
      // where a muscle appears on screen from a given azimuth (so tests can click it)
      screenPos(m, az) {
        const keep = [st.az, st.pol, st.r, st.ty]; st.az = az; st.pol = 0.1; st.r = 3.5; st.ty = 0.9; place(); camera.updateMatrixWorld(); size();
        const out = [];
        for (const mesh of muscleMeshes.filter((x) => x.userData.muscle === m)) {
          const v = mesh.position.clone().project(camera); const rc = canvas.getBoundingClientRect();
          out.push({ x: rc.left + ((v.x + 1) / 2) * rc.width, y: rc.top + ((1 - v.y) / 2) * rc.height, hit: (() => { ray.setFromCamera(v, camera); const h = ray.intersectObjects(muscleMeshes, false)[0]; return h ? h.object.userData.muscle : null; })() });
        }
        [st.az, st.pol, st.r, st.ty] = keep; place(); return out;
      },
      setCamera(az, pol = 0.1, r = 3.5, ty = 0.9) { st.az = st.tAz = az; st.pol = st.tPol = pol; st.r = st.tR = r; st.ty = st.tTy = ty; place(); camera.updateMatrixWorld(); },
      pickAt: (x, y) => pick(x, y),
      // share of canvas pixels that are drawn (alpha > 0), read right after a render
      coverage() { renderer.render(scene, camera); const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 8) n++; return n / (w * h); },
    },
  };

  // ---- input ----
  const pts = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    st.down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; st.last = performance.now();
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) { const m = e.pointerType === 'mouse' ? pick(e.clientX, e.clientY) : null; if (m !== st.hover) { st.hover = m; canvas.style.cursor = m ? 'pointer' : 'grab'; label.textContent = m || ''; label.style.opacity = m ? 1 : 0; } return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; st.last = performance.now();
    if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) { st.tR = st.r = Math.min(4.6, Math.max(1.2, st.r * (pinch / d))); } pinch = d; st.down && (st.down.moved = true); return; }
    if (st.down && Math.hypot(e.clientX - st.down.x, e.clientY - st.down.y) > 6) st.down.moved = true;
    if (st.down?.moved) { st.az -= dx * 0.009; st.tAz = st.az; if (e.pointerType === 'mouse') { st.pol = Math.min(0.6, Math.max(-0.25, st.pol + dy * 0.005)); st.tPol = st.pol; } st.user = true; }
  });
  const up = (e) => {
    const d = st.down; pts.delete(e.pointerId); pinch = 0;
    if (pts.size === 0) st.down = null;
    if (d && !d.moved && e.type === 'pointerup' && performance.now() - d.t < 600 && pts.size === 0) { const m = pick(e.clientX, e.clientY); api.onSelect?.(m); }
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { st.hover = null; label.style.opacity = 0; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); st.tR = st.r = Math.min(4.6, Math.max(1.2, st.r * (1 + Math.sign(e.deltaY) * 0.08))); st.last = performance.now(); }, { passive: false });
  canvas.addEventListener('dblclick', () => { api.onSelect?.(null); api.reset(); });
  wrap.addEventListener('keydown', (e) => {
    const k = e.key; let used = true;
    if (k === 'ArrowLeft') st.tAz = st.az + 0.3; else if (k === 'ArrowRight') st.tAz = st.az - 0.3;
    else if (k === 'ArrowUp') st.tPol = Math.min(0.6, st.pol + 0.1); else if (k === 'ArrowDown') st.tPol = Math.max(-0.25, st.pol - 0.1);
    else if (k === '+' || k === '=') st.tR = Math.max(1.2, st.r * 0.85); else if (k === '-') st.tR = Math.min(4.6, st.r / 0.85);
    else if (k === '0') { api.onSelect?.(null); api.reset(); } else used = false;
    if (used) { e.preventDefault(); st.last = performance.now(); if (reduced()) { st.az = st.tAz; st.pol = st.tPol; st.r = st.tR; } }
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); st.lost = true; api.stop(); api.onLost?.(); });
  new ResizeObserver(() => size()).observe(wrap);
  document.addEventListener('visibilitychange', () => { if (document.hidden) api.stop(); else if (wrap.isConnected) api.start(); });
  place();
  return api;
}

// Put the (single) 3D canvas into `host` and sync it with the current data. Throws if 3D cannot run.
export async function attach3D(host, { levels, sel, onSelect, onLost }) {
  await load();
  if (!inst) inst = build(host);
  else if (inst.wrap.parentNode !== host) host.appendChild(inst.wrap);
  inst.onSelect = onSelect; inst.onLost = onLost;
  inst.set(levels, sel); inst.start();
  return inst;
}
export const get3D = () => inst;
export const dispose3D = () => { if (inst) { inst.stop(); inst.wrap.remove(); inst = null; } };
