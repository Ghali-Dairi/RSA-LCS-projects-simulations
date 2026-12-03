// The CUDA machine: a 2U GPU server on a bench, lid removable, with a host CPU, DIMMs, a fan wall, PSUs and a
// Tesla T4 (low profile, 168 x 69 mm, passive heatsink) lying in a riser. The card's heatsink lifts off to show the
// TU104 package and its 8 GDDR6 chips. An inspection display on an arm shows the die magnified: 6 GPCs, 48 SM
// slots of which 40 are enabled (the T4 configuration), the L2 in the middle, the 8 memory controllers on the
// sides. SMs light up with the thread blocks the schedule gives them; in kernel 3 their shared memory lights too.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {box, brushed, canvasTex, COL, cyl, honeycomb, led, M, roundRect, smColor, textPlane} from './mats.js';
import {SM_COUNT} from './sched.js';
import {tr} from './lang.js';

const BENCH_Y = 0.76;
const SCREEN = 0.66;

// SM slot -> SM id (40 enabled of 48, ids interleaved across GPCs like the hardware's block distribution)
const DISABLED = {0: [7], 1: [7], 2: [6, 7], 3: [7], 4: [6, 7], 5: [7]};
export const SM_SLOTS = (() => {
  const out = [];
  for (let k = 0; k < 8; k++)
    for (let g = 0; g < 6; g++) if (!DISABLED[g].includes(k)) out.push({g, k});
  return out; // out[id] = {g, k}
})();

const gpcCentre = (g) => ({x: [-0.205, 0, 0.205][g % 3], y: g < 3 ? 0.15 : -0.15});
const slotPos = (g, k) => {
  const c = gpcCentre(g);
  const col = k % 2;
  const row = Math.floor(k / 2);
  return {x: c.x + (col ? 0.047 : -0.047), y: c.y + [0.085, 0.028, -0.028, -0.085][row] - 0.006};
};

function dieTex() {
  return canvasTex(1024, 1024, (g, w, h) => {
    const P = (x, y) => [(x / SCREEN + 0.5) * w, (0.5 - y / SCREEN) * h];
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#1b2330');
    gr.addColorStop(1, '#121821');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    // fine silicon texture
    g.globalAlpha = 0.05;
    g.fillStyle = '#9fb3cc';
    for (let y = 0; y < h; y += 4) for (let x = (y / 4) % 2 ? 0 : 2; x < w; x += 4) g.fillRect(x, y, 1, 1);
    g.globalAlpha = 1;
    // memory controllers + GDDR6 PHY
    for (const side of [-1, 1])
      for (let k = 0; k < 4; k++) {
        const [x, y] = P(side * 0.305 - 0.02, 0.29 - k * 0.15);
        g.fillStyle = '#26324a';
        roundRect(g, x, y, 0.04 / SCREEN * w, 0.13 / SCREEN * h, 6);
        g.fill();
        g.save();
        g.translate(x + 0.02 / SCREEN * w, y + 0.065 / SCREEN * h);
        g.rotate(-Math.PI / 2);
        g.fillStyle = '#8fa3bf';
        g.font = '600 17px Inter';
        g.textAlign = 'center';
        g.fillText(`MC ${side < 0 ? k : k + 4} · GDDR6`, 0, 6);
        g.restore();
      }
    // L2 band + crossbar
    {
      const [x0, y0] = P(-0.29, 0.03);
      const [x1, y1] = P(0.29, -0.03);
      g.fillStyle = '#2b3a33';
      roundRect(g, x0, y0, x1 - x0, y1 - y0, 8);
      g.fill();
      g.strokeStyle = '#4c6b5c';
      g.lineWidth = 2;
      for (let k = 1; k < 16; k++) {
        const x = x0 + ((x1 - x0) * k) / 16;
        g.beginPath();
        g.moveTo(x, y0 + 6);
        g.lineTo(x, y1 - 6);
        g.stroke();
      }
      g.fillStyle = '#cfe3d8';
      g.font = '700 22px Inter';
      g.textAlign = 'center';
      g.fillText('L2 CACHE 4 MB · CROSSBAR', (x0 + x1) / 2, (y0 + y1) / 2 + 8);
    }
    // GPC outlines
    for (let gg = 0; gg < 6; gg++) {
      const c = gpcCentre(gg);
      const [x0, y0] = P(c.x - 0.097, c.y + 0.12);
      const [x1, y1] = P(c.x + 0.097, c.y - 0.12);
      g.strokeStyle = '#4a5a74';
      g.lineWidth = 3;
      roundRect(g, x0, y0, x1 - x0, y1 - y0, 10);
      g.stroke();
      g.fillStyle = '#8fa3bf';
      g.font = '700 18px Inter';
      g.textAlign = 'left';
      g.fillText(`GPC ${gg}`, x0 + 10, gg < 3 ? y0 + 22 : y1 - 10);
    }
    // host interface at the bottom
    const [hx, hy] = P(-0.12, -0.285);
    g.fillStyle = '#3a2f4a';
    roundRect(g, hx, hy, (0.24 / SCREEN) * w, (0.026 / SCREEN) * h, 6);
    g.fill();
    g.fillStyle = '#d6c8ee';
    g.font = '700 16px Inter';
    g.textAlign = 'center';
    g.fillText('PCIe 3.0 ×16 HOST INTERFACE · GIGATHREAD', hx + (0.12 / SCREEN) * w, hy + 18);
  });
}

