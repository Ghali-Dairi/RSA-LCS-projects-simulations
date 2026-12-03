// The lab room around the machines: raised floor, painted walls with acoustic panels, a window band, a ceiling grid
// with LED panels, an overhead cable tray dropping into the cluster rack, two more (background) racks, an operator
// desk with two monitors that mirror the live event log, a chair, a whiteboard with the LCS recurrence, a wall
// screen with the measured results, a clock, a plant and a door. Walls and ceiling are single-sided, facing in, so
// a camera outside the room (top view) sees straight through them.
import * as THREE from 'three';
import {box, brushed, canvasTex, COL, cyl, honeycomb, led, M, RANK_COLORS, roundRect} from './mats.js';
import {tr} from './lang.js';

export const ROOM = {x0: -5.2, x1: 5.2, zBack: -2.6, zFront: 9.4, h: 3.2};

const paint = (color) => new THREE.MeshStandardMaterial({color, roughness: 0.92, metalness: 0});
const noCast = (m) => {
  m.castShadow = false;
  return m;
};

function plane(w, h, mat, pos, rotY = 0, parent) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.copy(pos);
  m.rotation.y = rotY;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function buildRoom(MEAS) {
  const root = new THREE.Group();
  const {x0, x1, zBack, zFront, h} = ROOM;
  const W = x1 - x0;
  const D = zFront - zBack;
  const cx = (x0 + x1) / 2;
  const cz = (zBack + zFront) / 2;

  // ---------------------------------------------------------------- walls
  const wallTex = canvasTex(512, 512, (g, w, hh) => {
    g.fillStyle = '#e9e7e2';
    g.fillRect(0, 0, w, hh);
    g.globalAlpha = 0.05;
    for (let k = 0; k < 9000; k++) {
      g.fillStyle = k % 2 ? '#ffffff' : '#9a958c';
      g.fillRect((k * 7919) % w, (k * 104729) % hh, 2, 2);
    }
    g.globalAlpha = 1;
  });
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  const wallMat = (rep) => {
    const t = wallTex.clone();
    t.needsUpdate = true;
    t.repeat.set(rep, 1.5);
    return new THREE.MeshStandardMaterial({map: t, roughness: 0.95});
  };
  // back wall with a window band (two solid strips + the window between)
  const winY0 = 1.05;
  const winY1 = 2.55;
  plane(W, winY0, wallMat(W / 2), new THREE.Vector3(cx, winY0 / 2, zBack), 0, root);
  plane(W, h - winY1, wallMat(W / 2), new THREE.Vector3(cx, (winY1 + h) / 2, zBack), 0, root);
  // the view outside: sky + a soft skyline
  const outside = canvasTex(2048, 300, (g, w, hh) => {
    const gr = g.createLinearGradient(0, 0, 0, hh);
    gr.addColorStop(0, '#bcd3ea');
    gr.addColorStop(0.7, '#e3edf5');
    gr.addColorStop(1, '#f2f4f2');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, hh);
    let x = 0;
    let k = 0;
    while (x < w) {
      const bw = 50 + ((k * 37) % 90);
      const bh = 60 + ((k * 53) % 150);
      g.fillStyle = k % 3 ? 'rgba(150,165,185,.55)' : 'rgba(125,142,165,.6)';
      g.fillRect(x, hh - bh, bw, bh);
      g.fillStyle = 'rgba(255,255,255,.35)';
      for (let yy = hh - bh + 10; yy < hh - 8; yy += 14) for (let xx = x + 6; xx < x + bw - 8; xx += 12) g.fillRect(xx, yy, 6, 7);
      x += bw + 6 + ((k * 11) % 30);
      k++;
    }
    g.fillStyle = 'rgba(120,150,110,.55)';
    for (let t = 0; t < w; t += 26) {
      g.beginPath();
      g.arc(t, hh - 4, 24 + ((t * 7) % 14), 0, Math.PI * 2);
      g.fill();
    }
  });
  plane(W, winY1 - winY0, new THREE.MeshBasicMaterial({map: outside, toneMapped: true}), new THREE.Vector3(cx, (winY0 + winY1) / 2, zBack - 0.02), 0, root);
  // window frame + mullions + sill
  const frame = M.tableEdge;
  noCast(box(W, 0.06, 0.08, frame, cx, winY0, zBack + 0.02, root));
  noCast(box(W, 0.06, 0.08, frame, cx, winY1, zBack + 0.02, root));
  noCast(box(W, 0.03, 0.22, M.table, cx, winY0 - 0.04, zBack + 0.1, root));
  for (let x = x0 + 1.3; x < x1; x += 1.3) noCast(box(0.05, winY1 - winY0, 0.06, frame, x, (winY0 + winY1) / 2, zBack + 0.02, root));
  // translucent blinds on part of the window
  const blind = canvasTex(64, 256, (g, w, hh) => {
    g.fillStyle = 'rgba(245,244,240,.9)';
    g.fillRect(0, 0, w, hh);
    g.fillStyle = 'rgba(200,198,190,.6)';
    for (let y = 0; y < hh; y += 8) g.fillRect(0, y, w, 2);
  });
  for (const [x, f] of [[-3.25, 0.55], [-1.95, 0.35], [2.6, 0.7], [3.9, 0.4]]) {
    const bh = (winY1 - winY0) * f;
    plane(1.25, bh, new THREE.MeshStandardMaterial({map: blind, transparent: true, roughness: 0.9}), new THREE.Vector3(x, winY1 - bh / 2 - 0.03, zBack + 0.05), 0, root);
  }
  // side walls + front wall
  plane(D, h, wallMat(D / 2), new THREE.Vector3(x0, h / 2, cz), Math.PI / 2, root);
  plane(D, h, wallMat(D / 2), new THREE.Vector3(x1, h / 2, cz), -Math.PI / 2, root);
  plane(W, h, wallMat(W / 2), new THREE.Vector3(cx, h / 2, zFront), Math.PI, root);
  // skirting boards
  for (const [x, z, w, r] of [[cx, zBack + 0.01, W, 0], [x0 + 0.01, cz, D, Math.PI / 2], [x1 - 0.01, cz, D, -Math.PI / 2]]) {
    const s = noCast(box(w, 0.1, 0.015, M.tableEdge, x, 0.05, z, root));
    s.rotation.y = r;
  }
  // acoustic panels on the side walls
  const fabric = canvasTex(256, 256, (g, w, hh) => {
    g.fillStyle = '#5f6b78';
    g.fillRect(0, 0, w, hh);
    g.globalAlpha = 0.12;
    for (let y = 0; y < hh; y += 2) {
      g.fillStyle = y % 4 ? '#000' : '#fff';
      g.fillRect(0, y, w, 1);
    }
    g.globalAlpha = 1;
  });
  const panelMat = new THREE.MeshStandardMaterial({map: fabric, roughness: 1});
  for (let k = 0; k < 4; k++) {
    const z = 0.2 + k * 1.5;
    noCast(box(0.05, 1.3, 1.2, panelMat, x0 + 0.03, 1.65, z, root, 0.02));
    noCast(box(0.05, 1.3, 1.2, panelMat, x1 - 0.03, 1.65, z + 1.6, root, 0.02));
  }

  // ---------------------------------------------------------------- ceiling: tile grid + LED panels
  const ceilTex = canvasTex(256, 256, (g, w, hh) => {
    g.fillStyle = '#f1f0ed';
    g.fillRect(0, 0, w, hh);
    g.fillStyle = '#d2d0cb';
    g.fillRect(0, 0, w, 5);
    g.fillRect(0, 0, 5, hh);
    g.globalAlpha = 0.08;
    for (let k = 0; k < 1500; k++) {
      g.fillStyle = '#7d786e';
      g.fillRect((k * 7919) % w, (k * 6007) % hh, 2, 2);
    }
  });
  ceilTex.wrapS = ceilTex.wrapT = THREE.RepeatWrapping;
  ceilTex.repeat.set(W / 0.6, D / 0.6);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({map: ceilTex, roughness: 0.95}));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(cx, h, cz);
  root.add(ceil);
  const lightMat = new THREE.MeshBasicMaterial({color: new THREE.Color('#ffffff').multiplyScalar(1.9), toneMapped: true});
  for (let x = -3.6; x <= 3.7; x += 2.4)
    for (let z = -1.2; z < zFront - 1; z += 2.4) {
      const lp = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.58), lightMat);
      lp.rotation.x = Math.PI / 2;
      lp.position.set(x, h - 0.005, z);
      root.add(lp);
      noCast(box(0.62, 0.02, 0.62, M.silver, x, h - 0.002, z, root));
    }

  // ---------------------------------------------------------------- overhead cable tray into the rack
  const tray = new THREE.Group();
  root.add(tray);
  const trayMat = new THREE.MeshStandardMaterial({color: '#e0b43a', metalness: 0.5, roughness: 0.45});
  const trayY = 2.55;
  const tx0 = -4.6;
  const tx1 = 2.2;
  for (const z of [-0.18, 0.18]) noCast(box(tx1 - tx0, 0.06, 0.012, trayMat, (tx0 + tx1) / 2, trayY, z, tray));
  for (let x = tx0; x <= tx1; x += 0.3) noCast(box(0.02, 0.012, 0.36, trayMat, x, trayY - 0.025, 0, tray));
  for (let x = tx0 + 0.4; x < tx1; x += 1.6) noCast(box(0.012, h - trayY, 0.012, M.silver, x, (h + trayY) / 2, 0, tray));
  // bundle of cables in the tray, dropping into the rack top (x = -1.8)
  const cableCols = ['#2f6fdb', '#14a39a', '#3fa34d', '#d0573f', '#e0b43a', '#5c6b7a', '#1fa2d6', '#7a5af5'];
  for (let k = 0; k < 8; k++) {
    const off = (k - 3.5) * 0.018;
    const pts = [
      new THREE.Vector3(tx0, trayY - 0.01, off),
      new THREE.Vector3(-2.3, trayY - 0.01, off),
      new THREE.Vector3(-1.92, trayY - 0.06, off),
      new THREE.Vector3(-1.82 + off * 0.5, 2.0, -0.32 + off),
      new THREE.Vector3(-1.82 + off * 0.5, 1.23, -0.32 + off),
    ];
    const c = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.006, 6, false), new THREE.MeshStandardMaterial({color: cableCols[k], roughness: 0.6}));
    tray.add(c);
  }
  // fiber run toward the GPU bench
  {
    const pts = [new THREE.Vector3(1.2, trayY - 0.01, 0.02), new THREE.Vector3(2.1, trayY - 0.01, 0.02), new THREE.Vector3(2.35, 2.2, -0.2), new THREE.Vector3(2.35, 1.0, -0.39), new THREE.Vector3(2.15, 0.8, -0.38)];
    tray.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.006, 6, false), new THREE.MeshStandardMaterial({color: '#e0b43a', roughness: 0.6})));
  }

  // ---------------------------------------------------------------- background racks (left wall), glass doors
  const rackFront = canvasTex(256, 768, (g, w, hh) => {
    g.fillStyle = '#15171b';
    g.fillRect(0, 0, w, hh);
    for (let u = 0; u < 22; u++) {
      const y = 40 + u * 31;
      brushed(g, w, 0, '#3a3f47', '#30343b');
      g.fillStyle = u % 5 === 4 ? '#24272c' : '#3a3f47';
      g.fillRect(18, y, w - 36, 27);
      if (u % 5 !== 4) {
        honeycomb(g, 26, y + 4, 120, 19, 3, '#1e2125');
        for (let k = 0; k < 4; k++) {
          g.fillStyle = (u + k) % 3 ? '#38c45e' : '#2b5a39';
          g.fillRect(170 + k * 14, y + 10, 6, 6);
        }
      }
    }
  });
  const glass = new THREE.MeshStandardMaterial({color: '#9fb3c8', transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.2});
  const bgLeds = [];
  for (const [x, z] of [[-3.0, -0.7], [-3.7, -0.7], [-4.4, -0.7]]) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    root.add(g);
    box(0.62, 2.0, 1.0, M.frame, 0, 1.0, 0, g, 0.01);
    const f = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 1.82), new THREE.MeshStandardMaterial({map: rackFront, roughness: 0.6, metalness: 0.3}));
    f.position.set(0, 1.0, 0.495);
    g.add(f);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 1.88), glass);
    door.position.set(0, 1.0, 0.512);
    g.add(door);
    noCast(box(0.02, 0.3, 0.02, M.silver, 0.24, 1.05, 0.53, g));
    for (let k = 0; k < 6; k++) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.004), led(COL.idle));
      l.position.set(0.2, 0.3 + k * 0.27, 0.5);
      g.add(l);
      bgLeds.push({l, ph: x * 3.1 + k * 1.7});
    }
  }

  // ---------------------------------------------------------------- operator desk, monitors, chair
  const desk = new THREE.Group();
  desk.position.set(0, 0, zBack + 0.42);
  root.add(desk);
  const wood = new THREE.MeshStandardMaterial({color: '#c59e6b', roughness: 0.55, metalness: 0});
  box(1.9, 0.035, 0.72, wood, 0, 0.74, 0, desk, 0.006);
  for (const x of [-0.9, 0.9]) {
    box(0.05, 0.72, 0.62, M.tableEdge, x, 0.36, 0, desk);
  }
  box(1.75, 0.3, 0.02, M.tableEdge, 0, 0.55, -0.3, desk);
  // monitors (screens face +z, toward the room)
  const screens = [];
  for (const [x, ry] of [[-0.36, 0.18], [0.36, -0.18]]) {
    const mg = new THREE.Group();
    mg.position.set(x, 0.76, -0.12);
    mg.rotation.y = ry;
    desk.add(mg);
    box(0.2, 0.012, 0.16, M.dark, 0, 0.006, 0, mg, 0.004);
    box(0.04, 0.22, 0.03, M.dark, 0, 0.12, -0.03, mg);
    box(0.62, 0.37, 0.025, M.dark, 0, 0.42, 0, mg, 0.008);
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 600;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.595, 0.345), new THREE.MeshBasicMaterial({map: tex, toneMapped: false}));
    scr.position.set(0, 0.42, 0.0135);
    mg.add(scr);
    screens.push({c, tex, g: c.getContext('2d')});
  }
  // keyboard, mouse, mug, notebook
  box(0.44, 0.018, 0.14, M.plastic, 0, 0.766, 0.16, desk, 0.004);
  const keys = canvasTex(512, 160, (g, w, hh) => {
    g.fillStyle = '#26282c';
    g.fillRect(0, 0, w, hh);
    g.fillStyle = '#3a3d43';
    for (let r = 0; r < 5; r++) for (let k = 0; k < 15; k++) g.fillRect(10 + k * 33, 10 + r * 29, 28, 24);
  });
  const kb = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.13), new THREE.MeshStandardMaterial({map: keys, roughness: 0.6}));
  kb.rotation.x = -Math.PI / 2;
  kb.position.set(0, 0.7756, 0.16);
  desk.add(kb);
  box(0.06, 0.02, 0.1, M.plastic, 0.32, 0.766, 0.17, desk, 0.01);
  const mug = cyl(0.04, 0.1, new THREE.MeshStandardMaterial({color: '#f2f2f0', roughness: 0.4}), -0.62, 0.81, 0.12, desk);
  cyl(0.034, 0.002, new THREE.MeshStandardMaterial({color: '#3b2414', roughness: 0.2}), 0, 0.045, 0, mug);
  box(0.21, 0.015, 0.29, new THREE.MeshStandardMaterial({color: '#2f6fdb', roughness: 0.7}), 0.66, 0.765, 0.08, desk, 0.003).rotation.y = -0.2;
  // office chair
  const chair = new THREE.Group();
  chair.position.set(0.12, 0, zBack + 1.2);
  chair.rotation.y = Math.PI + 0.35;
  root.add(chair);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const leg = box(0.3, 0.03, 0.04, M.dark, Math.cos(a) * 0.15, 0.07, Math.sin(a) * 0.15, chair);
    leg.rotation.y = -a;
    cyl(0.025, 0.04, M.rubber, Math.cos(a) * 0.3, 0.025, Math.sin(a) * 0.3, chair, 12);
  }
  cyl(0.025, 0.36, M.silver, 0, 0.26, 0, chair, 12);
  box(0.5, 0.08, 0.48, new THREE.MeshStandardMaterial({color: '#2b3038', roughness: 0.85}), 0, 0.48, 0, chair, 0.03);
  box(0.46, 0.55, 0.06, new THREE.MeshStandardMaterial({color: '#2b3038', roughness: 0.85}), 0, 0.86, -0.26, chair, 0.03).rotation.x = -0.1;
  box(0.04, 0.3, 0.04, M.dark, 0, 0.6, -0.25, chair);

  // ---------------------------------------------------------------- whiteboard with the recurrence
  const wb = canvasTex(1600, 900, (g, w, hh) => {
    g.fillStyle = '#fbfbf9';
    g.fillRect(0, 0, w, hh);
    g.lineCap = 'round';
    g.fillStyle = '#1c3f94';
    g.font = 'italic 700 60px Inter';
    g.fillText(tr('LCS — wavefront', "LCS — front d'onde"), 60, 100);
    g.font = 'italic 600 42px Inter';
    g.fillStyle = '#20262e';
    g.fillText(tr('L[i][j] = L[i−1][j−1] + 1        if X[i] = Y[j]', 'L[i][j] = L[i−1][j−1] + 1        si X[i] = Y[j]'), 60, 190);
    g.fillText(tr('L[i][j] = max(L[i−1][j], L[i][j−1])   otherwise', 'L[i][j] = max(L[i−1][j], L[i][j−1])   sinon'), 60, 250);
    g.fillStyle = '#b3261e';
    g.fillText(tr('cells on i + j = d are independent  →  parallel', 'cellules sur i + j = d indépendantes  →  parallèle'), 60, 330);
    g.fillStyle = '#20262e';
    g.fillText('MPI:  T ≈ (m/B + p − 1)(B·w·tc + α)', 60, 420);
    g.fillText(tr('CUDA: 1 launch / tile diagonal, smem + __syncthreads', 'CUDA : 1 lancement / diagonale de tuiles, smem + __syncthreads'), 60, 480);
    // a little DP grid with the anti-diagonal
    const ox = 1080;
    const oy = 560;
    g.strokeStyle = '#20262e';
    g.lineWidth = 3;
    for (let k = 0; k <= 6; k++) {
      g.beginPath();
      g.moveTo(ox, oy + k * 48);
      g.lineTo(ox + 6 * 64, oy + k * 48);
      g.stroke();
      g.beginPath();
      g.moveTo(ox + k * 64, oy);
      g.lineTo(ox + k * 64, oy + 6 * 48);
      g.stroke();
    }
    g.strokeStyle = '#e0218a';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(ox + 4 * 64, oy);
    g.lineTo(ox, oy + 4 * 48 * 1.33);
    g.stroke();
    g.fillStyle = '#e0218a';
    g.font = 'italic 700 38px Inter';
    g.fillText('d = i + j', ox + 260, oy - 16);
    // strips sketch
    for (let r = 0; r < 4; r++) {
      g.fillStyle = RANK_COLORS[r] + '55';
      g.fillRect(70 + r * 120, 580, 112, 250);
      g.fillStyle = RANK_COLORS[r];
      g.font = 'italic 700 34px Inter';
      g.fillText(`P${r}`, 105 + r * 120, 870);
    }
    g.strokeStyle = '#20262e';
    g.lineWidth = 4;
    for (let r = 0; r < 3; r++) {
      g.beginPath();
      g.moveTo(150 + r * 120, 640 + r * 50);
      g.lineTo(215 + r * 120, 640 + r * 50);
      g.stroke();
      g.beginPath();
      g.moveTo(205 + r * 120, 630 + r * 50);
      g.lineTo(217 + r * 120, 640 + r * 50);
      g.lineTo(205 + r * 120, 650 + r * 50);
      g.stroke();
    }
    g.fillStyle = '#20262e';
    g.font = 'italic 600 34px Inter';
    g.fillText('halo →', 560, 700);
  });
  const board = new THREE.Group();
  board.position.set(x1 - 0.04, 1.55, 1.5);
  board.rotation.y = -Math.PI / 2;
  root.add(board);
  noCast(box(2.2, 1.26, 0.03, M.silver, 0, 0, -0.015, board, 0.01));
  const wbm = new THREE.Mesh(new THREE.PlaneGeometry(2.12, 1.19), new THREE.MeshStandardMaterial({map: wb, roughness: 0.35}));
  wbm.position.z = 0.002;
  board.add(wbm);
  noCast(box(1.4, 0.03, 0.08, M.silver, 0, -0.64, 0.03, board));

  // ---------------------------------------------------------------- wall screen with the measured results
  const tv = canvasTex(1600, 900, (g, w, hh) => {
    g.fillStyle = '#10141b';
    g.fillRect(0, 0, w, hh);
    g.fillStyle = '#ffad1f';
    g.font = '800 34px Inter';
    g.fillText(tr('PARALLEL PROGRAMMING LAB', 'LABORATOIRE DE PROGRAMMATION PARALLÈLE'), 70, 90);
    g.fillStyle = '#ffffff';
    g.font = tr('800 64px Inter', '800 56px Inter');
    g.fillText(tr('Project 1 · Longest Common Subsequence', 'Projet 1 · Plus longue sous-séquence commune'), 70, 175);
    g.fillStyle = '#9aa6b4';
    g.font = '600 32px Inter';
    g.fillText(tr('measured phase 1 · 20 000 × 20 000', 'phase 1 mesurée · 20 000 × 20 000'), 70, 240);
    const rows = [];
    const seq = MEAS.scaling.find((r) => r.impl === 'seq' && r.m === 20000);
    const mpi = MEAS.scaling.find((r) => r.impl === 'mpi' && r.m === 20000 && r.p === 8);
    const k = (n) => MEAS.cuda.find((r) => r.impl === `cuda-k${n}` && r.m === 20000 && r.tb === 'gpu' && r.experiment === 'kernels');
    if (seq) rows.push([tr('Sequential · M4 Pro', 'Séquentiel · M4 Pro'), seq.t1, '#8b94a3']);
    if (mpi) rows.push([tr('MPI · 8 ranks', 'MPI · 8 rangs'), mpi.t1, '#2f6fdb']);
    for (const n of [1, 2, 3]) if (k(n)) rows.push([`CUDA k${n} · T4`, k(n).t1, n === 3 ? '#ffad1f' : '#14a39a']);
    const mx = Math.max(...rows.map((r) => r[1]), 1e-9);
    rows.forEach(([name, t, c], i) => {
      const y = 310 + i * 110;
      g.fillStyle = '#d8dee6';
      g.font = '700 36px Inter';
      g.fillText(name, 70, y + 42);
      g.fillStyle = '#1f2632';
      roundRect(g, 520, y + 8, 860, 48, 10);
      g.fill();
      g.fillStyle = c;
      roundRect(g, 520, y + 8, Math.max(12, (t / mx) * 860), 48, 10);
      g.fill();
      g.fillStyle = '#ffffff';
      g.font = '700 34px JetBrains Mono';
      g.fillText(`${(t * 1000).toFixed(1)} ms`, 1400, y + 44);
    });
  });
  const tvg = new THREE.Group();
  tvg.position.set(x0 + 0.05, 1.7, 2.6);
  tvg.rotation.y = Math.PI / 2;
  root.add(tvg);
  noCast(box(1.62, 0.93, 0.05, M.dark, 0, 0, -0.025, tvg, 0.01));
  const tvm = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.8775), new THREE.MeshBasicMaterial({map: tv, toneMapped: false}));
  tvm.position.z = 0.002;
  tvg.add(tvm);

  // clock on the back wall
  const clockC = document.createElement('canvas');
  clockC.width = clockC.height = 256;
  const clockTex = new THREE.CanvasTexture(clockC);
  clockTex.colorSpace = THREE.SRGBColorSpace;
  const clk = new THREE.Mesh(new THREE.CircleGeometry(0.17, 40), new THREE.MeshBasicMaterial({map: clockTex}));
  clk.position.set(-0.05, 2.85, zBack + 0.012);
  root.add(clk);
  const drawClock = (d) => {
    const g = clockC.getContext('2d');
    g.fillStyle = '#fbfbfa';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#20262e';
    g.lineWidth = 12;
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.stroke();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(128 + Math.sin(a) * 98, 128 - Math.cos(a) * 98);
      g.lineTo(128 + Math.sin(a) * 110, 128 - Math.cos(a) * 110);
      g.stroke();
    }
    const hand = (a, len, wdt, col) => {
      g.strokeStyle = col;
      g.lineWidth = wdt;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(128, 128);
      g.lineTo(128 + Math.sin(a) * len, 128 - Math.cos(a) * len);
      g.stroke();
    };
    const hr = d.getHours() % 12;
    const mi = d.getMinutes();
    const se = d.getSeconds();
    hand(((hr + mi / 60) / 12) * Math.PI * 2, 60, 10, '#20262e');
    hand(((mi + se / 60) / 60) * Math.PI * 2, 88, 7, '#20262e');
    hand((se / 60) * Math.PI * 2, 96, 3, '#d6182b');
    clockTex.needsUpdate = true;
  };

  // plant + door
  const pot = cyl(0.16, 0.36, new THREE.MeshStandardMaterial({color: '#d9d4cc', roughness: 0.8}), x1 - 0.45, 0.18, zBack + 0.45, root);
  const leafMat = new THREE.MeshStandardMaterial({color: '#3f7d4a', roughness: 0.7});
  for (let k = 0; k < 9; k++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), leafMat);
    leaf.scale.set(0.55, 1.6, 0.3);
    const a = (k / 9) * Math.PI * 2;
    leaf.position.set(Math.cos(a) * 0.1, 0.55 + (k % 3) * 0.12, Math.sin(a) * 0.1);
    leaf.rotation.set(Math.sin(a) * 0.5, a, Math.cos(a) * 0.5);
    leaf.castShadow = true;
    pot.add(leaf);
  }
  const door = new THREE.Group();
  door.position.set(x1 - 0.02, 0, 5.6);
  door.rotation.y = -Math.PI / 2;
  root.add(door);
  noCast(box(1.0, 2.15, 0.04, new THREE.MeshStandardMaterial({color: '#8d7a62', roughness: 0.6}), 0, 1.075, 0, door));
  noCast(box(1.1, 2.22, 0.03, M.tableEdge, 0, 1.11, -0.01, door));
  noCast(box(0.14, 0.025, 0.04, M.silver, -0.38, 1.05, 0.04, door));
  const sign = canvasTex(512, 160, (g, w, hh) => {
    g.fillStyle = '#16191d';
    g.fillRect(0, 0, w, hh);
    g.fillStyle = '#fff';
    g.font = '800 54px Inter';
    g.fillText('HPC LAB · B-204', 30, 100);
  });
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.156), new THREE.MeshBasicMaterial({map: sign}));
  sg.position.set(0, 1.62, 0.025);
  door.add(sg);

  // ---------------------------------------------------------------- per-frame
  let lastScreen = -1;
  let lastClock = -1;
  /** lines: [{t, text, kind}], header: string; time: seconds since load */
  function update({T, lines, header, footer, camY = 0}) {
    tray.visible = camY < trayY - 0.05;
    for (const b of bgLeds) b.l.material.color.set(Math.sin(T * 3 + b.ph) > 0.6 ? COL.accent : COL.idle).multiplyScalar(3);
    const s = Math.floor(T);
    if (s !== lastClock) {
      lastClock = s;
      drawClock(new Date());
    }
    if (lines && T - lastScreen > 0.25) {
      lastScreen = T;
      const [left, right] = screens;
      const g = left.g;
      g.fillStyle = '#0f1216';
      g.fillRect(0, 0, 1024, 600);
      g.fillStyle = '#2a2f37';
      g.fillRect(0, 0, 1024, 40);
      g.fillStyle = '#9aa6b4';
      g.font = '600 22px JetBrains Mono';
      g.fillText('operator@hpc-lab: ~/lcs', 18, 28);
      g.font = '500 21px JetBrains Mono';
      const col = {busy: '#ffd28a', comm: '#8cbcff', wait: '#ff9a9d', trace: '#ff8cc8', done: '#8df0a8', note: '#c9d1db'};
      g.fillStyle = '#8df0a8';
      g.fillText(`$ ${header}`.slice(0, 78), 18, 76);
      lines.slice(-18).forEach((l, i) => {
        g.fillStyle = col[l.kind] || '#c9d1db';
        g.fillText(l.text.slice(0, 80), 18, 112 + i * 27);
      });
      left.tex.needsUpdate = true;
      const g2 = right.g;
      g2.fillStyle = '#f4f5f7';
      g2.fillRect(0, 0, 1024, 600);
      g2.fillStyle = '#16191d';
      g2.font = '800 40px Inter';
      g2.fillText(tr('Run monitor', "Suivi de l'exécution"), 40, 70);
      g2.font = '600 28px Inter';
      g2.fillStyle = '#4a5260';
      (footer || []).forEach((l, i) => g2.fillText(l, 40, 140 + i * 52));
      right.tex.needsUpdate = true;
    }
  }

  return {root, update};
}
