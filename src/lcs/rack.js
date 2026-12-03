// The MPI cluster: a 24U rack with a top-of-rack switch, a cable manager, 8 compute nodes (2U each, one MPI rank
// per node), blanks and a UPS. Every node has a working front panel (status LED bar, power LED, NIC port with a
// patch cable to its switch port) and a real interior (motherboard, two CPU heatsinks, DIMMs, fan wall, PSU)
// that slides out on its rails when the node is opened.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {box, brushed, canvasTex, COL, cyl, honeycomb, led, M, RANK_COLORS, roundRect, textPlane} from './mats.js';
import {tr} from './lang.js';

export const U = 0.04445;
const BASE = 0.12;
const W19 = 0.4826;
const FRONT = 0.485;
export const NODES = 8;

const px2m = (px, wpx = 1024) => (px / wpx - 0.5) * W19;

// ------------------------------------------------------------------ shared geometry
const finGeo = (() => {
  const fins = [];
  for (let k = 0; k < 22; k++) {
    const g = new THREE.BoxGeometry(0.0009, 0.044, 0.09);
    g.translate(-0.038 + k * 0.0036, 0, 0);
    fins.push(g);
  }
  return mergeGeometries(fins);
})();
const rotorGeo = (() => {
  const parts = [new THREE.CylinderGeometry(0.009, 0.009, 0.012, 20).rotateX(Math.PI / 2)];
  for (let k = 0; k < 7; k++) {
    const b = new THREE.BoxGeometry(0.022, 0.006, 0.0015);
    b.translate(0.016, 0, 0);
    b.rotateX(0.35);
    b.rotateZ((k / 7) * Math.PI * 2);
    parts.push(b);
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
})();

function heatsink(parent, x, z, y0) {
  const g = new THREE.Group();
  g.position.set(x, y0, z);
  box(0.08, 0.006, 0.09, M.copper, 0, 0.003, 0, g);
  const f = new THREE.Mesh(finGeo, M.alu);
  f.position.y = 0.006 + 0.022;
  f.castShadow = true;
  f.receiveShadow = true;
  g.add(f);
  parent.add(g);
  return g;
}

function fan(parent, x, y, z, size = 0.06) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(size, size, 0.03), M.fan);
  housing.castShadow = true;
  g.add(housing);
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.46, size * 0.46, 0.031, 28).rotateX(Math.PI / 2), M.port);
  g.add(hole);
  const rotor = new THREE.Mesh(rotorGeo, M.plastic);
  rotor.position.z = 0.004;
  rotor.scale.setScalar(size / 0.06);
  g.add(rotor);
  parent.add(g);
  return rotor;
}

// ------------------------------------------------------------------ front panels
function nodeBezelTex(r) {
  return canvasTex(1024, 184, (g, w, h) => {
    brushed(g, w, h, '#5b616a', '#474c54');
    // ears with handles and screws
    for (const x0 of [0, w - 44]) {
      g.fillStyle = '#3a3e45';
      g.fillRect(x0, 0, 44, h);
      g.fillStyle = '#2a2d32';
      roundRect(g, x0 + 10, 26, 24, h - 52, 10);
      g.fill();
      g.fillStyle = '#9ca2ab';
      for (const y of [14, h - 14]) {
        g.beginPath();
        g.arc(x0 + 22, y, 6, 0, Math.PI * 2);
        g.fill();
      }
    }
    // 12 drive bays
    for (let k = 0; k < 12; k++) {
      const x = 56 + k * 48;
      g.fillStyle = '#1d2024';
      g.fillRect(x, 14, 44, h - 28);
      g.fillStyle = '#30343a';
      g.fillRect(x + 3, 17, 38, h - 34);
      honeycomb(g, x + 6, 24, 32, 92, 4, '#1b1d21');
      g.fillStyle = '#7b828c';
      g.fillRect(x + 6, h - 50, 32, 14);
      g.fillStyle = k < 2 ? '#47c56a' : '#2b4a35';
      g.fillRect(x + 8, h - 30, 6, 6);
    }
    // vents + label plate + rank stripe
    honeycomb(g, 650, 16, 196, h - 32, 6, '#25282d');
    g.fillStyle = '#f2f3f5';
    roundRect(g, 664, 26, 168, 70, 8);
    g.fill();
    g.fillStyle = RANK_COLORS[r];
    roundRect(g, 664, 26, 18, 70, 6);
    g.fill();
    g.fillStyle = '#16191d';
    g.font = tr('800 34px Inter', '800 30px Inter');
    g.textBaseline = 'middle';
    g.fillText(tr(`NODE ${r}`, `NŒUD ${r}`), 694, 50);
    g.font = '600 20px Inter';
    g.fillStyle = '#4a5058';
    g.fillText(tr(`MPI rank ${r}`, `rang MPI ${r}`), 694, 80);
    // panel behind the LEDs / port / button
    g.fillStyle = '#2c3036';
    roundRect(g, 856, 14, 118, h - 28, 8);
    g.fill();
    g.fillStyle = '#9ca2ab';
    g.font = '600 15px Inter';
    g.fillText('STATUS', 870, h - 30);
    g.fillText('NIC', 870, 86);
    g.fillText('PWR', 930, 30);
  });
}