function smTex(id) {
  return canvasTex(256, 144, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e6e9ee';
    for (let k = 0; k < 4; k++) g.fillRect(10 + k * 60, 42, 52, 58);
    g.fillStyle = '#c9ced6';
    for (let k = 0; k < 4; k++) for (let r = 0; r < 4; r++) g.fillRect(16 + k * 60, 50 + r * 12, 40, 7);
    g.fillStyle = '#d7dbe2';
    g.fillRect(10, 108, w - 20, 26);
    g.fillStyle = '#1b2330';
    g.font = '800 30px Inter';
    g.textBaseline = 'middle';
    g.fillText(id === null ? 'SM —' : `SM ${id}`, 12, 21);
    g.font = '600 15px Inter';
    g.fillStyle = '#4a5568';
    g.fillText('L1 / SHARED 64 KB', 16, 122);
    g.textAlign = 'right';
    g.fillText('4 × 16 FP32', w - 12, 21);
  });
}

export function buildGPU() {
  const root = new THREE.Group();
  // ---------------------------------------------------------------- bench
  box(1.1, 0.04, 0.8, M.table, 0, BENCH_Y - 0.02, 0, root, 0.008);
  box(1.1, 0.012, 0.8, M.tableEdge, 0, BENCH_Y - 0.046, 0, root);
  for (const x of [-0.5, 0.5]) for (const z of [-0.34, 0.34]) cyl(0.022, BENCH_Y - 0.05, M.tableEdge, x, (BENCH_Y - 0.05) / 2, z, root);
  const benchLabel = textPlane(tr('CUDA NODE · Tesla T4 (Colab)', 'NŒUD CUDA · Tesla T4 (Colab)'), {h: 0.026, color: '#2b3038', weight: 800});
  benchLabel.position.set(0, BENCH_Y - 0.021, 0.4015);
  root.add(benchLabel);

  // ---------------------------------------------------------------- chassis
  const ch = new THREE.Group();
  ch.position.set(0, BENCH_Y, 0);
  root.add(ch);
  const HH = 0.087;
  box(0.44, 0.003, 0.7, M.chassis, 0, 0.0015, 0, ch);
  for (const x of [-0.219, 0.219]) box(0.003, HH, 0.7, M.chassis, x, HH / 2, 0, ch);
  box(0.44, HH, 0.003, M.chassis, 0, HH / 2, -0.349, ch);
  const lid = new THREE.Group();
  ch.add(lid);
  box(0.44, 0.003, 0.7, M.chassisLight, 0, HH, 0, lid);
  const ventTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#9aa1aa';
    g.fillRect(0, 0, w, h);
    honeycomb(g, 40, 30, w - 80, 90, 7, '#5e646c');
    g.fillStyle = '#2b3038';
    g.font = '800 26px Inter';
    g.fillText(tr('GPU SERVER 2U', 'SERVEUR GPU 2U'), 40, 170);
    g.font = '600 18px Inter';
    g.fillText(tr('lift to service · 1 × Tesla T4', "soulever pour l'entretien · 1 × Tesla T4"), 40, 205);
  });
  const lidTop = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.22).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({map: ventTex, metalness: 0.5, roughness: 0.45}));
  lidTop.position.set(0, HH + 0.0016, 0.2);
  lid.add(lidTop);
  // front bezel
  const bezTex = canvasTex(1024, 200, (g, w, h) => {
    brushed(g, w, h, '#4d535b', '#3c4148');
    for (let k = 0; k < 8; k++) {
      const x = 50 + k * 70;
      g.fillStyle = '#1d2024';
      g.fillRect(x, 20, 64, h - 40);
      honeycomb(g, x + 6, 30, 52, h - 80, 5, '#2a2d32');
      g.fillStyle = '#7b828c';
      g.fillRect(x + 8, h - 44, 48, 12);
    }
    honeycomb(g, 640, 20, 200, h - 40, 7, '#25282d');
    g.fillStyle = '#2c3036';
    roundRect(g, 860, 20, 130, h - 40, 10);
    g.fill();
    g.fillStyle = '#c2c8d0';
    g.font = '600 16px Inter';
    g.fillText('PWR', 880, 52);
    g.fillText('GPU', 880, 102);
    g.fillText('HOST', 880, 152);
  });
  box(0.4826, HH, 0.004, M.dark, 0, HH / 2, 0.351, ch);
  const bez = new THREE.Mesh(new THREE.PlaneGeometry(0.4826, HH), new THREE.MeshStandardMaterial({map: bezTex, metalness: 0.45, roughness: 0.5}));
  bez.position.set(0, HH / 2, 0.3535);
  ch.add(bez);
  const fled = (py) => {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, 0.002), led());
    l.position.set(((955 / 1024) - 0.5) * 0.4826, HH * (1 - py / 200), 0.355);
    ch.add(l);
    return l;
  };
  const ledPwr = fled(46);
  const ledGpu = fled(96);
  const ledHost = fled(146);

  // interior
  box(0.42, 0.002, 0.56, M.pcbDark, 0, 0.004, -0.06, ch);
  for (let k = 0; k < 5; k++) {
    const fg = new THREE.Group();
    fg.position.set(-0.168 + k * 0.084, 0.04, 0.12);
    ch.add(fg);
    box(0.07, 0.07, 0.03, M.fan, 0, 0, 0, fg);
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.031, 28).rotateX(Math.PI / 2), M.port);
    fg.add(hole);
  }
  const rotors = [];
  {
    const parts = [new THREE.CylinderGeometry(0.01, 0.01, 0.012, 20).rotateX(Math.PI / 2)];
    for (let k = 0; k < 7; k++) {
      const b = new THREE.BoxGeometry(0.025, 0.007, 0.0015);
      b.translate(0.018, 0, 0);
      b.rotateX(0.35);
      b.rotateZ((k / 7) * Math.PI * 2);
      parts.push(b);
    }
    const rg = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    for (let k = 0; k < 5; k++) {
      const r = new THREE.Mesh(rg, M.plastic);
      r.position.set(-0.168 + k * 0.084, 0.04, 0.128);
      ch.add(r);
      rotors.push(r);
    }
  }
  for (let k = 0; k < 8; k++) box(0.06, HH * 0.85, 0.12, M.plastic, -0.19 + 0.03 + k * 0.0535 * 0.7, HH / 2, 0.28, ch).scale.set(0.62, 1, 1);
  // host CPU + heatsink + DIMMs
  const cpu = new THREE.Group();
  cpu.position.set(-0.1, 0.005, -0.07);
  ch.add(cpu);
  box(0.09, 0.006, 0.1, M.copper, 0, 0.003, 0, cpu);
  {
    const fins = [];
    for (let k = 0; k < 24; k++) {
      const g = new THREE.BoxGeometry(0.0009, 0.05, 0.1);
      g.translate(-0.042 + k * 0.00365, 0.031, 0);
      fins.push(g);
    }
    const f = new THREE.Mesh(mergeGeometries(fins), M.alu);
    f.castShadow = true;
    cpu.add(f);
  }
  const hostGlowMat = led(COL.accent);
  hostGlowMat.transparent = true;
  hostGlowMat.opacity = 0;
  const hostGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.088, 0.098).rotateX(-Math.PI / 2), hostGlowMat);
  hostGlow.position.y = 0.0575;
  cpu.add(hostGlow);
  for (const side of [-1, 1]) for (let k = 0; k < 4; k++) box(0.0035, 0.034, 0.13, k % 2 ? M.plastic : M.pcb, -0.1 + side * (0.058 + k * 0.009), 0.022, -0.07, ch);
  box(0.075, 0.04, 0.2, M.chassisLight, -0.16, 0.024, -0.245, ch);
  box(0.075, 0.04, 0.2, M.chassisLight, -0.075, 0.024, -0.245, ch);

  // ---------------------------------------------------------------- Tesla T4
  const card = new THREE.Group();
  card.position.set(0.12, 0.05, -0.215);
  ch.add(card);
  box(0.004, 0.044, 0.05, M.pcb, 0.05, -0.024, 0.0, card); // riser
  box(0.012, 0.01, 0.09, M.dark, 0.05, -0.044, 0, card);
  box(0.069, 0.0016, 0.168, M.pcb, 0, 0, 0, card);
  box(0.004, 0.0012, 0.08, M.gold, 0.035, -0.0012, 0.01, card);
  box(0.07, 0.03, 0.002, M.silver, 0, 0.004, -0.085, card); // bracket
  const pkg = box(0.0375, 0.0015, 0.0375, M.substrate, 0, 0.0016, 0.012, card);
  const die = box(0.0233, 0.0009, 0.0233, M.die, 0, 0.0028, 0.012, card);
  pkg.castShadow = false;
  for (const [x, z] of [[-0.027, -0.006], [-0.027, 0.012], [-0.027, 0.03], [0.027, -0.006], [0.027, 0.012], [0.027, 0.03], [-0.009, -0.018], [0.009, -0.018]])
    box(0.012, 0.0012, 0.014, M.plastic, x, 0.0014, z + 0.0, card);
  for (let k = 0; k < 6; k++) box(0.006, 0.005, 0.006, M.dark, -0.024 + k * 0.0095, 0.0033, -0.05, card);
  for (let k = 0; k < 8; k++) cyl(0.0018, 0.005, M.alu, -0.026 + k * 0.0074, 0.0033, -0.062, card, 10);
  const chips = textPlane('TU104', {h: 0.004, color: '#d6dbe2', weight: 700});
  chips.rotation.x = -Math.PI / 2;
  chips.position.set(0, 0.0034, 0.012);
  card.add(chips);
  // heatsink + shroud (lifts off)
  const shroud = new THREE.Group();
  card.add(shroud);
  {
    const fins = [];
    for (let k = 0; k < 26; k++) {
      const g = new THREE.BoxGeometry(0.0008, 0.012, 0.158);
      g.translate(-0.032 + k * 0.00256, 0.0076, 0.002);
      fins.push(g);
    }
    const f = new THREE.Mesh(mergeGeometries(fins), M.alu);
    f.castShadow = true;
    shroud.add(f);
    box(0.06, 0.002, 0.15, M.copper, 0, 0.0028, 0.004, shroud);
    const topTex = canvasTex(512, 1200, (g, w, h) => {
      brushed(g, w, h, '#3a3e45', '#2d3036');
      g.fillStyle = '#e8eaed';
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-Math.PI / 2);
      g.font = '800 96px Inter';
      g.textAlign = 'center';
      g.fillText('TESLA T4', 0, -30);
      g.font = '600 40px Inter';
      g.fillStyle = '#b5bcc6';
      g.fillText('70 W · 16 GB GDDR6 · 40 SM', 0, 50);
      g.restore();
      g.fillStyle = '#76b947';
      g.fillRect(0, 0, w, 14);
    });
    box(0.068, 0.0028, 0.166, new THREE.MeshStandardMaterial({map: topTex, metalness: 0.55, roughness: 0.4}), 0, 0.0152, 0.002, shroud);
    for (const x of [-0.034, 0.034]) box(0.0012, 0.013, 0.166, M.frame, x, 0.008, 0.002, shroud);
  }
  // PCIe lanes card -> host CPU (gold traces) and the route packets follow
  const pcie = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0.12, 0.052, -0.203),
      new THREE.Vector3(0.17, 0.02, -0.215),
      new THREE.Vector3(0.16, 0.007, -0.16),
      new THREE.Vector3(0.02, 0.0065, -0.12),
      new THREE.Vector3(-0.07, 0.0065, -0.08),
      new THREE.Vector3(-0.1, 0.012, -0.07),
    ],
    false,
    'centripetal',
  );
  for (let k = 0; k < 4; k++) {
    const off = (k - 1.5) * 0.0028;
    const pts = pcie.getPoints(60).map((p) => p.clone().add(new THREE.Vector3(0, 0, off)));
    const lane = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.0009, 6, false), M.gold);
    ch.add(lane);
  }

  // ---------------------------------------------------------------- inspection display (die x ~28)
  const disp = new THREE.Group();
  disp.position.set(0.05, 1.42, -0.36);
  disp.rotation.x = -0.12;
  disp.scale.setScalar(0.85);
  root.add(disp);
  cyl(0.016, 1.1 - BENCH_Y, M.tableEdge, 0.05, BENCH_Y + (1.1 - BENCH_Y) / 2, -0.375, root);
  box(0.16, 0.012, 0.05, M.tableEdge, 0.05, BENCH_Y + 0.006, -0.375, root, 0.004);
  box(SCREEN + 0.06, SCREEN + 0.1, 0.03, M.frame, 0, -0.015, -0.017, disp, 0.012);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN, SCREEN), new THREE.MeshBasicMaterial({map: dieTex(), toneMapped: false}));
  disp.add(screen);
  const dispTitle = textPlane(tr('TU104 DIE · 40 SM ACTIVE · ×28', 'PUCE TU104 · 40 SM ACTIFS · ×28'), {h: 0.026, color: '#e8eaed', weight: 800});
  dispTitle.position.set(0, -SCREEN / 2 - 0.038, 0.001);
  disp.add(dispTitle);
  const sms = [];
  const tileGeo = new THREE.BoxGeometry(0.085, 0.048, 0.006);
  for (let g = 0; g < 6; g++)
    for (let k = 0; k < 8; k++) {
      const id = SM_SLOTS.findIndex((s) => s.g === g && s.k === k);
      const {x, y} = slotPos(g, k);
      const mat = new THREE.MeshStandardMaterial({map: smTex(id < 0 ? null : id), color: id < 0 ? '#3a404b' : '#8d97a6', emissive: '#000000', roughness: 0.6, metalness: 0.1});
      const t = new THREE.Mesh(tileGeo, mat);
      t.position.set(x, y, 0.004);
      disp.add(t);
      const smem = new THREE.Mesh(new THREE.PlaneGeometry(0.077, 0.009), led(COL.off));
      smem.material.transparent = true;
      smem.material.opacity = 0;
      smem.position.set(x, y - 0.0155, 0.0072);
      disp.add(smem);
      if (id >= 0) sms[id] = {mesh: t, mat, smem, g, k, glow: 0};
    }
  // leader lines from the real die to the display
  const lineMat = new THREE.LineBasicMaterial({color: COL.accent, transparent: true, opacity: 0.35});
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(24), 3));
  const leaders = new THREE.LineSegments(lineGeo, lineMat);
  root.add(leaders);

  const v = new THREE.Vector3();
  const tmpC = new THREE.Color();
  /** st: {power, active (cuda run), smState[], smLoad[] (0..1), k3, hostState, lidOff, cardOpen, dt, T} */
  function update(st) {
    // lid + card
    const lk = lidState.k = lidState.k + ((st.lidOff ? 1 : 0) - lidState.k) * Math.min(1, st.dt * 4);
    lid.position.set(0, lk * 0.26, -lk * 0.22);
    lid.rotation.x = -lk * 0.5;
    lid.visible = lk < 0.985;
    const ck = (cardState.k = cardState.k + ((st.cardOpen ? 1 : 0) - cardState.k) * Math.min(1, st.dt * 4));
    shroud.position.set(-ck * 0.08, ck * 0.075, 0);
    shroud.rotation.z = ck * 0.28;
    // fans
    const target = !st.power ? 0 : st.active ? 30 : 12;
    fanState.v += (target - fanState.v) * Math.min(1, st.dt * 1.5);
    fanState.a += fanState.v * st.dt;
    for (const r of rotors) r.rotation.z = fanState.a;
    // LEDs
    ledPwr.material.color.set(st.power ? '#7fb8ff' : COL.off).multiplyScalar(st.power ? 3.8 : 1);
    const anyBusy = st.smState.some((s) => s === 0);
    ledGpu.material.color.set(!st.power ? COL.off : anyBusy ? COL.accent : st.active ? COL.idle : '#24442e').multiplyScalar(st.power ? 3.8 : 1);
    ledHost.material.color.set(!st.power ? COL.off : st.hostState === 0 ? COL.accent : st.hostState === 1 ? COL.wait : st.hostState === 2 ? COL.comm : '#24442e').multiplyScalar(st.power ? 3.8 : 1);
    hostGlowMat.opacity = st.power && st.hostState === 0 ? 0.6 + 0.2 * Math.sin(st.T * 9) : 0;
    // SMs
    for (let s = 0; s < SM_COUNT; s++) {
      const sm = sms[s];
      const busy = st.power && st.smState[s] === 0;
      sm.glow += ((busy ? 1 : 0) - sm.glow) * Math.min(1, st.dt * 14);
      tmpC.set(smColor(s));
      sm.mat.color.set(st.power ? '#c7ced8' : '#59606b').lerp(tmpC, sm.glow * 0.65);
      sm.mat.emissive.copy(tmpC).multiplyScalar(sm.glow * 0.55);
      sm.mesh.position.z = 0.004 + sm.glow * 0.006;
      sm.smem.material.opacity = busy && st.k3 ? 0.95 : 0;
      sm.smem.material.color.set(COL.accent).multiplyScalar(1.8);
    }
    // leaders: die corners -> display corners
    const a = lineGeo.attributes.position.array;
    const dc = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    die.updateWorldMatrix(true, false);
    disp.updateWorldMatrix(true, false);
    root.updateWorldMatrix(true, false);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    for (let k = 0; k < 4; k++) {
      v.set(dc[k][0] * 0.0116, 0.0005, dc[k][1] * 0.0116).applyMatrix4(die.matrixWorld).applyMatrix4(inv);
      a.set([v.x, v.y, v.z], k * 6);
      v.set((dc[k][0] * SCREEN) / 2, (-dc[k][1] * SCREEN) / 2, 0).applyMatrix4(disp.matrixWorld).applyMatrix4(inv);
      a.set([v.x, v.y, v.z], k * 6 + 3);
    }
    lineGeo.attributes.position.needsUpdate = true;
    lineMat.opacity = st.power ? 0.2 + 0.25 * ck : 0.08;
  }
  const lidState = {k: 0};
  const cardState = {k: 0};
  const fanState = {v: 0, a: 0};

  // PCIe point in root coordinates (u: 0 at the GPU, 1 at the CPU)
  const pcieAt = (u, out) => pcie.getPointAt(Math.min(1, Math.max(0, u)), out).add(ch.position);

  const anchors = {
    card: () => new THREE.Vector3(0.12, BENCH_Y + 0.055, -0.17),
    cpu: () => new THREE.Vector3(-0.1, BENCH_Y + 0.07, -0.07),
    display: () => new THREE.Vector3(0.05 + 0.26, 1.42 + 0.22, -0.36),
    pcie: () => pcieAt(0.55, new THREE.Vector3()),
    die: () => die.getWorldPosition(new THREE.Vector3()).sub(root.getWorldPosition(new THREE.Vector3())),
  };

  return {root, update, pcieAt, sms, anchors, disp, die, ch};
}
