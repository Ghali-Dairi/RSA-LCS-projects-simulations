// The score matrix L as a physical board: one column per displayed cell, its height the LCS value, its colour the
// unit that computed it. Rows i run toward the viewer, columns j to the right, so the wavefront travels from the
// back-left corner (1,1) to the front-right corner (m,n). The whole animation is in the vertex shader: every
// instance carries its start / end / traceback times, the page only moves one uniform (the clock).
import * as THREE from 'three';
import {box, COL, cyl, M, RANK_COLORS, textPlane, unitColor} from './mats.js';
import {tr} from './lang.js';

export const TABLE_Y = 0.725;
const SURF = TABLE_Y + 0.02;
const AREA = 1.3;
const HMAX = 0.2;

export function buildBoard() {
  const root = new THREE.Group();
  box(1.7, 0.05, 1.7, M.table, 0, TABLE_Y - 0.025, 0, root, 0.01);
  box(1.66, 0.016, 1.66, M.tableEdge, 0, TABLE_Y - 0.058, 0, root);
  for (const x of [-0.75, 0.75]) for (const z of [-0.75, 0.75]) cyl(0.025, TABLE_Y - 0.066, M.tableEdge, x, (TABLE_Y - 0.066) / 2, z, root);
  box(1.5, 0.02, 1.5, M.slate, 0, TABLE_Y + 0.01, 0, root, 0.006);
  const title = textPlane(tr('SCORE MATRIX  L[i][j]', 'MATRICE DES SCORES  L[i][j]'), {h: 0.03, color: '#2b3038', weight: 800});
  title.position.set(0, TABLE_Y - 0.025, 0.8515);
  root.add(title);

  const U = {
    uT: {value: 0},
    uH: {value: HMAX},
    uAcc: {value: new THREE.Color(COL.accent)},
    uTr: {value: new THREE.Color(COL.trace)},
    uGhost: {value: new THREE.Color('#3b414b')},
    uTrace: {value: 1},
    uOwn: {value: 1},
    uSel: {value: -1},
    uHov: {value: -1},
  };
  const mat = new THREE.MeshStandardMaterial({roughness: 0.42, metalness: 0.05});
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aT; attribute vec3 aCol; attribute float aOwn; attribute float aId;
uniform float uT, uH, uTrace, uOwn, uSel, uHov; uniform vec3 uAcc, uTr, uGhost;
varying vec3 vC; varying vec3 vE;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float dur = max(aT.y - aT.x, 1e-7);
float pr = clamp((uT - aT.x) / dur, 0.0, 1.0);
float started = step(aT.x, uT);
float done = step(aT.y, uT);
float tr = (uTrace > 0.5 && aT.z >= 0.0 && uT >= aT.z) ? 1.0 : 0.0;
float hv = 0.006 + aT.w * uH;
float h = mix(0.003, hv, started * (0.2 + 0.8 * pr));
h += tr * 0.012;
transformed.y *= h;
vec3 valueCol = mix(vec3(0.86, 0.9, 0.97), vec3(0.09, 0.22, 0.55), aT.w);
vec3 base = mix(valueCol, aCol, uOwn);
vec3 c = mix(uGhost, base, done);
float comp = started * (1.0 - done);
c = mix(c, uAcc, comp);
c = mix(c, uTr, tr);
if (uSel >= 0.0 && abs(aOwn - uSel) > 0.5) c = mix(c, uGhost, 0.7);
float hov = abs(aId - uHov) < 0.5 ? 1.0 : 0.0;
c = mix(c, vec3(1.0), hov * 0.6);
vC = c;
vE = uAcc * comp * 0.85 + uTr * tr * 0.5 + vec3(hov * 0.3);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vC; varying vec3 vE;`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vC, opacity );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vE;');
  };
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);

  let mesh = null;
  let deco = new THREE.Group();
  root.add(deco);
  let layout = null;
  const labels = [];

  /** New solution: rebuild the instances (positions, values). */
  let curX = '';
  let curY = '';
  function setSolution(sol, X, Y) {
    curX = X;
    curY = Y;
    if (mesh) {
      root.remove(mesh);
      mesh.geometry.dispose();
    }
    const {Gi, Gj} = sol;
    const N = Gi * Gj;
    const cs = AREA / Math.max(Gi, Gj);
    const x0 = -(Gj * cs) / 2 + cs / 2;
    const z0 = -(Gi * cs) / 2 + cs / 2;
    layout = {Gi, Gj, cs, x0, z0};
    const g = geo.clone();
    const aT = new Float32Array(N * 4);
    const aCol = new Float32Array(N * 3);
    const aOwn = new Float32Array(N);
    const aId = new Float32Array(N);
    let vmax = 1;
    for (let k = 0; k < N; k++) vmax = Math.max(vmax, sol.vals[k]);
    for (let k = 0; k < N; k++) {
      aT[k * 4 + 3] = sol.vals[k] / vmax;
      aId[k] = k;
    }
    g.setAttribute('aT', new THREE.InstancedBufferAttribute(aT, 4));
    g.setAttribute('aCol', new THREE.InstancedBufferAttribute(aCol, 3));
    g.setAttribute('aOwn', new THREE.InstancedBufferAttribute(aOwn, 1));
    g.setAttribute('aId', new THREE.InstancedBufferAttribute(aId, 1));
    mesh = new THREE.InstancedMesh(g, mat, N);
    const m4 = new THREE.Matrix4();
    const gap = Gi * Gj > 4000 ? 0.92 : 0.86;
    for (let gi = 0; gi < Gi; gi++)
      for (let gj = 0; gj < Gj; gj++) {
        m4.makeScale(cs * gap, 1, cs * gap);
        m4.setPosition(x0 + gj * cs, SURF, z0 + gi * cs);
        mesh.setMatrixAt(gi * Gj + gj, m4);
      }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    root.add(mesh);
    layout.vmax = vmax;
    // sequence letters
    for (const l of labels) root.remove(l);
    labels.length = 0;
    const exact = sol.m === Gi && sol.n === Gj;
    if (exact && Math.max(Gi, Gj) <= 64) {
      const lh = Math.min(0.075, cs * 0.6);
      for (let i = 0; i < Gi; i++) {
        const t = textPlane(X[i], {h: lh, color: '#2f6fdb', weight: 800, font: 'JetBrains Mono', pad: 0.1});
        t.rotation.x = -Math.PI / 2;
        t.position.set(x0 - cs * 0.95, SURF + 0.001, z0 + i * cs);
        root.add(t);
        labels.push(t);
      }
      for (let j = 0; j < Gj; j++) {
        const t = textPlane(Y[j], {h: lh, color: '#14a39a', weight: 800, font: 'JetBrains Mono', pad: 0.1});
        t.rotation.x = -Math.PI / 2;
        t.position.set(x0 + j * cs, SURF + 0.001, z0 - cs * 0.95);
        root.add(t);
        labels.push(t);
      }
    }
    const lettered = exact && Math.max(Gi, Gj) <= 64;
    if (lettered) {
      const c = textPlane('X ↓   Y →', {h: Math.min(0.03, cs * 0.3), color: '#9aa6b4', weight: 800});
      c.rotation.x = -Math.PI / 2;
      c.position.set(x0 - cs * 0.95, SURF + 0.001, z0 - cs * 0.95);
      root.add(c);
      labels.push(c);
    }
    const ax = textPlane(exact ? tr('X  (rows i →)', 'X  (lignes i →)') : tr(`X  · ${sol.m.toLocaleString('en-US')} rows (each cube ${Math.ceil(sol.m / Gi)} rows)`, `X  · ${sol.m.toLocaleString('en-US')} lignes (chaque cube : ${Math.ceil(sol.m / Gi)} lignes)`), {h: 0.024, color: '#d8dde4', weight: 700});
    ax.visible = !lettered;
    ax.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
    ax.position.set(-0.712, SURF + 0.001, 0);
    root.add(ax);
    labels.push(ax);
    const ay = textPlane(exact ? tr('Y  (columns j →)', 'Y  (colonnes j →)') : tr(`Y  · ${sol.n.toLocaleString('en-US')} columns`, `Y  · ${sol.n.toLocaleString('en-US')} colonnes`), {h: 0.024, color: '#d8dde4', weight: 700});
    ay.visible = !lettered;
    ay.rotation.x = -Math.PI / 2;
    ay.position.set(0, SURF + 0.001, -0.712);
    root.add(ay);
    labels.push(ay);
    // printed values for tiny matrices (like lcs_seq -p)
    valueLabels = [];
    if (N <= 400) {
      const cache = {};
      for (let k = 0; k < N; k++) {
        const v = sol.vals[k];
        const t = textPlane(String(v), {h: cs * 0.42, color: '#ffffff', weight: 800, font: 'JetBrains Mono', pad: 0.12});
        t.rotation.x = -Math.PI / 2;
        t.position.set(x0 + (k % Gj) * cs, SURF, z0 + Math.floor(k / Gj) * cs);
        t.visible = false;
        root.add(t);
        labels.push(t);
        valueLabels.push(t);
        cache[v] = 1;
      }
    }
  }
  let valueLabels = [];

  // ---------------------------------------------------------------- arrows: the method, the current cell, the traceback
  const AY = SURF + HMAX + 0.035;                     // arrows float just above the tallest cube
  const MAT = {
    match: new THREE.MeshBasicMaterial({color: COL.trace, toneMapped: false}),
    move: new THREE.MeshBasicMaterial({color: '#2b3038', toneMapped: false}),
    diag: new THREE.MeshBasicMaterial({color: '#0e9f6e', toneMapped: false}),
    win: new THREE.MeshBasicMaterial({color: '#2f6fdb', toneMapped: false}),
    lose: new THREE.MeshBasicMaterial({color: '#9aa3af', toneMapped: false}),
    deco: new THREE.MeshBasicMaterial({color: '#ffad1f', toneMapped: false}),
  };
  const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
  const headGeo = new THREE.ConeGeometry(1, 1, 16);
  const UP = new THREE.Vector3(0, 1, 0);
  function makeArrow(mat) {
    const a = new THREE.Group();
    const shaft = new THREE.Mesh(shaftGeo, mat);
    const head = new THREE.Mesh(headGeo, mat);
    a.add(shaft, head);
    a.userData = {shaft, head};
    return a;
  }
  function placeArrow(a, p0, p1, r) {
    const dir = p1.clone().sub(p0);
    const len = Math.max(1e-6, dir.length());
    const hl = Math.min(len * 0.5, r * 5);
    a.position.copy(p0);
    a.quaternion.setFromUnitVectors(UP, dir.multiplyScalar(1 / len));
    a.userData.shaft.scale.set(r, Math.max(1e-6, len - hl), r);
    a.userData.shaft.position.set(0, (len - hl) / 2, 0);
    a.userData.head.scale.set(r * 2.5, hl, r * 2.5);
    a.userData.head.position.set(0, len - hl / 2, 0);
    return a;
  }
  const cellXZ = (gi, gj) => new THREE.Vector3(layout.x0 + gj * layout.cs, AY, layout.z0 + gi * layout.cs);
  /** arrow from cell a to cell b, shortened so it sits between the two cells */
  function cellArrow(a, gia, gja, gib, gjb, r, cut = 0.3) {
    const p0 = cellXZ(gia, gja);
    const p1 = cellXZ(gib, gjb);
    const d = p1.clone().sub(p0);
    const L = d.length();
    const c = Math.min(layout.cs * cut, L * 0.3);
    return placeArrow(a, p0.clone().addScaledVector(d, c / L), p1.clone().addScaledVector(d, -c / L), r);
  }
  const pathG = new THREE.Group();      // traceback arrows + letters, shown as the walk reaches them
  const focusG = new THREE.Group();     // phase 1: the neighbours used by the cell being computed
  const methodG = new THREE.Group();    // static arrows that show how the chosen machine works
  root.add(pathG, focusG, methodG);
  let pathArrows = [];                  // {a, t}: arrow shown once the walk reached its end cell (time t / total)
  let pathLetters = [];
  const focusArrows = [makeArrow(MAT.diag), makeArrow(MAT.win), makeArrow(MAT.lose)];
  focusArrows.forEach((a) => focusG.add(a));
  const clearGroup = (g) => {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse?.((o) => {
        if (o.isMesh && o.geometry !== shaftGeo && o.geometry !== headGeo) {
          o.geometry.dispose();
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
    }
  };
  function flatText(text, size, opts) {
    const t = textPlane(text, {h: size, weight: 800, pad: 0.3, ...opts});
    t.rotation.x = -Math.PI / 2;
    return t;
  }

  function buildPath(S, sol, X, Y) {
    clearGroup(pathG);
    pathArrows = [];
    pathLetters = [];
    const {Gi, Gj, cs} = layout;
    const exact = sol.m === Gi && sol.n === Gj;
    const T = S.total || 1;
    const cells = [];
    for (let k = 0; k < S.trT.length; k++) if (S.trT[k] >= 0) cells.push(k);
    cells.sort((a, b) => S.trT[a] - S.trT[b]);
    const every = Math.max(1, Math.ceil(cells.length / 700));
    const r = Math.max(0.0016, Math.min(0.009, cs * 0.055));
    for (let s = 0; s + every < cells.length; s += every) {
      const a = cells[s];
      const b = cells[s + every];
      const gia = Math.floor(a / Gj);
      const gja = a % Gj;
      const gib = Math.floor(b / Gj);
      const gjb = b % Gj;
      const diag = gib === gia - every && gjb === gja - every;
      const match = exact ? diag && X[gia] === Y[gja] : diag;
      const arrow = cellArrow(makeArrow(match ? MAT.match : MAT.move), gia, gja, gib, gjb, match ? r * 1.25 : r);
      pathG.add(arrow);
      pathArrows.push({a: arrow, t: S.trT[b] / T});
      if (exact && match && Gi * Gj <= 1600) {
        // the letter kept at this match, on a pink badge in the corner of the cell
        const l = flatText(X[gia], cs * 0.34, {color: '#ffffff', bg: COL.trace, font: 'JetBrains Mono'});
        l.position.set(layout.x0 + gja * cs + cs * 0.27, AY + 0.002, layout.z0 + gia * cs - cs * 0.27);
        pathG.add(l);
        pathLetters.push({a: l, t: S.trT[a] / T});
      }
    }
    // the walk ends after the last cell: the step into row or column 0 (a match on row 1 or column 1)
    if (exact && cells.length) {
      const a = cells[cells.length - 1];
      const gia = Math.floor(a / Gj);
      const gja = a % Gj;
      if (X[gia] === Y[gja]) {
        const arrow = cellArrow(makeArrow(MAT.match), gia, gja, gia - 1, gja - 1, r * 1.25);
        pathG.add(arrow);
        pathArrows.push({a: arrow, t: S.trT[a] / T});
        if (Gi * Gj <= 1600) {
          const l = flatText(X[gia], cs * 0.34, {color: '#ffffff', bg: COL.trace, font: 'JetBrains Mono'});
          l.position.set(layout.x0 + gja * cs + cs * 0.27, AY + 0.002, layout.z0 + gia * cs - cs * 0.27);
          pathG.add(l);
          pathLetters.push({a: l, t: S.trT[a] / T});
        }
      }
    }
  }

  /** Static arrows: how the chosen machine goes through the matrix (below and to the right of it). */
  function buildMethod(S, sol) {
    clearGroup(methodG);
    const {Gi, Gj, cs, x0, z0} = layout;
    const left = x0 - cs / 2;
    const back = z0 - cs / 2;
    const W = Gj * cs;
    const D = Gi * cs;
    const zb = back + D + 0.075;           // under the rank tags / notes
    const xr = left + W + 0.045;           // right of the matrix
    const tag = (text, x, z, bg, size = 0.03, rot = 0) => {
      const t = flatText(text, size, {color: '#ffffff', bg});
      t.position.set(x, AY + 0.003, z);
      t.rotation.z = rot;
      methodG.add(t);
    };
    const arrow = (xa, za, xb, zb2, mat = MAT.deco, rr = 0.0042) =>
      methodG.add(placeArrow(makeArrow(mat), new THREE.Vector3(xa, AY, za), new THREE.Vector3(xb, AY, zb2), rr));
    const down = (text) => {
      arrow(xr, back + D * 0.04, xr, back + D * 0.96);
      tag(text, xr + 0.042, back + D / 2, '#9a5b00', 0.03, -Math.PI / 2);
    };
    const mode = S.cfg.mode;
    if (mode === 'seq') {
      arrow(left + W * 0.04, zb, left + W * 0.96, zb);
      tag(tr('1 · along a row: j = 1 → n', "1 · le long d'une ligne : j = 1 → n"), left + W / 2, zb + 0.045, '#9a5b00');
      down(tr('2 · then the next row: i + 1', '2 · puis la ligne suivante : i + 1'));
    } else if (mode === 'mpi' && S.p > 1) {
      const n = sol.n;
      const q = Math.floor(n / S.p);
      const rem = n % S.p;
      for (let r = 1; r < S.p; r++) {
        const x = left + ((r * q + Math.min(r, rem)) / n) * W;
        const w = Math.min(0.06, (W / S.p) * 0.42);
        arrow(x - w, zb, x + w, zb, MAT.win, 0.0042);
      }
      tag(tr('halo → each rank sends its last column to the next rank', 'halo → chaque rang envoie sa dernière colonne au rang suivant'), left + W / 2, zb + 0.045, '#2f6fdb');
      down(tr('blocks of B rows, one after another', "blocs de B lignes, l'un après l'autre"));
    } else if (mode === 'cuda') {
      arrow(left + W * 0.05, back + D * 0.05, left + W * 0.95, back + D * 0.95, MAT.deco, 0.006);
      tag(S.cfg.kernel === 3 ? tr('↘ one diagonal of T×T tiles at a time', '↘ une diagonale de tuiles T×T à la fois') : tr('↘ one anti-diagonal at a time, all its cells together', '↘ une anti-diagonale à la fois, toutes ses cellules ensemble'), left + W / 2, zb + 0.012, '#9a5b00');
    }
  }


  /** New schedule: per-instance times and owners; decorations for the decomposition. */
  function setSchedule(S, sol) {
    const g = mesh.geometry;
    const aT = g.attributes.aT.array;
    const aCol = g.attributes.aCol.array;
    const aOwn = g.attributes.aOwn.array;
    const T = S.total || 1;
    const c = new THREE.Color();
    const mode = S.cfg.mode;
    for (let k = 0; k < S.owner.length; k++) {
      aT[k * 4] = S.cellT0[k] / T;
      aT[k * 4 + 1] = S.cellT1[k] / T;
      aT[k * 4 + 2] = S.trT[k] >= 0 ? S.trT[k] / T : -1;
      c.set(unitColor(mode, S.owner[k]));
      aCol[k * 3] = c.r;
      aCol[k * 3 + 1] = c.g;
      aCol[k * 3 + 2] = c.b;
      aOwn[k] = S.owner[k];
    }
    g.attributes.aT.needsUpdate = true;
    g.attributes.aCol.needsUpdate = true;
    g.attributes.aOwn.needsUpdate = true;
    sched = S;
    // decorations: MPI strips with rank tags, CUDA tile grid
    root.remove(deco);
    deco = new THREE.Group();
    root.add(deco);
    const {Gi, Gj, cs, x0, z0} = layout;
    const left = x0 - cs / 2;
    const back = z0 - cs / 2;
    const W = Gj * cs;
    const D = Gi * cs;
    const lineMat = new THREE.MeshBasicMaterial({color: '#e9edf2', transparent: true, opacity: 0.85});
    if (mode === 'mpi' && S.p > 1) {
      const n = sol.n;
      const q = Math.floor(n / S.p);
      const rem = n % S.p;
      for (let r = 0; r < S.p; r++) {
        const c0 = r * q + Math.min(r, rem);
        const w = q + (r < rem ? 1 : 0);
        const xa = left + (c0 / n) * W;
        const xb = left + ((c0 + w) / n) * W;
        if (r > 0) {
          const l = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.0015, D + 0.03), lineMat);
          l.position.set(xa, SURF + 0.0008, back + D / 2);
          deco.add(l);
        }
        const tag = textPlane(tr(`RANK ${r}`, `RANG ${r}`), {h: Math.min(0.028, (xb - xa) * 0.3), color: '#ffffff', weight: 800, bg: RANK_COLORS[r], pad: 0.3});
        tag.rotation.x = -Math.PI / 2;
        tag.position.set((xa + xb) / 2, SURF + 0.001, back + D + 0.035);
        deco.add(tag);
      }
      // block rows: a tick every B rows on the left edge
      const B = S.b;
      const step = Math.max(1, Math.ceil(sol.m / B / 64));
      for (let b = 1; b * B < sol.m; b += step) {
        const z = back + ((b * B) / sol.m) * D;
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.0015, 0.0022), lineMat);
        l.position.set(left - 0.012, SURF + 0.0008, z);
        deco.add(l);
      }
    } else if (mode === 'cuda' && S.cfg.kernel === 3) {
      const T = S.cfg.T;
      const per = (T * Gj) / sol.n; // display cells per tile
      const every = per >= 2 ? 1 : Math.ceil(2 / per);
      for (let k = every; k * T < sol.n; k += every) {
        const x = left + ((k * T) / sol.n) * W;
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.0015, 0.0012, D), lineMat);
        l.position.set(x, SURF + 0.0007, back + D / 2);
        deco.add(l);
      }
      for (let k = every; k * T < sol.m; k += every) {
        const z = back + ((k * T) / sol.m) * D;
        const l = new THREE.Mesh(new THREE.BoxGeometry(W, 0.0012, 0.0015), lineMat);
        l.position.set(left + W / 2, SURF + 0.0007, z);
        deco.add(l);
      }
      const note = textPlane(every > 1 ? tr(`tile grid: every ${every} tiles of ${T}×${T}`, `grille : un trait toutes les ${every} tuiles de ${T}×${T}`) : tr(`tiles of ${T}×${T} cells`, `tuiles de ${T}×${T} cellules`), {h: 0.022, color: '#ffffff', weight: 700, bg: '#2b3038', pad: 0.3});
      note.rotation.x = -Math.PI / 2;
      note.position.set(0, SURF + 0.001, back + D + 0.035);
      deco.add(note);
    } else if (mode === 'cuda') {
      const note = textPlane(tr(`kernel ${S.cfg.kernel}: one launch per anti-diagonal · ${sol.m + sol.n - 1} launches`, `noyau ${S.cfg.kernel} : un lancement par anti-diagonale · ${sol.m + sol.n - 1} lancements`), {h: 0.022, color: '#ffffff', weight: 700, bg: '#2b3038', pad: 0.3});
      note.rotation.x = -Math.PI / 2;
      note.position.set(0, SURF + 0.001, back + D + 0.035);
      deco.add(note);
    } else {
      const note = textPlane(tr('sequential: row by row, one core', 'séquentiel : ligne par ligne, un seul cœur'), {h: 0.022, color: '#ffffff', weight: 700, bg: '#2b3038', pad: 0.3});
      note.rotation.x = -Math.PI / 2;
      note.position.set(0, SURF + 0.001, back + D + 0.035);
      deco.add(note);
    }
    buildPath(S, sol, curX, curY);
    buildMethod(S, sol);
  }
  let sched = null;

  function update(st) {
    U.uT.value = st.tn;
    for (const p of pathArrows) p.a.visible = st.trace && st.tn >= p.t;
    for (const p of pathLetters) p.a.visible = st.trace && st.tn >= p.t;
    methodG.visible = !!st.arrows && st.tn < 1;
    // phase 1, one core: the cell being computed and the neighbours its value comes from
    const f = st.arrows ? st.focus : null;
    focusArrows.forEach((a) => (a.visible = false));
    if (f && layout) {
      const gi = Math.floor(f.k / layout.Gj);
      const gj = f.k % layout.Gj;
      const r = Math.max(0.002, Math.min(0.008, layout.cs * 0.06));
      if (f.match) {
        cellArrow(focusArrows[0], gi - 1, gj - 1, gi, gj, r * 1.2, 0.22);
        focusArrows[0].visible = true;
      } else {
        const up = f.upWins;
        cellArrow(focusArrows[1], up ? gi - 1 : gi, up ? gj : gj - 1, gi, gj, r * 1.2, 0.22);
        cellArrow(focusArrows[2], up ? gi : gi - 1, up ? gj - 1 : gj, gi, gj, r * 0.8, 0.22);
        focusArrows[1].visible = focusArrows[2].visible = true;
      }
    }
    U.uTrace.value = st.trace ? 1 : 0;
    U.uOwn.value = st.ownColors ? 1 : 0;
    U.uSel.value = st.sel ?? -1;
    U.uHov.value = st.hover ?? -1;
    if (valueLabels.length && sched) {
      const T = sched.total || 1;
      for (let k = 0; k < valueLabels.length; k++) {
        const t1 = sched.cellT1[k] / T;
        const l = valueLabels[k];
        l.visible = st.tn >= t1;
        const v = mesh.geometry.attributes.aT.array[k * 4 + 3];
        const tr = st.trace && sched.trT[k] >= 0 && st.tn >= sched.trT[k] / T ? 0.012 : 0;
        l.position.y = SURF + 0.006 + v * HMAX + tr + 0.0015;
      }
    }
  }

  /** World ray -> display cell index or -1 (intersection with the board surface). */
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SURF);
  const hit = new THREE.Vector3();
  function pick(ray, rootPos) {
    if (!layout) return -1;
    const p = plane.clone();
    p.constant = -(SURF + rootPos.y);
    if (!ray.intersectPlane(p, hit)) return -1;
    const x = hit.x - rootPos.x;
    const z = hit.z - rootPos.z;
    const gj = Math.round((x - layout.x0) / layout.cs);
    const gi = Math.round((z - layout.z0) / layout.cs);
    if (gi < 0 || gj < 0 || gi >= layout.Gi || gj >= layout.Gj) return -1;
    return gi * layout.Gj + gj;
  }
  const cellPos = (k) => {
    const gi = Math.floor(k / layout.Gj);
    const gj = k % layout.Gj;
    return new THREE.Vector3(layout.x0 + gj * layout.cs, SURF + 0.05, layout.z0 + gi * layout.cs);
  };

  return {root, setSolution, setSchedule, update, pick, cellPos, get layout() {
    return layout;
  }, U};
}
