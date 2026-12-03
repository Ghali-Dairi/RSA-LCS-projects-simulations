// room.js -- the lab around the bench, in metres, desk top at y = 0:
//   7 x 5.6 m room, 3.2 m ceiling, floor at -0.75 (a 75 cm desk); a 2.4 x 1.3 m oak desk on a steel frame;
//   window with blinds on the left wall (the key light comes from it), ceiling light panels, whiteboard with the
//   course formulas, a 42U rack with blinking LEDs, office chair, wall shelf, plant, clock, poster;
//   on the desk: a 27" monitor showing the live MPI / CUDA call log of the current run, keyboard, mouse, power strip.
// Everything is procedural (canvas textures), so the page stays one offline file.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {tr} from './lang.js';

const V3 = THREE.Vector3;
export const ROOM = {floor: -0.75, ceil: 2.45, back: -1.55, front: 4.05, left: -3.5, right: 3.5};

function rngf(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function tex(w, h, draw, {repeat = null, srgb = true} = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

// ------------------------------------------------------------------------------------------------ textures
const oakTex = () => tex(2048, 1024, (g, w, h) => {
  const r = rngf(5);
  g.fillStyle = '#c8a27a';
  g.fillRect(0, 0, w, h);
  // planks along x, grain as long wavy lines
  const planks = 7;
  for (let p = 0; p < planks; p++) {
    const y0 = (p * h) / planks, ph = h / planks;
    const tone = 0.9 + r() * 0.18;
    g.fillStyle = `rgba(${Math.round(196 * tone)},${Math.round(156 * tone)},${Math.round(112 * tone)},1)`;
    g.fillRect(0, y0, w, ph);
    for (let k = 0; k < 70; k++) {
      const yy = y0 + r() * ph, amp = 1 + r() * 4, f = 0.002 + r() * 0.006, ph0 = r() * 10;
      g.strokeStyle = `rgba(${90 + r() * 40},${55 + r() * 30},${25 + r() * 20},${0.05 + r() * 0.12})`;
      g.lineWidth = 0.6 + r() * 1.8;
      g.beginPath();
      for (let x = 0; x <= w; x += 16) g.lineTo(x, yy + Math.sin(x * f + ph0) * amp + Math.sin(x * f * 3.1) * amp * 0.3);
      g.stroke();
    }
    // a few knots
    for (let k = 0; k < 2; k++) {
      const kx = r() * w, ky = y0 + ph * (0.3 + r() * 0.4);
      for (let q = 6; q > 0; q--) {
        g.strokeStyle = `rgba(95,60,30,${0.08 + q * 0.02})`;
        g.beginPath(); g.ellipse(kx, ky, q * 7, q * 3, 0, 0, 7); g.stroke();
      }
    }
    g.fillStyle = 'rgba(70,45,25,0.35)';
    g.fillRect(0, y0, w, 2);
  }
});

const floorTex = () => tex(1024, 1024, (g, w, h) => {
  const r = rngf(9);
  // 60 cm vinyl tiles, 4 per texture (texture = 1.2 m)
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const t = 0.94 + r() * 0.06;
    g.fillStyle = `rgb(${Math.round(196 * t)},${Math.round(199 * t)},${Math.round(204 * t)})`;
    g.fillRect(i * 512, j * 512, 512, 512);
    for (let k = 0; k < 1400; k++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '90,95,105'},${0.04 + r() * 0.08})`;
      g.fillRect(i * 512 + r() * 512, j * 512 + r() * 512, 1 + r() * 4, 1 + r() * 4);
    }
  }
  g.strokeStyle = 'rgba(80,86,96,0.45)';
  g.lineWidth = 3;
  for (const x of [0, 512, 1024]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.beginPath(); g.moveTo(0, x); g.lineTo(w, x); g.stroke(); }
}, {repeat: [7 / 1.2, 5.6 / 1.2]});

const wallTex = () => tex(512, 512, (g, w, h) => {
  const r = rngf(13);
  g.fillStyle = '#e9e6e0';
  g.fillRect(0, 0, w, h);
  for (let k = 0; k < 5000; k++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '150,140,125'},${0.03 + r() * 0.04})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
  }
}, {repeat: [6, 3]});

const whiteboardTex = () => tex(2048, 1024, (g, w, h) => {
  g.fillStyle = '#fbfbfa';
  g.fillRect(0, 0, w, h);
  // faint ghosting of old marker
  const r = rngf(21);
  for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(120,130,150,${0.025 + r() * 0.03})`; g.fillRect(r() * w, r() * h, 80 + r() * 300, 8 + r() * 30); }
  const hand = '"Bradley Hand", "Chalkboard SE", "Segoe Print", "Comic Sans MS", cursive';
  const line = (txt, x, y, size, col) => { g.fillStyle = col; g.font = `600 ${size}px ${hand}`; g.fillText(txt, x, y); };
  line(tr('RSA — Project 2', 'RSA — Projet 2'), 70, 120, 84, '#1d3f8f');
  line('m = p · q        φ(m) = (p − 1)(q − 1)', 70, 245, 60, '#1b1b1b');
  line(tr('gcd(r, φ) = 1      r · s ≡ 1  (mod φ)', 'pgcd(r, φ) = 1     r · s ≡ 1  (mod φ)'), 70, 340, 60, '#1b1b1b');
  line('C = B^r mod m        B = C^s mod m', 70, 435, 60, '#b3261e');
  line(tr('Alice: (5141, 7)  →  s = 4279', 'Alice : (5141, 7)  →  s = 4279'), 70, 560, 54, '#1d6b3a');
  line("'JEVOUSAIME' → 0755 1324 2823 3550 …", 70, 645, 54, '#1d6b3a');
  // master / workers sketch
  g.strokeStyle = '#1d3f8f'; g.lineWidth = 6;
  g.strokeRect(1460, 160, 260, 110);
  line(tr('master', 'maître'), 1515, 232, 50, '#1d3f8f');
  for (let i = 0; i < 4; i++) {
    const x = 1300 + i * 170;
    g.strokeRect(x, 430, 140, 90);
    line(`w${i + 1}`, x + 40, 492, 46, '#1d3f8f');
    g.beginPath(); g.moveTo(1590, 270); g.lineTo(x + 70, 430); g.stroke();
  }
  line(tr('rows of 16 candidates', 'lignes de 16 candidats'), 1330, 600, 44, '#b3261e');
  line(tr('Θ(k³) per exp.  ·  attack Θ(2^(k/2))', 'Θ(k³) par exp. · attaque Θ(2^(k/2))'), 1180, 760, 50, '#1b1b1b');
  line(tr('MPI ≈ 8×   ·   CUDA ≫ when N is huge', 'MPI ≈ 8×  ·  CUDA ≫ si N est énorme'), 1180, 850, 50, '#1d6b3a');
});

