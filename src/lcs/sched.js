// Execution schedules: when every cell is computed, by which unit (MPI rank, GPU SM, CPU core), every message
// and copy, every wait. One schedule per configuration, computed once; the 3D scene, the LEDs, the packets, the
// Gantt chart and the clock all read it, so nothing on screen can disagree with anything else.
//
// The timing model follows the code in src/: block-pipelined column strips for MPI (lcs_mpi.c), the three
// kernels for CUDA (lcs_cuda.cu). Its constants come from the measurements in results/*.csv; when the exact
// configuration was measured, phase times are rescaled to the measured t1 / t2 / tx ("calibrated").
import MEAS from './measured.json';
import {tr} from './lang.js';

export const SM_COUNT = 40; // Tesla T4: 40 SMs enabled on a TU104 (48 on the die)

// ------------------------------------------------------------------ constants (seconds)
export const K = {
  tc: 0.764e-9, // sequential cell time on the M4 Pro (seq 20000^2: 0.306 s)
  mpiPoll: 1.06, // MPI version: MPI_Test polling inside the loop
  alpha: 1.5e-6, // shared-memory MPI message latency
  beta: 1 / 8e9, // copy cost per byte
  eager: 4096, // Open MPI shared-memory eager limit (bytes): larger halos use rendezvous
  tt: 0.07e-6, // one traceback step on a CPU
  k1: {lam: 2.4e-6, c: 2.5e-10}, // launch overhead, cost per cell (uncoalesced)
  k2: {lam: 2.5e-6, c: 0.3e-10}, // coalesced diagonal-major
  k3: {lam: 6.5e-6, c: 2.6e-9, cin: 20e-9}, // tiled: per cell per SM, per inner diagonal (+__syncthreads)
  tg: 0.22e-6, // one traceback step in the single-thread GPU kernel
  h2d: 12e9, // pinned-ish H2D bandwidth for the small inputs
  d2h: 4.5e9, // pageable D2H for the whole matrix (host traceback)
  pcieLat: 25e-6,
};

// contention: k processes on k cores of the shared-memory machine are slower than one (results/contention.csv)
const contention = (p) => {
  const rows = MEAS.contention;
  if (!rows.length || p <= 1) return 1;
  const base = rows[0].mean_t1 * rows[0].k;
  let best = rows[0];
  for (const r of rows) if (Math.abs(r.k - p) < Math.abs(best.k - p)) best = r;
  return Math.max(1, (best.mean_t1 * best.k) / base);
};

export const autoB = (m, p) => Math.max(1, Math.min(m, Math.floor(m / (16 * p)) || 1));

// ------------------------------------------------------------------ measured lookups
function findMeasured(cfg, m, n) {
  if (cfg.mode === 'seq') return MEAS.scaling.find((r) => r.impl === 'seq' && r.m === m && r.n === n);
  if (cfg.mode === 'mpi') {
    const B = cfg.B || autoB(m, cfg.p);
    if (cfg.p === 8 && m === 20000 && n === 20000) {
      const r = MEAS.blocksize.find((x) => x.b === B && x.progress === (cfg.progress ? 'yes' : 'no'));
      if (r) return r;
    }
    if (!cfg.progress) return null;
    return MEAS.scaling.find((r) => r.impl === 'mpi' && r.m === m && r.n === n && r.p === cfg.p && r.b === B);
  }
  const impl = `cuda-k${cfg.kernel}`;
  const b = cfg.kernel === 3 ? cfg.T : 256;
  const rows = MEAS.cuda.filter((r) => r.impl === impl && r.m === m && r.n === n && r.b === b && r.tb === cfg.tb);
  return rows[0] || null;
}

// ------------------------------------------------------------------ helpers
class IV {
  // per-unit intervals [t0, t1, state]; state 0 busy, 1 wait, 2 communication
  constructor() {
    this.a = [];
  }
  add(t0, t1, s) {
    if (t1 - t0 <= 0) return;
    const a = this.a;
    const k = a.length;
    if (k && a[k - 1] === s && Math.abs(a[k - 2] - t0) < 1e-12) a[k - 2] = t1; // merge
    else a.push(t0, t1, s);
  }
}