function switchBezelTex() {
  return canvasTex(1024, 94, (g, w, h) => {
    brushed(g, w, h, '#2f3339', '#25282d');
    g.fillStyle = '#e8eaed';
    g.font = '800 22px Inter';
    g.textBaseline = 'middle';
    g.fillText('TOR SWITCH', 54, 34);
    g.font = '600 15px Inter';
    g.fillStyle = '#9ca2ab';
    g.fillText(tr('24 × 10GbE · MPI fabric', '24 × 10GbE · réseau MPI'), 54, 62);
    for (let k = 0; k < 24; k++) {
      const col = k % 12;
      const row = Math.floor(k / 12);
      const x = 300 + col * 40 + Math.floor(col / 6) * 14;
      const y = 14 + row * 38;
      g.fillStyle = '#0b0c0e';
      g.fillRect(x, y + 6, 32, 24);
      g.fillStyle = '#1d1f23';
      g.fillRect(x + 8, y + 6, 16, 5);
      g.fillStyle = '#c8a24a';
      for (let p = 0; p < 6; p++) g.fillRect(x + 5 + p * 4, y + 24, 2, 4);
      g.fillStyle = '#9ca2ab';
      g.font = '600 10px Inter';
      g.fillText(String(k + 1), x + 12, row ? y + 38 : y + 1);
    }
    for (let k = 0; k < 4; k++) {
      g.fillStyle = '#121316';
      g.fillRect(840 + k * 34, 26, 28, 40);
      g.fillStyle = '#3c4047';
      g.fillRect(844 + k * 34, 30, 20, 32);
    }
    g.fillStyle = '#9ca2ab';
    g.fillText('SFP+', 880, 80);
  });
}

const portPx = (k) => {
  const col = k % 12;
  const row = Math.floor(k / 12);
  return {x: 300 + col * 40 + Math.floor(col / 6) * 14 + 16, y: 14 + row * 38 + 18};
};