const posterTex = () => tex(800, 1100, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#141821'); gr.addColorStop(1, '#22324d');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ff6a1a'; g.fillRect(60, 80, 120, 14);
  g.fillStyle = '#ffffff'; g.font = '800 92px Inter, sans-serif';
  g.fillText(tr('PARALLEL', 'LABO DE'), 60, 220); g.fillText(tr('COMPUTING', 'CALCUL'), 60, 320); g.fillText(tr('LAB', 'PARALLÈLE'), 60, 420);
  g.fillStyle = '#9fb0c8'; g.font = '500 38px Inter, sans-serif';
  g.fillText('MPI · CUDA · RSA', 60, 500);
  // grid of cores
  for (let i = 0; i < 12; i++) for (let j = 0; j < 6; j++) {
    g.fillStyle = (i * 7 + j * 3) % 5 === 0 ? '#ff6a1a' : 'rgba(255,255,255,0.12)';
    g.fillRect(60 + i * 56, 620 + j * 56, 44, 44);
  }
  g.fillStyle = '#6f8099'; g.font = '30px JetBrains Mono, monospace'; g.fillText('2026 — 2027', 60, 1040);
});

const clockTex = () => tex(512, 512, (g, w) => {
  g.fillStyle = '#fafafa'; g.beginPath(); g.arc(256, 256, 250, 0, 7); g.fill();
  g.strokeStyle = '#222'; g.lineWidth = 14; g.stroke();
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2, l = i % 5 ? 14 : 34;
    g.lineWidth = i % 5 ? 4 : 10;
    g.beginPath(); g.moveTo(256 + Math.sin(a) * 222, 256 - Math.cos(a) * 222); g.lineTo(256 + Math.sin(a) * (222 - l), 256 - Math.cos(a) * (222 - l)); g.stroke();
  }
});