class Msgs {
  constructor() {
    this.t0 = [];
    this.t1 = [];
    this.from = [];
    this.to = [];
    this.kind = [];
  }
  add(t0, t1, from, to, kind) {
    this.t0.push(t0);
    this.t1.push(t1);
    this.from.push(from);
    this.to.push(to);
    this.kind.push(kind);
  }
}
export const MSG = {HALO: 0, TOKEN: 1, GATHER: 2, BCAST: 3, H2D: 4, D2H: 5};

const fmtUs = (s) => (s < 1e-3 ? `${(s * 1e6).toFixed(1)} µs` : s < 1 ? `${(s * 1e3).toFixed(2)} ms` : `${s.toFixed(3)} s`);
export {fmtUs};

// ------------------------------------------------------------------ main entry
/**
 * sol: solution from lcs.js; cfg: {mode, p, B, progress, kernel, T, tb}
 * Returns the schedule: all times in seconds (Float64Array), relative to the start of the run.
 */
export function buildSchedule(sol, cfg) {
  const {m, n, Gi, Gj, ra, ca} = sol;
  const NC = Gi * Gj;
  const cellT0 = new Float64Array(NC);
  const cellT1 = new Float64Array(NC);
  const owner = new Uint8Array(NC);
  const trT = new Float64Array(NC).fill(-1);
  const msgs = new Msgs();
  const events = [];
  const ev = (t, text, kind = '') => events.push({t, text, kind});
  let units;
  let phases;
  let t1 = 0;
  let t2 = 0;
  let tx = 0;
  let impl;
  let pOut;
  let bOut;
  const L = sol.pi.length;

  if (cfg.mode === 'seq' || cfg.mode === 'mpi') {
    const seq = cfg.mode === 'seq';
    const p = seq ? 1 : cfg.p;
    const B = seq ? m : cfg.B || autoB(m, p);
    impl = seq ? 'seq' : 'mpi';
    pOut = p;
    bOut = seq ? 0 : B;
    const tc = K.tc * (seq ? 1 : K.mpiPoll * contention(p));
    // column strips (first n%p ranks get one more column) -- as in lcs_mpi.c
    const q = Math.floor(n / p);
    const rem = n % p;
    const w = [];
    const c0 = [];
    for (let r = 0; r < p; r++) {
      w.push(q + (r < rem ? 1 : 0));
      c0.push(1 + r * q + Math.min(r, rem));
    }
    const rankOf = (j) => {
      // global column j (1..n) -> rank
      let lo = 0;
      let hi = p - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (c0[mid] <= j) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    units = Array.from({length: p}, (_, r) => ({
      id: r,
      name: seq ? tr('Node 0 · core 0', 'Nœud 0 · cœur 0') : tr(`Rank ${r}`, `Rang ${r}`),
      sub: seq ? tr(`columns 1–${n}`, `colonnes 1–${n}`) : tr(`cols ${c0[r]}–${c0[r] + w[r] - 1}`, `col. ${c0[r]}–${c0[r] + w[r] - 1}`),
      iv: new IV(),
    }));

    // distribution: Bcast X (binomial tree) + Scatterv Y
    const lg = Math.ceil(Math.log2(Math.max(2, p)));
    const tDist = seq ? 0 : 2 * lg * K.alpha + (m + n) * K.beta * 2;
    if (!seq) {
      for (let r = 1; r < p; r++) {
        const hop = Math.ceil(Math.log2(r + 1));
        msgs.add(((hop - 1) / lg) * tDist * 0.5, (hop / lg) * tDist * 0.5, 0, r, MSG.BCAST);
        msgs.add(tDist * 0.5, tDist, 0, r, MSG.BCAST);
        units[r].iv.add(0, tDist, 2);
      }
      units[0].iv.add(0, tDist, 2);
      ev(0, tr(`MPI_Bcast X (${m} B) from rank 0 · MPI_Scatterv Y → ${p} strips of ~${q} columns`, `MPI_Bcast X (${m} o) depuis le rang 0 · MPI_Scatterv Y → ${p} bandes de ~${q} colonnes`), 'comm');
    }
    const T1s = tDist;
    const R = Math.ceil(m / B);
    const st = new Float64Array(p * R);
    const en = new Float64Array(p * R);
    // rank by rank: rank r only depends on rank r-1
    const arrive = new Float64Array(R);
    for (let r = 0; r < p; r++) {
      let prev = T1s;
      const nextArrive = new Float64Array(R);
      for (let b = 0; b < R; b++) {
        const cnt = Math.min(B, m - b * B);
        const dur = cnt * w[r] * tc;
        const ready = r > 0 ? arrive[b] : T1s;
        const s = Math.max(prev, ready);
        if (r > 0 && s > prev + 1e-12) units[r].iv.add(prev, s, 1);
        st[r * R + b] = s;
        en[r * R + b] = s + dur;
        units[r].iv.add(s, s + dur, 0);
        prev = s + dur;
      }
      if (r < p - 1) {
        // when do this rank's halos reach rank r+1?
        for (let b = 0; b < R; b++) {
          const cnt = Math.min(B, m - b * B);
          const bytes = cnt * 4;
          const e = en[r * R + b];
          let a;
          if (cfg.progress) a = e + K.alpha + bytes * K.beta;
          else if (bytes <= K.eager) a = e + K.alpha + 2 * bytes * K.beta; // eager, unexpected-message copy
          else {
            // rendezvous with no progress: the data only moves when the sender is back inside MPI
            // (end of its next block, or the final MPI_Waitall)
            a = b + 1 < R ? en[r * R + b + 1] : e;
            a += 2 * K.alpha + bytes * K.beta;
          }
          nextArrive[b] = a;
          msgs.add(e, a, r, r + 1, MSG.HALO);
        }
        arrive.set(nextArrive);
      }
    }
    // cell times
    const rowT = (r, i, frac) => {
      // time at which rank r has done row i up to fraction frac of its strip
      const b = Math.min(R - 1, Math.floor((i - 1) / B));
      const i0 = b * B + 1;
      const cnt = Math.min(B, m - b * B);
      const s = st[r * R + b];
      const d = en[r * R + b] - s;
      return s + ((i - i0 + frac) / cnt) * d;
    };
    for (let gi = 0; gi < Gi; gi++) {
      const ia = ra[gi] + 1;
      const ib = ra[gi + 1];
      for (let gj = 0; gj < Gj; gj++) {
        const ja = ca[gj] + 1;
        const jb = ca[gj + 1];
        const r0 = rankOf(ja);
        const r1 = rankOf(jb);
        const k = gi * Gj + gj;
        cellT0[k] = rowT(r0, ia, (ja - c0[r0]) / w[r0]);
        cellT1[k] = rowT(r1, ib, (jb - c0[r1] + 1) / w[r1]);
        owner[k] = rankOf((ja + jb) >> 1);
      }
    }
    let T1e = 0;
    for (let r = 0; r < p; r++) T1e = Math.max(T1e, en[r * R + R - 1]);
    // events: the first blocks, then a sample
    const stride = Math.max(1, Math.ceil(R / 24));
    for (let r = 0; r < p; r++)
      for (let b = 0; b < R; b += b < 3 ? 1 : stride) {
        const i0 = b * B + 1;
        const i1 = Math.min(m, i0 + B - 1);
        ev(st[r * R + b], tr(`${seq ? 'core 0' : 'rank ' + r} computes block ${b} · rows ${i0}–${i1} × ${w[r]} cols`, `${seq ? 'cœur 0' : 'rang ' + r} calcule le bloc ${b} · lignes ${i0}–${i1} × ${w[r]} col.`), 'busy');
        if (r < p - 1 && !seq) ev(en[r * R + b], tr(`rank ${r} → rank ${r + 1} · MPI_Isend halo ${i1 - i0 + 1} ints (${(i1 - i0 + 1) * 4} B)`, `rang ${r} → rang ${r + 1} · MPI_Isend halo de ${i1 - i0 + 1} entiers (${(i1 - i0 + 1) * 4} o)`), 'comm');
      }
    if (!seq)
      for (let r = 1; r < p; r++) {
        const wt = units[r].iv.a.reduce((s, v, i, a) => (i % 3 === 2 && v === 1 ? s + a[i - 1] - a[i - 2] : s), 0);
        if (wt > 0) ev(st[r * R], tr(`rank ${r} starts after waiting ${fmtUs(st[r * R] - T1s)} for its first halo (pipeline fill)`, `le rang ${r} démarre après avoir attendu ${fmtUs(st[r * R] - T1s)} son premier halo (remplissage du pipeline)`), 'wait');
      }

    // phase 2: the path, rank by rank, right to left
    let t = T1e;
    let rc = rankOf(Math.max(1, sol.pj[0]));
    const firstAt = new Float64Array(p).fill(-1);
    const lastAt = new Float64Array(p).fill(-1);
    firstAt[rc] = t;
    ev(t, tr(`phase 2 · traceback starts at (${m}, ${n}) on ${seq ? 'core 0' : 'rank ' + rc}`, `phase 2 · la remontée part de (${m}, ${n}) sur ${seq ? 'le cœur 0' : 'le rang ' + rc}`), 'trace');
    const tStep = new Float64Array(L);
    for (let s = 0; s < L; s++) {
      const i = sol.pi[s];
      const j = sol.pj[s];
      if (j >= 1 && i >= 1) {
        const r = rankOf(j);
        if (r !== rc) {
          lastAt[rc] = t;
          msgs.add(t, t + K.alpha, rc, r, MSG.TOKEN);
          ev(t, tr(`rank ${rc} → rank ${r} · MPI_Send path position (${i}, ${j})`, `rang ${rc} → rang ${r} · MPI_Send de la position du chemin (${i}, ${j})`), 'comm');
          t += K.alpha;
          rc = r;
          firstAt[r] = t;
        }
      }
      tStep[s] = t;
      t += K.tt;
    }
    lastAt[rc] = t;
    let T2e = t;
    for (let r = 0; r < p; r++) {
      if (firstAt[r] < 0) {
        units[r].iv.add(T1e, T2e, 1);
        continue;
      }
      units[r].iv.add(T1e, firstAt[r], 1);
      units[r].iv.add(firstAt[r], lastAt[r], 0);
    }
    if (!seq) {
      const tg = T2e;
      const dg = lg * K.alpha + sol.length * K.beta;
      for (let r = 1; r < p; r++) msgs.add(tg, tg + dg, r, 0, MSG.GATHER);
      for (let r = 0; r < p; r++) units[r].iv.add(tg, tg + dg, 2);
      ev(tg, tr(`MPI_Gatherv · ${p} LCS pieces → rank 0 (${sol.length} chars)`, `MPI_Gatherv · ${p} morceaux de LCS → rang 0 (${sol.length} caractères)`), 'comm');
      T2e += dg;
    }
    traceCells(sol, tStep, trT);
    t1 = T1e - T1s;
    t2 = T2e - T1e;
    tx = T1s;
    phases = seq
      ? [
          {key: 'p1', name: tr('Phase 1 · score matrix', 'Phase 1 · matrice des scores'), t0: 0, t1: T1e},
          {key: 'p2', name: tr('Phase 2 · traceback', 'Phase 2 · remontée'), t0: T1e, t1: T2e},
        ]
      : [
          {key: 'dist', name: tr('Distribution · Bcast X / Scatterv Y', 'Distribution · Bcast de X / Scatterv de Y'), t0: 0, t1: T1s},
          {key: 'p1', name: tr('Phase 1 · pipelined wavefront', "Phase 1 · front d'onde en pipeline"), t0: T1s, t1: T1e},
          {key: 'p2', name: tr('Phase 2 · distributed traceback + Gatherv', 'Phase 2 · remontée distribuée + Gatherv'), t0: T1e, t1: T2e},
        ];
  } else {
    // ---------------------------------------------------------------- CUDA
    const kern = cfg.kernel;
    const bd = kern === 3 ? cfg.T : 256;
    impl = `cuda-k${kern}`;
    pOut = bd;
    bOut = bd;
    units = Array.from({length: SM_COUNT}, (_, s) => ({id: s, name: `SM ${s}`, sub: '', iv: new IV()}));
    const HOST = SM_COUNT;
    units.push({id: HOST, name: tr('Host CPU', 'CPU hôte'), sub: 'Xeon (Colab)', iv: new IV()});
    // H2D: X, Y (+ the diagonal offset table for k2)
    const h2dBytes = m + n + (kern === 2 ? (m + n + 1) * 8 : 0);
    const T1s = K.pcieLat + h2dBytes / K.h2d;
    msgs.add(0, T1s, HOST, -1, MSG.H2D);
    units[HOST].iv.add(0, T1s, 2);
    ev(0, tr(`cudaMemcpy H2D · X, Y (${h2dBytes} B) · cudaMalloc L (${(((m + 1) * (n + 1) * 4) / 1e6).toFixed(1)} MB)`, `cudaMemcpy H2D · X, Y (${h2dBytes} o) · cudaMalloc L (${(((m + 1) * (n + 1) * 4) / 1e6).toFixed(1)} Mo)`), 'comm');
    let T1e;
    if (kern === 1 || kern === 2) {
      const P = kern === 1 ? K.k1 : K.k2;
      const D = m + n; // diagonals d = 2..m+n
      const ds = new Float64Array(D + 2);
      const dd = new Float64Array(D + 2);
      let t = T1s;
      const nbOf = (d) => {
        const lo = Math.max(1, d - n);
        const hi = Math.min(m, d - 1);
        return hi - lo + 1;
      };
      const smLo = new Float64Array(SM_COUNT).fill(-1);
      const smHi = new Float64Array(SM_COUNT).fill(-1);
      const stride = Math.max(1, Math.ceil((D - 1) / 30));
      for (let d = 2; d <= D; d++) {
        const cnt = nbOf(d);
        ds[d] = t;
        dd[d] = P.lam + cnt * P.c;
        const blocks = Math.ceil(cnt / bd);
        for (let s = 0; s < Math.min(SM_COUNT, blocks); s++) {
          if (smLo[s] < 0) smLo[s] = t;
          smHi[s] = t + dd[d];
        }
        if ((d - 2) % stride === 0 || d < 5)
          ev(t, tr(`launch k${kern}<<<${blocks}, ${bd}>>> · anti-diagonal d=${d} · ${cnt} cells`, `lancement k${kern}<<<${blocks}, ${bd}>>> · anti-diagonale d=${d} · ${cnt} cellules`), 'busy');
        t += dd[d];
      }
      T1e = t;
      for (let s = 0; s < SM_COUNT; s++) if (smLo[s] >= 0) units[s].iv.add(smLo[s], smHi[s], 0);
      units[HOST].iv.add(T1s, T1e, 1);
      for (let gi = 0; gi < Gi; gi++) {
        const ia = ra[gi] + 1;
        const ib = ra[gi + 1];
        for (let gj = 0; gj < Gj; gj++) {
          const ja = ca[gj] + 1;
          const jb = ca[gj + 1];
          const k = gi * Gj + gj;
          cellT0[k] = ds[ia + ja];
          cellT1[k] = ds[ib + jb] + dd[ib + jb];
          const i = (ia + ib) >> 1;
          const j = (ja + jb) >> 1;
          const lo = Math.max(1, i + j - n);
          owner[k] = Math.floor((i - lo) / bd) % SM_COUNT;
        }
      }
      ev(T1s, kern === 1 ? tr('k1: row-major L — threads of a warp touch addresses n+1 ints apart (uncoalesced)', "k1 : L rangée par lignes — les threads d'un warp accèdent à des adresses distantes de n+1 entiers (non coalescé)") : tr('k2: diagonal-major L — a warp reads 32 consecutive ints (coalesced)', 'k2 : L rangée par diagonales — un warp lit 32 entiers consécutifs (coalescé)'), 'note');
    } else {
      const P = K.k3;
      const T = bd;
      const NTi = Math.ceil(m / T);
      const NTj = Math.ceil(n / T);
      const res = 16;
      const cap = SM_COUNT * res;
      const ND = NTi + NTj - 1;
      const ls = new Float64Array(ND);
      const tileTime = new Float64Array(ND);
      let t = T1s;
      const stride = Math.max(1, Math.ceil(ND / 30));
      for (let D = 0; D < ND; D++) {
        const lo = Math.max(0, D - NTj + 1);
        const hi = Math.min(NTi - 1, D);
        const cnt = hi - lo + 1;
        const perSM = Math.ceil(Math.min(cnt, cap) / SM_COUNT);
        const tt = Math.max((2 * T - 1) * P.cin, perSM * T * T * P.c);
        const waves = Math.ceil(cnt / cap);
        ls[D] = t;
        tileTime[D] = tt;
        const dur = P.lam + waves * tt;
        for (let s = 0; s < Math.min(SM_COUNT, cnt); s++) units[s].iv.add(t + P.lam, t + dur, 0);
        if (D % stride === 0 || D < 3) ev(t, tr(`launch k3<<<${cnt}, ${T}>>> · tile diagonal ${D} · ${cnt} tiles of ${T}×${T} in shared memory`, `lancement k3<<<${cnt}, ${T}>>> · diagonale de tuiles ${D} · ${cnt} tuiles de ${T}×${T} en mémoire partagée`), 'busy');
        t += dur;
      }
      T1e = t;
      units[HOST].iv.add(T1s, T1e, 1);
      const cellAt = (i, j, end) => {
        const ti = Math.floor((i - 1) / T);
        const tj = Math.floor((j - 1) / T);
        const D = ti + tj;
        const lo = Math.max(0, D - NTj + 1);
        const idx = ti - lo;
        const wave = Math.floor(idx / cap);
        const q = (i - 1 - ti * T) + (j - 1 - tj * T) + (end ? 1 : 0);
        const ts = ls[D] + P.lam + wave * tileTime[D];
        return {t: ts + (q / (2 * T - 1)) * tileTime[D], sm: idx % SM_COUNT};
      };
      for (let gi = 0; gi < Gi; gi++) {
        const ia = ra[gi] + 1;
        const ib = ra[gi + 1];
        for (let gj = 0; gj < Gj; gj++) {
          const ja = ca[gj] + 1;
          const jb = ca[gj + 1];
          const k = gi * Gj + gj;
          cellT0[k] = cellAt(ia, ja, false).t;
          cellT1[k] = Math.max(cellAt(ib, jb, true).t, cellT0[k] + 1e-12);
          owner[k] = cellAt((ia + ib) >> 1, (ja + jb) >> 1, false).sm;
        }
      }
      ev(T1s, tr(`k3: ${NTi}×${NTj} tiles · ${ND} launches instead of ${m + n - 1} · tile swept diagonal by diagonal in shared memory with __syncthreads()`, `k3 : ${NTi}×${NTj} tuiles · ${ND} lancements au lieu de ${m + n - 1} · chaque tuile parcourue diagonale par diagonale en mémoire partagée avec __syncthreads()`), 'note');
    }
    // phase 2
    let t = T1e;
    const tStep = new Float64Array(L);
    let T2e;
    if (cfg.tb === 'gpu') {
      ev(t, tr('traceback kernel <<<1, 1>>> · one thread walks the path next to the matrix', 'noyau de remontée <<<1, 1>>> · un seul thread parcourt le chemin à côté de la matrice'), 'trace');
      for (let s = 0; s < L; s++) {
        tStep[s] = t;
        t += K.tg;
      }
      units[0].iv.add(T1e, t, 0);
      units[HOST].iv.add(T1e, t, 1);
      const d2h = K.pcieLat + sol.length / K.h2d;
      msgs.add(t, t + d2h, -1, HOST, MSG.D2H);
      units[HOST].iv.add(t, t + d2h, 2);
      ev(t, tr(`cudaMemcpy D2H · LCS string only (${sol.length} B)`, `cudaMemcpy D2H · chaîne LCS seulement (${sol.length} o)`), 'comm');
      T2e = t + d2h;
      tx = T1s + d2h;
      t2 = t - T1e;
    } else {
      const bytes = (m + 1) * (n + 1) * 4;
      const d2h = K.pcieLat + bytes / K.d2h;
      msgs.add(t, t + d2h, -1, HOST, MSG.D2H);
      units[HOST].iv.add(t, t + d2h, 2);
      ev(t, tr(`cudaMemcpy D2H · whole score matrix (${(bytes / 1e6).toFixed(1)} MB over PCIe)`, `cudaMemcpy D2H · toute la matrice des scores (${(bytes / 1e6).toFixed(1)} Mo via PCIe)`), 'comm');
      t += d2h;
      const tcpu = t;
      ev(t, tr('host CPU walks the path in the copied matrix', 'le CPU hôte parcourt le chemin dans la matrice copiée'), 'trace');
      for (let s = 0; s < L; s++) {
        tStep[s] = t;
        t += K.tt;
      }
      units[HOST].iv.add(tcpu, t, 0);
      T2e = t;
      tx = T1s + d2h;
      t2 = t - tcpu;
    }
    traceCells(sol, tStep, trT);
    t1 = T1e - T1s;
    phases = [
      {key: 'dist', name: tr('cudaMemcpy H2D · inputs', 'cudaMemcpy H2D · entrées'), t0: 0, t1: T1s},
      {key: 'p1', name: kern === 3 ? tr('Phase 1 · tiled wavefront (shared memory)', "Phase 1 · front d'onde par tuiles (mémoire partagée)") : tr(`Phase 1 · one launch per anti-diagonal (k${kern})`, `Phase 1 · un lancement par anti-diagonale (k${kern})`), t0: T1s, t1: T1e},
      cfg.tb === 'gpu'
        ? {key: 'p2', name: tr('Phase 2 · traceback on the GPU + D2H of the LCS', 'Phase 2 · remontée sur le GPU + D2H de la LCS'), t0: T1e, t1: T2e}
        : {key: 'p2', name: tr('Phase 2 · D2H whole matrix + traceback on the host', "Phase 2 · D2H de toute la matrice + remontée sur l'hôte"), t0: T1e, t1: T2e},
    ];
  }

  // ---------------------------------------------------------------- calibration to the measured run
  const meas = findMeasured(cfg, m, n);
  let calibrated = false;
  if (meas && meas.t1 > 0) {
    calibrated = true;
    const s1 = meas.t1 / t1;
    const s2 = meas.t2 > 0 && t2 > 0 ? meas.t2 / t2 : 1;
    const sx = meas.tx > 0 && tx > 0 ? meas.tx / tx : 1;
    // piecewise: [0, P1s] scaled by sx (setup), [P1s, P1e] by s1, the rest by a blend that keeps phase 2's
    // measured length (t2 + the D2H/gather part of tx)
    const P1s = phases.find((p) => p.key === 'p1').t0;
    const P1e = phases.find((p) => p.key === 'p1').t1;
    const Pend = phases[phases.length - 1].t1;
    // setup is the measured tx (MPI distribution / CUDA H2D share of the copies); the rest is t2 (+ the D2H share)
    const setupMeas = P1s * sx;
    const restMeas = meas.t2 + (cfg.mode === 'cuda' ? Math.max(0, meas.tx - setupMeas) : 0);
    const s3 = Pend > P1e && restMeas > 0 ? restMeas / (Pend - P1e) : s2;
    const A = P1s * sx;
    const Bp = A + (P1e - P1s) * s1;
    const map = (x) => (x < 0 ? x : x <= P1s ? x * sx : x <= P1e ? A + (x - P1s) * s1 : Bp + (x - P1e) * s3);
    const mapArr = (a) => {
      for (let i = 0; i < a.length; i++) a[i] = map(a[i]);
    };
    mapArr(cellT0);
    mapArr(cellT1);
    mapArr(trT);
    for (const u of units) {
      const a = u.iv.a;
      for (let i = 0; i < a.length; i += 3) {
        a[i] = map(a[i]);
        a[i + 1] = map(a[i + 1]);
      }
    }
    msgs.t0 = msgs.t0.map(map);
    msgs.t1 = msgs.t1.map(map);
    for (const e of events) e.t = map(e.t);
    for (const p of phases) {
      p.t0 = map(p.t0);
      p.t1 = map(p.t1);
    }
    t1 = meas.t1;
    t2 = meas.t2;
    tx = meas.tx;
  }
  const total = phases[phases.length - 1].t1;
  events.sort((a, b) => a.t - b.t);
  ev(total, `RESULT impl=${impl} len=${sol.length} · ${tr('done', 'terminé')}`, 'done');

  // the busy fraction of every unit (for the utilisation readout)
  for (const u of units) {
    let busy = 0;
    let wait = 0;
    const a = u.iv.a;
    for (let i = 0; i < a.length; i += 3) {
      if (a[i + 2] === 0) busy += a[i + 1] - a[i];
      else if (a[i + 2] === 1) wait += a[i + 1] - a[i];
    }
    u.busy = busy;
    u.wait = wait;
    u.iv = Float64Array.from(u.iv.a);
  }
  const order = msgs.t0.map((_, i) => i).sort((a, b) => msgs.t0[a] - msgs.t0[b]);
  const pick = (arr) => Float64Array.from(order.map((i) => arr[i]));
  const M = {t0: pick(msgs.t0), t1: pick(msgs.t1), from: Int16Array.from(order.map((i) => msgs.from[i])), to: Int16Array.from(order.map((i) => msgs.to[i])), kind: Uint8Array.from(order.map((i) => msgs.kind[i]))};
  // longest message duration: lets the renderer find the messages in flight with one binary search
  let maxDur = 0;
  for (let i = 0; i < M.t0.length; i++) maxDur = Math.max(maxDur, M.t1[i] - M.t0[i]);
  M.maxDur = maxDur;

  return {cfg: {...cfg}, impl, p: pOut, b: bOut, m, n, Gi, Gj, cellT0, cellT1, owner, trT, msgs: M, events, phases, units, t1, t2, tx, total, calibrated, meas};
}

// first time the traceback visits each display cell
function traceCells(sol, tStep, trT) {
  const {m, n, Gi, Gj} = sol;
  for (let s = 0; s < sol.pi.length; s++) {
    const i = sol.pi[s];
    const j = sol.pj[s];
    if (i < 1 || j < 1) continue;
    const gi = Math.min(Gi - 1, Math.floor(((i - 1) * Gi) / m));
    const gj = Math.min(Gj - 1, Math.floor(((j - 1) * Gj) / n));
    const k = gi * Gj + gj;
    if (trT[k] < 0 || tStep[s] < trT[k]) trT[k] = tStep[s];
  }
}

/** State of a unit at time t: -1 idle, 0 busy, 1 wait, 2 comm. */
export function unitState(u, t) {
  const a = u.iv;
  let lo = 0;
  let hi = a.length / 3 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid * 3 + 1] <= t) lo = mid + 1;
    else if (a[mid * 3] > t) hi = mid - 1;
    else return a[mid * 3 + 2];
  }
  return -1;
}

/** Busiest state of a unit over [t0, t1]: busy beats wait beats comm beats idle. */
export function unitStateWin(u, t0, t1) {
  const a = u.iv;
  const n = a.length / 3;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid * 3 + 1] <= t0) lo = mid + 1;
    else hi = mid;
  }
  let best = -1;
  const rank = (s) => (s === 0 ? 3 : s === 1 ? 2 : s === 2 ? 1 : 0);
  for (let i = lo; i < n && a[i * 3] <= t1; i++) {
    const s = a[i * 3 + 2];
    if (rank(s) > rank(best)) best = s;
    if (s === 0) break;
  }
  return best;
}

/** Index of the first message with t0 > t (messages sorted by t0). */
export function msgUpper(M, t) {
  let lo = 0;
  let hi = M.t0.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (M.t0[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The C programs' final line. */
export function resultLine(S, len, hash) {
  const f = (x) => x.toFixed(6);
  return `RESULT impl=${S.impl} m=${S.m} n=${S.n} p=${S.p} b=${S.b} len=${len} hash=${hash} t1=${f(S.t1)} t2=${f(S.t2)} tx=${f(S.tx)} total=${f(S.t1 + S.t2 + S.tx)} check=OK`;
}