// ------------------------------------------------------------------ the rack
export function buildRack() {
  const root = new THREE.Group();
  const H = BASE + 24 * U + 0.03;
  // frame
  for (const x of [-0.285, 0.285])
    for (const z of [-0.485, 0.485]) box(0.03, H, 0.03, M.frame, x, H / 2, z, root);
  box(0.6, 0.03, 1.0, M.frame, 0, H - 0.015, 0, root, 0.004);
  box(0.6, 0.09, 1.0, M.frame, 0, 0.045, 0, root, 0.004);
  for (const x of [-0.3, 0.3]) box(0.006, H - 0.12, 0.97, M.panel, x, (H - 0.12) / 2 + 0.09, 0, root);
  box(0.57, H - 0.12, 0.006, M.panel, 0, (H - 0.12) / 2 + 0.09, -0.48, root);
  for (const x of [-0.22, 0.22]) for (const z of [-0.4, 0.4]) cyl(0.022, 0.03, M.rubber, x, 0.0, z, root).rotation.set(Math.PI / 2, 0, 0);
  // mounting rails with U holes and numbers
  const railTex = canvasTex(64, 24 * 48, (g, w, h) => {
    g.fillStyle = '#3d424a';
    g.fillRect(0, 0, w, h);
    for (let u = 0; u < 24; u++) {
      for (let k = 0; k < 3; k++) {
        g.fillStyle = '#121316';
        g.fillRect(22, u * 48 + 8 + k * 14, 14, 9);
      }
      g.fillStyle = '#aab0b8';
      g.font = '600 13px Inter';
      g.fillText(String(24 - u), 2, u * 48 + 28);
    }
  });
  railTex.anisotropy = 8;
  for (const x of [-0.2413 - 0.012, 0.2413 + 0.012]) {
    const rail = box(0.024, 24 * U, 0.004, new THREE.MeshStandardMaterial({map: railTex, metalness: 0.5, roughness: 0.5}), x, BASE + 12 * U, FRONT - 0.006, root);
    rail.castShadow = false;
  }
  const title = textPlane(tr('MPI CLUSTER · 8 NODES', 'CLUSTER MPI · 8 NŒUDS'), {h: 0.022, color: '#e8eaed', weight: 800});
  title.position.set(0, H - 0.015, 0.502);
  root.add(title);

  // ---------------------------------------------------------------- switch (U24)
  const swY = BASE + 23 * U + U / 2;
  const sw = new THREE.Group();
  sw.position.set(0, swY, FRONT);
  root.add(sw);
  box(0.44, 0.042, 0.42, M.dark, 0, 0, -0.21, sw);
  const swFront = new THREE.Mesh(new THREE.PlaneGeometry(W19, U * 0.98), new THREE.MeshStandardMaterial({map: switchBezelTex(), metalness: 0.4, roughness: 0.55}));
  swFront.position.z = 0.0035;
  sw.add(box(W19, U * 0.98, 0.003, M.dark, 0, 0, 0.001));
  sw.add(swFront);
  const portLeds = [];
  for (let k = 0; k < 24; k++) {
    const {x, y} = portPx(k);
    const mx = px2m(x);
    const my = (0.5 - y / 94) * U * 0.98;
    const row = Math.floor(k / 12);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.0018, 0.0015), led());
    l.position.set(mx + 0.004, my + (row ? -0.0075 : 0.0075), 0.005);
    sw.add(l);
    portLeds.push({mesh: l, x: mx, y: my, flash: -9});
  }
  const swStatus = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 0.002), led(COL.idle));
  swStatus.position.set(px2m(990), 0.006, 0.005);
  sw.add(swStatus);

  // cable manager (U23)
  const cmY = BASE + 22 * U + U / 2;
  box(W19, U * 0.96, 0.03, M.dark, 0, cmY, FRONT + 0.012, root, 0.003);
  const brush = canvasTex(1024, 94, (g, w, h) => {
    g.fillStyle = '#202226';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0d0e10';
    g.fillRect(60, 36, w - 120, 22);
    g.strokeStyle = 'rgba(255,255,255,.07)';
    for (let x = 60; x < w - 60; x += 3) {
      g.beginPath();
      g.moveTo(x, 30);
      g.lineTo(x + 2, 64);
      g.stroke();
    }
  });
  const cmFace = new THREE.Mesh(new THREE.PlaneGeometry(W19, U * 0.96), new THREE.MeshStandardMaterial({map: brush, roughness: 0.8}));
  cmFace.position.set(0, cmY, FRONT + 0.0275);
  root.add(cmFace);

  // ---------------------------------------------------------------- nodes
  const nodes = [];
  const bezelGeo = new THREE.PlaneGeometry(W19, 2 * U * 0.98);
  for (let r = 0; r < NODES; r++) {
    const y = BASE + (20 - 2 * r) * U + U;
    const g = new THREE.Group();
    g.position.set(0, y, FRONT);
    root.add(g);
    const hh = 2 * U * 0.96;
    // tray, walls, lid
    box(0.44, 0.003, 0.7, M.chassis, 0, -hh / 2 + 0.0015, -0.35, g);
    for (const x of [-0.219, 0.219]) box(0.003, hh, 0.7, M.chassis, x, 0, -0.35, g);
    box(0.44, hh, 0.003, M.chassis, 0, 0, -0.7, g);
    const lid = box(0.44, 0.003, 0.7, M.chassisLight, 0, hh / 2 - 0.0015, -0.35, g);
    // front bezel
    box(W19, 2 * U * 0.98, 0.004, M.dark, 0, 0, 0.0, g);
    const bezel = new THREE.Mesh(bezelGeo, new THREE.MeshStandardMaterial({map: nodeBezelTex(r), metalness: 0.45, roughness: 0.5}));
    bezel.position.z = 0.0022;
    g.add(bezel);
    // LEDs, button, NIC
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.0045, 0.002), led());
    ledBar.position.set(px2m(915), (0.5 - 128 / 184) * 2 * U, 0.004);
    g.add(ledBar);
    const pwr = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.003, 20).rotateX(Math.PI / 2), led());
    pwr.position.set(px2m(950), (0.5 - 44 / 184) * 2 * U, 0.004);
    g.add(pwr);
    const portPos = new THREE.Vector3(px2m(912), (0.5 - 88 / 184) * 2 * U, 0.003);
    box(0.012, 0.0095, 0.004, M.port, portPos.x, portPos.y, 0.002, g);
    const plug = box(0.0115, 0.009, 0.016, new THREE.MeshStandardMaterial({color: RANK_COLORS[r], roughness: 0.45}), portPos.x, portPos.y, 0.011, g);
    plug.castShadow = false;
    // interior
    const inside = new THREE.Group();
    g.add(inside);
    const floorY = -hh / 2 + 0.003;
    box(0.42, 0.002, 0.42, M.pcbDark, 0, floorY + 0.001, -0.47, inside);
    const sinks = [heatsink(inside, -0.09, -0.42, floorY + 0.002), heatsink(inside, 0.09, -0.42, floorY + 0.002)];
    const glowMat = led(COL.off);
    glowMat.transparent = true;
    glowMat.opacity = 0.0;
    const glows = sinks.map((s) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.078, 0.088).rotateX(-Math.PI / 2), glowMat);
      p.position.y = 0.0515;
      s.add(p);
      return p;
    });
    for (const cx of [-0.09, 0.09])
      for (const side of [-1, 1])
        for (let k = 0; k < 4; k++) {
          const d = box(0.0035, 0.032, 0.13, k % 2 ? M.plastic : M.pcb, cx + side * (0.05 + k * 0.009), floorY + 0.018, -0.42, inside);
          d.castShadow = false;
        }
    const rotors = [];
    for (let k = 0; k < 6; k++) rotors.push(fan(inside, -0.175 + k * 0.07, 0, -0.2, 0.06));
    for (let k = 0; k < 12; k++) box(0.044, hh * 0.9, 0.11, M.plastic, -0.2 + 0.0225 + k * 0.0335 * 0.74, 0, -0.06, inside).scale.set(0.72, 1, 1);
    box(0.08, 0.04, 0.2, M.chassisLight, 0.16, floorY + 0.02, -0.58, inside);
    box(0.08, 0.04, 0.2, M.chassisLight, 0.06, floorY + 0.02, -0.58, inside);
    box(0.05, 0.03, 0.09, M.pcb, -0.16, floorY + 0.016, -0.62, inside); // NIC card
    nodes.push({r, group: g, baseZ: FRONT, lid, ledBar, pwr, plug, portPos, rotors, glows, glowMat, inside, slide: 0, y, fanA: Math.random() * 6});
  }

  // blanks + UPS
  for (let u = 4; u <= 6; u++) {
    const b = box(W19, U * 0.96, 0.004, M.dark, 0, BASE + (u - 1) * U + U / 2, FRONT, root);
    b.castShadow = false;
  }
  const upsTex = canvasTex(1024, 280, (g, w, h) => {
    brushed(g, w, h, '#30343a', '#26292e');
    honeycomb(g, 60, 30, 560, h - 60, 9, '#1a1c20');
    g.fillStyle = '#0d1a16';
    roundRect(g, 680, 60, 230, 110, 10);
    g.fill();
    g.fillStyle = '#7de0b0';
    g.font = '700 30px JetBrains Mono';
    g.fillText('ONLINE', 700, 102);
    g.font = '400 22px JetBrains Mono';
    g.fillText('LOAD 38%  230V', 700, 146);
    g.fillStyle = '#e8eaed';
    g.font = '800 24px Inter';
    g.fillText('UPS 1500 VA', 690, 220);
  });
  const ups = box(W19, 3 * U * 0.98, 0.01, new THREE.MeshStandardMaterial({map: upsTex, metalness: 0.4, roughness: 0.55}), 0, BASE + 1.5 * U, FRONT, root);
  ups.castShadow = false;

  // ---------------------------------------------------------------- patch cables: node NIC -> switch port r
  const cables = [];
  for (let r = 0; r < NODES; r++) {
    const n = nodes[r];
    const P = (x, y, z) => new THREE.Vector3(x, y, z);
    const pp = portPx(r);
    const sx = px2m(pp.x);
    const sy = swY + (0.5 - pp.y / 94) * U * 0.98;
    const lane = 0.262 - r * 0.0032;
    const start = P(n.portPos.x, n.y + n.portPos.y, FRONT + 0.019);
    const pts = [
      start,
      P(n.portPos.x + 0.012, n.y + n.portPos.y - 0.002, FRONT + 0.03),
      P(lane - 0.01, n.y + n.portPos.y - 0.004, FRONT + 0.038 + r * 0.0012),
      P(lane, n.y + n.portPos.y + 0.03, FRONT + 0.04 + r * 0.0012),
      P(lane, swY - 0.05, FRONT + 0.04 + r * 0.0012),
      P(lane - 0.03, swY - 0.032, FRONT + 0.042),
      P(sx, sy - 0.018, FRONT + 0.03),
      P(sx, sy, FRONT + 0.014),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const mat = new THREE.MeshStandardMaterial({color: RANK_COLORS[r], roughness: 0.5, metalness: 0.05});
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.0021, 10, false), mat);
    tube.castShadow = true;
    root.add(tube);
    const sp = box(0.0115, 0.009, 0.014, mat, sx, sy, FRONT + 0.009, root);
    sp.castShadow = false;
    cables.push({curve, tube, mat});
  }

  const anchors = {
    switch: () => new THREE.Vector3(-0.08, swY + 0.02, FRONT + 0.02),
    node: (r) => new THREE.Vector3(0.12, nodes[r].y + 0.03, nodes[r].group.position.z + 0.01),
    ups: () => new THREE.Vector3(0.12, BASE + 2.6 * U, FRONT + 0.01),
  };

  // ------------------------------------------------------------------ per-frame
  const tmpC = new THREE.Color();
  const stateColor = (s) => (s === 0 ? COL.accent : s === 1 ? COL.wait : s === 2 ? COL.comm : COL.idle);
  /**
   * st: {power, active[r] (node is part of the run), state[r] (-1 idle, 0 busy, 1 wait, 2 comm), open (rank whose
   * drawer is out or -1), lidOff, dt, T, link[r] (port activity 0..1)}
   */
  function update(st) {
    for (const n of nodes) {
      const on = st.power;
      const act = on && st.active[n.r];
      const s = act ? st.state[n.r] : -2;
      n.pwr.material.color.set(on ? (act ? '#7fb8ff' : '#33415a') : COL.off).multiplyScalar(on && act ? 3.6 : 1);
      const c = !on ? COL.off : !act ? '#24442e' : stateColor(s);
      tmpC.set(c);
      if (act && s === 0) tmpC.multiplyScalar(1.15 + 0.25 * Math.sin(st.T * 18 + n.r));
      n.ledBar.material.color.copy(tmpC).multiplyScalar(act ? 4.2 : 1);
      // fans: idle spin when powered, fast when busy
      const target = !on ? 0 : act && s === 0 ? 38 : act ? 22 : 12;
      n.fanV = (n.fanV ?? 0) + (target - (n.fanV ?? 0)) * Math.min(1, st.dt * 1.5);
      n.fanA += n.fanV * st.dt;
      for (const ro of n.rotors) ro.rotation.z = n.fanA;
      // drawer
      const want = st.open === n.r ? 1 : 0;
      n.slide += (want - n.slide) * Math.min(1, st.dt * 4);
      n.group.position.z = n.baseZ + n.slide * 0.46;
      n.lid.visible = n.slide < 0.02 || !st.lidOff;
      n.inside.visible = n.slide > 0.01;
      const glow = act && s === 0 ? 0.65 + 0.2 * Math.sin(st.T * 9) : 0;
      n.glowMat.opacity = glow;
      n.glowMat.color.set(COL.accent).multiplyScalar(1.8);
    }
    for (let k = 0; k < portLeds.length; k++) {
      const pl = portLeds[k];
      const linked = st.power && k < NODES && st.active[k];
      const act = linked ? st.link[k] || 0 : 0;
      pl.mesh.material.color.set(!linked ? (st.power && k < NODES ? '#1f3a26' : COL.off) : act > 0.05 ? COL.accent : COL.idle).multiplyScalar(linked ? 4 : 1);
    }
    swStatus.material.color.set(st.power ? COL.idle : COL.off);
    for (let r = 0; r < NODES; r++) cables[r].mat.opacity = 1;
  }

  // packet route for rank r -> rank q through the switch: u in 0..1
  const route = (r, q, u, out) => {
    if (u < 0.5) return cables[r].curve.getPointAt(Math.min(1, u * 2), out);
    return cables[q].curve.getPointAt(Math.max(0, 1 - (u - 0.5) * 2), out);
  };

  return {root, nodes, cables, anchors, update, route, swY};
}