// ------------------------------------------------------------------------------------------------ build
export function buildRoom(scene) {
  const F = ROOM.floor;
  const W = ROOM.right - ROOM.left, D = ROOM.front - ROOM.back, H = ROOM.ceil - F;
  const cx = (ROOM.left + ROOM.right) / 2, cz = (ROOM.back + ROOM.front) / 2;
  const room = new THREE.Group();
  scene.add(room);
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const wallMat = std({map: wallTex(), roughness: 0.95});
  const steel = std({color: '#3a3e45', roughness: 0.45, metalness: 0.8});
  const black = std({color: '#121316', roughness: 0.6});
  const blinkers = [];

  // floor + ceiling
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), std({map: floorTex(), roughness: 0.55, metalness: 0}));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, F, cz);
  floor.receiveShadow = true;
  room.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), std({color: '#f3f3f1', roughness: 1}));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(cx, ROOM.ceil, cz);
  room.add(ceil);
  // ceiling light panels (600 x 600) with a soft glow
  const panelMat = new THREE.MeshBasicMaterial({color: '#ffffff', toneMapped: false});
  for (const [x, z] of [[-1.6, -0.2], [0, -0.2], [1.6, -0.2], [-1.6, 1.9], [0, 1.9], [1.6, 1.9]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), panelMat);
    p.rotation.x = Math.PI / 2;
    p.position.set(x, ROOM.ceil - 0.005, z);
    room.add(p);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.01, 0.64), std({color: '#d9dadc', roughness: 0.6}));
    rim.position.set(x, ROOM.ceil - 0.004, z);
    room.add(rim);
  }

  // walls (back, left with window opening, right, front) + baseboards
  const wall = (w, h, pos, ry) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat);
    m.position.copy(pos);
    m.rotation.y = ry;
    m.receiveShadow = true;
    room.add(m);
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, 0.015), std({color: '#d4d1ca', roughness: 0.7}));
    base.position.copy(pos).setY(F + 0.05);
    base.rotation.y = ry;
    base.translateZ(0.008);
    room.add(base);
    return m;
  };
  wall(W, H, new V3(cx, F + H / 2, ROOM.back), 0);
  wall(D, H, new V3(ROOM.right, F + H / 2, cz), -Math.PI / 2);
  wall(W, H, new V3(cx, F + H / 2, ROOM.front), Math.PI);
  // left wall: built around a 2.2 x 1.5 m window centred at z = 0.6, sill at desk height + 0.15
  const win = {z: 0.6, w: 2.2, y0: 0.15, y1: 1.75};
  const L = ROOM.left;
  const leftPart = (z0, z1, y0, y1) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0), wallMat);
    m.position.set(L, (y0 + y1) / 2, (z0 + z1) / 2);
    m.rotation.y = Math.PI / 2;
    m.receiveShadow = true;
    room.add(m);
  };
  leftPart(ROOM.back, win.z - win.w / 2, F, ROOM.ceil);
  leftPart(win.z + win.w / 2, ROOM.front, F, ROOM.ceil);
  leftPart(win.z - win.w / 2, win.z + win.w / 2, F, win.y0);
  leftPart(win.z - win.w / 2, win.z + win.w / 2, win.y1, ROOM.ceil);
  const lb = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.1, D), std({color: '#d4d1ca', roughness: 0.7}));
  lb.position.set(L + 0.008, F + 0.05, cz);
  room.add(lb);
  // window: daylight outside, frame, mullion, sill, blinds
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(win.w + 0.4, win.y1 - win.y0 + 0.4), new THREE.MeshBasicMaterial({
    map: tex(512, 512, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#9cc4ec'); gr.addColorStop(0.62, '#dcebf7'); gr.addColorStop(0.63, '#a9b79a'); gr.addColorStop(1, '#7f8f6e');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      const r = rngf(3);
      g.fillStyle = 'rgba(110,125,100,0.9)';
      for (let i = 0; i < 9; i++) { const x = r() * w, bw = 40 + r() * 90, bh = 60 + r() * 140; g.fillRect(x, h * 0.63 - bh, bw, bh); }
    }), toneMapped: false}));
  sky.position.set(L - 0.25, (win.y0 + win.y1) / 2, win.z);
  sky.rotation.y = Math.PI / 2;
  room.add(sky);
  const frameMat = std({color: '#f4f4f2', roughness: 0.4});
  const fr = (sz, pos) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...sz), frameMat); m.position.copy(pos); room.add(m); };
  fr([0.08, 0.06, win.w + 0.1], new V3(L, win.y1 + 0.02, win.z));
  fr([0.08, 0.06, win.w + 0.1], new V3(L, win.y0 - 0.02, win.z));
  fr([0.08, win.y1 - win.y0, 0.06], new V3(L, (win.y0 + win.y1) / 2, win.z - win.w / 2));
  fr([0.08, win.y1 - win.y0, 0.06], new V3(L, (win.y0 + win.y1) / 2, win.z + win.w / 2));
  fr([0.06, win.y1 - win.y0, 0.04], new V3(L, (win.y0 + win.y1) / 2, win.z));
  fr([0.22, 0.03, win.w + 0.2], new V3(L + 0.1, win.y0 - 0.04, win.z));
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(win.w, win.y1 - win.y0), new THREE.MeshPhysicalMaterial({color: '#ffffff', transmission: 1, roughness: 0.05, transparent: true, opacity: 0.15}));
  glass.position.set(L - 0.01, (win.y0 + win.y1) / 2, win.z);
  glass.rotation.y = Math.PI / 2;
  room.add(glass);
  // venetian blinds, half raised
  const slatMat = std({color: '#f1f1ee', roughness: 0.5, side: THREE.DoubleSide});
  const slats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 0.002, win.w - 0.04), slatMat, 22);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.5));
  for (let i = 0; i < 22; i++) {
    m4.compose(new V3(L + 0.06, win.y1 - 0.04 - i * 0.032, win.z), q, new V3(1, 1, 1));
    slats.setMatrixAt(i, m4);
  }
  room.add(slats);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, win.w), slatMat);
  rail.position.set(L + 0.06, win.y1 - 0.01, win.z);
  room.add(rail);

  // ---------------------------------------------------------------------------------------------- desk
  const DESK = {w: 2.4, d: 1.3, z: -0.08};
  const top = new THREE.Mesh(new RoundedBoxGeometry(DESK.w, 0.035, DESK.d, 3, 0.006), std({map: oakTex(), roughness: 0.48, metalness: 0}));
  top.position.set(0, -0.0175, DESK.z);
  top.receiveShadow = true;
  top.castShadow = true;
  room.add(top);
  for (const sx of [-1, 1]) {
    // T-leg frame: upright, foot, top rail
    const up = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.68, 0.06), steel);
    up.position.set(sx * (DESK.w / 2 - 0.12), F + 0.36, DESK.z);
    up.castShadow = true;
    room.add(up);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, DESK.d - 0.1), steel);
    foot.position.set(sx * (DESK.w / 2 - 0.12), F + 0.018, DESK.z);
    room.add(foot);
    const rail2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, DESK.d - 0.2), steel);
    rail2.position.set(sx * (DESK.w / 2 - 0.12), -0.055, DESK.z);
    room.add(rail2);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(DESK.w - 0.25, 0.08, 0.03), steel);
  beam.position.set(0, -0.08, DESK.z - DESK.d / 2 + 0.12);
  room.add(beam);
  // cable tray under the back edge
  const tray = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.12), std({color: '#2c2f34', roughness: 0.6, metalness: 0.5, wireframe: false}));
  tray.position.set(-0.1, -0.14, DESK.z - DESK.d / 2 + 0.2);
  room.add(tray);

  // monitor (27", 0.6 x 0.34 m) on a stand, back of the desk; its screen shows the live call log
  const mon = new THREE.Group();
  mon.position.set(-0.03, 0, -0.6);
  room.add(mon);
  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.008, 0.16), steel);
  stand.position.y = 0.004;
  mon.add(stand);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.025), steel);
  neck.position.set(0, 0.1, -0.05);
  mon.add(neck);
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.36, 0.025, 2, 0.006), black);
  body.position.set(0, 0.36, -0.03);
  body.castShadow = true;
  mon.add(body);
  const scr = document.createElement('canvas');
  scr.width = 1600;
  scr.height = 900;
  const scrTex = new THREE.CanvasTexture(scr);
  scrTex.colorSpace = THREE.SRGBColorSpace;
  scrTex.anisotropy = 8;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.3375), new THREE.MeshBasicMaterial({map: scrTex, toneMapped: false}));
  screen.position.set(0, 0.36, -0.0165);
  mon.add(screen);
  let lastKey = '';
  function setScreen(title, lines, footer) {
    const key = title + lines.join('\n') + footer;
    if (key === lastKey) return;
    lastKey = key;
    const g = scr.getContext('2d');
    g.fillStyle = '#16181d';
    g.fillRect(0, 0, 1600, 900);
    g.fillStyle = '#23262d';
    g.fillRect(0, 0, 1600, 54);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(34 + i * 30, 27, 9, 0, 7); g.fill(); });
    g.fillStyle = '#aeb4bf';
    g.font = '600 24px Inter, sans-serif';
    g.fillText('operator@hpc-lab: ~/rsa — zsh', 640, 35);
    g.font = '30px JetBrains Mono, monospace';
    g.fillStyle = '#7ee2a8';
    g.fillText(title.slice(0, 84), 30, 110);
    let y = 160;
    for (const l of lines) {
      g.fillStyle = l.startsWith('✓') || l.includes('OK') ? '#7ee2a8' : l.startsWith('k_') || l.includes('<<<') ? '#ffb27a' : '#e6e8ec';
      g.fillText(l.slice(0, 86), 30, y);
      y += 44;
    }
    g.fillStyle = '#ff6a1a';
    g.fillText(footer.slice(0, 86), 30, 860);
    scrTex.needsUpdate = true;
  }
  setScreen('$ make test', ['===> 328 passed, 0 failed', '', tr('ready — choose a scenario and press Run', 'prêt — choisissez un scénario et appuyez sur Lancer')], '');

  // keyboard + mouse
  const kb = new THREE.Mesh(new RoundedBoxGeometry(0.43, 0.014, 0.13, 2, 0.004), std({color: '#d7d9dd', roughness: 0.45, metalness: 0.6}));
  kb.position.set(-0.05, 0.007, 0.36);
  kb.castShadow = true;
  room.add(kb);
  const keys = new THREE.InstancedMesh(new RoundedBoxGeometry(0.016, 0.004, 0.016, 1, 0.002), std({color: '#f5f6f7', roughness: 0.5}), 78);
  let ki = 0;
  for (let r = 0; r < 6; r++) for (let c = 0; c < 13 && ki < 78; c++, ki++) {
    m4.makeTranslation(-0.05 - 0.2 + c * 0.0315 + (r % 2) * 0.006, 0.016, 0.36 - 0.052 + r * 0.0205);
    keys.setMatrixAt(ki, m4);
  }
  room.add(keys);
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), std({color: '#e4e6e9', roughness: 0.35}));
  mouse.scale.set(0.032, 0.014, 0.055);
  mouse.position.set(0.25, 0.006, 0.37);
  room.add(mouse);
  // power strip + mug
  const strip = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.03, 0.055, 2, 0.006), std({color: '#f0f0ee', roughness: 0.5}));
  strip.position.set(0.2, 0.015, -0.66);
  room.add(strip);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.095, 32, 1, true), std({color: '#1b2230', roughness: 0.4, side: THREE.DoubleSide}));
  mug.position.set(-1.0, 0.0475, 0.42);
  mug.castShadow = true;
  room.add(mug);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.037, 32), std({color: '#3b2316', roughness: 0.2}));
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.set(-1.0, 0.08, 0.42);
  room.add(coffee);
  const notebook = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.012, 0.297), std({color: '#c7362b', roughness: 0.7}));
  notebook.position.set(-1.0, 0.006, 0.12);
  notebook.rotation.y = 0.18;
  notebook.castShadow = true;
  room.add(notebook);

  // ---------------------------------------------------------------------------------------------- back wall
  const wb = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, 0.02), [frameMat, frameMat, frameMat, frameMat, std({map: whiteboardTex(), roughness: 0.25}), frameMat]);
  wb.position.set(-0.45, 1.02, ROOM.back + 0.012);
  room.add(wb);
  const wbFrame = new THREE.Mesh(new THREE.BoxGeometry(2.44, 1.24, 0.012), std({color: '#a8adb4', metalness: 0.8, roughness: 0.35}));
  wbFrame.position.set(-0.45, 1.02, ROOM.back + 0.005);
  room.add(wbFrame);
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.02, 0.06), wbFrame.material);
  ledge.position.set(-0.45, 0.41, ROOM.back + 0.035);
  room.add(ledge);
  for (const [x, c] of [[-1.3, '#1d3f8f'], [-1.2, '#b3261e'], [-1.1, '#1d6b3a']]) {
    const mk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.13, 12), std({color: c, roughness: 0.4}));
    mk.rotation.z = Math.PI / 2;
    mk.position.set(x, 0.43, ROOM.back + 0.04);
    room.add(mk);
  }
  const poster = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.825), std({map: posterTex(), roughness: 0.6}));
  poster.position.set(1.55, 1.1, ROOM.back + 0.006);
  room.add(poster);
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 48), [std({color: '#222', roughness: 0.4}), std({map: clockTex(), roughness: 0.4}), std({color: '#222'})]);
  clock.rotation.x = Math.PI / 2;
  clock.position.set(0.95, 1.85, ROOM.back + 0.025);
  room.add(clock);
  const hands = [0.11, 0.15].map((len, i) => {
    const hnd = new THREE.Mesh(new THREE.BoxGeometry(0.008 - i * 0.003, len, 0.004), std({color: '#111'}));
    hnd.geometry.translate(0, len / 2, 0);
    hnd.position.set(0.95, 1.85, ROOM.back + 0.05 + i * 0.004);
    room.add(hnd);
    return hnd;
  });
  // wall shelf with binders and a plant (right of the poster)
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.025, 0.25), std({color: '#f2f2f0', roughness: 0.6}));
  shelf.position.set(2.55, 1.35, ROOM.back + 0.13);
  shelf.castShadow = true;
  room.add(shelf);
  const binderCols = ['#1b2a41', '#c7362b', '#2f6fa8', '#d99a00', '#1b2a41', '#6b7280', '#2f6fa8'];
  binderCols.forEach((c, i) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.22), std({color: c, roughness: 0.65}));
    b.position.set(2.15 + i * 0.065, 1.513, ROOM.back + 0.13);
    if (i === 6) { b.rotation.z = -0.25; b.position.x += 0.04; }
    room.add(b);
  });

  // ---------------------------------------------------------------------------------------------- 42U rack, back right corner
  const rack = new THREE.Group();
  rack.position.set(2.75, F, -0.65);
  rack.rotation.y = -Math.PI / 2;
  room.add(rack);
  const RH = 2.0, RW = 0.6, RD = 1.0;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(RW, RH, RD), std({color: '#1c1e22', roughness: 0.55, metalness: 0.4}));
  cab.position.y = RH / 2;
  cab.castShadow = true;
  rack.add(cab);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(RW - 0.06, RH - 0.1), std({
    map: tex(256, 1024, (g, w, h) => {
      g.fillStyle = '#0d0e10'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#2b2e34';
      for (let y = 0; y < h; y += 8) for (let x = (y / 8) % 2 ? 4 : 0; x < w; x += 8) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); }
    }), roughness: 0.6, transparent: true, opacity: 0.92}));
  mesh.position.set(0, RH / 2, RD / 2 + 0.002);
  rack.add(mesh);
  // servers behind the mesh door, with LEDs
  for (let u = 0; u < 14; u++) {
    const y = 0.15 + u * 0.12;
    const s = new THREE.Mesh(new THREE.BoxGeometry(RW - 0.08, 0.085, 0.02), std({color: u % 4 === 0 ? '#2a2d33' : '#3a3e45', roughness: 0.5, metalness: 0.6}));
    s.position.set(0, y, RD / 2 - 0.03);
    rack.add(s);
    for (let k = 0; k < 3; k++) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.006, 0.002), new THREE.MeshBasicMaterial({color: '#21d07a', toneMapped: false}));
      led.position.set(0.18 + k * 0.02, y + 0.02, RD / 2 - 0.018);
      rack.add(led);
      blinkers.push({m: led, ph: u * 1.7 + k * 2.3, sp: 2 + ((u * 3 + k) % 5), c: k === 2 ? '#ffb020' : '#21d07a'});
    }
  }

  // ---------------------------------------------------------------------------------------------- office chair, pulled back to the right
  const chair = new THREE.Group();
  chair.position.set(1.45, F, 1.15);
  chair.rotation.y = -0.7;
  room.add(chair);
  const fabric = std({color: '#2b3445', roughness: 0.9});
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.08, 0.48, 3, 0.03), fabric);
  seat.position.y = 0.47;
  seat.castShadow = true;
  chair.add(seat);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.55, 0.06, 3, 0.03), fabric);
  back.position.set(0, 0.82, -0.23);
  back.rotation.x = -0.12;
  back.castShadow = true;
  chair.add(back);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 16), steel);
  post.position.y = 0.26;
  chair.add(post);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.04), black);
    arm.position.set(Math.cos(a) * 0.16, 0.07, Math.sin(a) * 0.16);
    arm.rotation.y = -a;
    chair.add(arm);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 16), black);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(Math.cos(a) * 0.31, 0.03, Math.sin(a) * 0.31);
    chair.add(wheel);
  }
  for (const sx of [-1, 1]) {
    const armrest = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.03, 0.28, 2, 0.01), black);
    armrest.position.set(sx * 0.27, 0.68, -0.02);
    chair.add(armrest);
    const sup = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.03), black);
    sup.position.set(sx * 0.27, 0.58, -0.05);
    chair.add(sup);
  }

  // plant in the front-left corner
  const plant = new THREE.Group();
  plant.position.set(-2.9, F, 2.2);
  room.add(plant);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.4, 32), std({color: '#e8e4dc', roughness: 0.7}));
  pot.position.y = 0.2;
  pot.castShadow = true;
  plant.add(pot);
  const leafMat = std({color: '#3f7a3a', roughness: 0.7, side: THREE.DoubleSide});
  const r = rngf(17);
  for (let k = 0; k < 26; k++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.55), leafMat);
    leaf.geometry.translate(0, 0.27, 0);
    const a = r() * Math.PI * 2;
    leaf.position.set(Math.cos(a) * 0.05, 0.38, Math.sin(a) * 0.05);
    leaf.rotation.set(0.25 + r() * 0.5, a, 0, 'YXZ');
    leaf.castShadow = true;
    plant.add(leaf);
  }
  room.traverse((o) => { if (o.isMesh && o.receiveShadow === false && o.parent !== room) o.receiveShadow = true; });

  function update(wall) {
    for (const b of blinkers) {
      const on = Math.sin(wall * b.sp + b.ph) > 0.2;
      b.m.material.color.set(on ? b.c : '#123018');
    }
    const now = new Date();
    const m = now.getMinutes() + now.getSeconds() / 60, hr = (now.getHours() % 12) + m / 60;
    hands[0].rotation.z = -(hr / 12) * Math.PI * 2;
    hands[1].rotation.z = -(m / 60) * Math.PI * 2;
  }
  return {room, desk: top, setScreen, update, DESK};
}
