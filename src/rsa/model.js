// model.js -- turns one run (scenario, implementation, parameters, topology) into a complete schedule: what every
// rank / the PCIe link / the GPU does at every instant, every MPI message and CUDA copy, the call log, counters
// and the results. It replays the exact algorithms of src/seq, src/mpi and src/cuda (same rows, same chunks, same
// batches, same candidates as the C programs) with costs calibrated on the measured runs:
//   results/mpi_raw.txt           Apple M4 Pro, 8P + 4E cores, Open MPI 5.0.1   (make bench)
//   results/gpu_t4/cuda_raw.txt   NVIDIA Tesla T4 on Google Colab              (colab/RSA_CUDA_Colab.ipynb)
// The scene and the panels only read the schedule, so nothing on screen can disagree with the run.

import {finishMR} from './rsa.js';
import {tr} from './lang.js';

// ------------------------------------------------------------------------------------------------ measured costs
const lerpLog = (tab, x) => {
  // log-log interpolation in a {bits: seconds} table, cubic extrapolation outside
  const ks = Object.keys(tab).map(Number).sort((a, b) => a - b);
  if (x <= ks[0]) return tab[ks[0]] * Math.pow(x / ks[0], 2.6);
  if (x >= ks[ks.length - 1]) return tab[ks[ks.length - 1]] * Math.pow(x / ks[ks.length - 1], 3);
  for (let i = 0; i < ks.length - 1; i++) {
    if (x >= ks[i] && x <= ks[i + 1]) {
      const f = Math.log(x / ks[i]) / Math.log(ks[i + 1] / ks[i]);
      return Math.exp(Math.log(tab[ks[i]]) * (1 - f) + Math.log(tab[ks[i + 1]]) * f);
    }
  }
  return tab[ks[0]];
};

export const MEASURED = {
  // one block, full exponent s, on one P-core (seq bench: t_dec / blocks)
  cpuModexp: {512: 1.361548 / 4096, 1024: 2.392854 / 1024, 2048: 2.646661 / 128},
  // one block, r = 65537 (seq bench: t_enc / blocks)
  cpuEnc: {512: 0.041413 / 4096, 1024: 0.037147 / 1024, 2048: 0.018112 / 128},
  eCore: 0.62,                      // E-core speed relative to a P-core (fit on p = 12 bulk runs)
  division: 0.951714 / (2089330811 / 2), // one trial division (seq factor, 62-bit modulus)
  sieveMod: 1.1e-9,                 // one limb of a small-divisor remainder
  // synchronisation cost of one MPI_Allreduce on the M4 Pro, by number of ranks (factor runs: time per round minus
  // the compute of the slowest rank). Grows past 8 ranks: busy-polling ranks then compete with macOS for cores.
  allreduce: {1: 0, 2: 2e-6, 4: 3e-6, 6: 9e-6, 8: 39e-6, 10: 366e-6, 12: 547e-6},
  // Tesla T4: latency of one thread doing one full exponentiation (bulk t_dec at small batch)
  gpuModexp: {512: 0.0119, 1024: 0.0825, 2048: 0.595},
  gpuCapacity: {256: 8000, 512: 4300, 1024: 2600, 2048: 1100}, // threads in flight before time grows (bulk fit)
  gpuDivRate: 4.7e10,               // trial divisions per second (factor, 62-bit)
  gpuSetup: 0.42e-3,                // cudaMalloc + first copy of a command
  launch: 8e-6,
  sm: 40, smGrid: [6, 8],           // TU104: 6 GPCs x 8 SMs, 40 enabled on the T4
};

export const LINKS = {
  shm: {lat: 0.6e-6, bw: 8e9, name: tr('shared memory', 'mémoire partagée')},
  net: {lat: 28e-6, bw: 1.15e9, name: tr('10 GbE via switch', '10 GbE via le commutateur')},
  pcie: {lat: 10e-6, bw: 11.5e9, name: 'PCIe 3.0 x16'},
};

export const cpuFull = (bits) => lerpLog(MEASURED.cpuModexp, bits);
const cpuEnc = (bits) => lerpLog(MEASURED.cpuEnc, bits);
export const gpuFull = (bits) => lerpLog(MEASURED.gpuModexp, bits);
export const gpuCap = (bits) => {
  const t = MEASURED.gpuCapacity;
  if (bits <= 256) return t[256] * (256 / bits);
  return 1 / lerpLog({512: 1 / t[512], 1024: 1 / t[1024], 2048: 1 / t[2048]}, bits);
};
export const allreduceCost = (p, cluster) => {
  if (cluster) return 2 * Math.ceil(Math.log2(Math.max(2, p))) * LINKS.net.lat;
  const t = MEASURED.allreduce;
  const ks = Object.keys(t).map(Number);
  if (t[p] !== undefined) return t[p];
  const lo = Math.max(...ks.filter((k) => k < p)), hi = Math.min(...ks.filter((k) => k > p));
  return t[lo] + ((t[hi] - t[lo]) * (p - lo)) / (hi - lo);
};
const SMALLDIV = 999;

// ------------------------------------------------------------------------------------------------ the schedule
class Counter {
  constructor() { this.ev = []; }
  add(t, v) { this.ev.push([t, v]); }
  done() {
    this.ev.sort((a, b) => a[0] - b[0]);
    let s = 0;
    this.t = new Float64Array(this.ev.length);
    this.s = new Float64Array(this.ev.length);
    this.ev.forEach(([t, v], i) => { s += v; this.t[i] = t; this.s[i] = s; });
    this.total = s;
    this.ev = null;
  }
  at(t) {
    const T = this.t;
    let lo = 0, hi = T.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (T[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r < 0 ? 0 : this.s[r];
  }
}

class Schedule {
  constructor(o) {
    Object.assign(this, o);
    this.segs = [];
    this.msgs = [];
    this.log = [];
    this.phases = [];
    this.marks = [];
    this.kernels = [];
    this.c = {msgs: new Counter(), bytes: new Counter(), mr: new Counter(), cands: new Counter(), blocks: new Counter(),
      divs: new Counter(), copies: new Counter()};
  }
  seg(lane, t0, t1, type, label) { if (t1 > t0) this.segs.push({lane, t0, t1, type, label}); }
  msg(a, b, t0, t1, bytes, kind, label) {
    this.msgs.push({a, b, t0, t1, bytes, kind, label});
    this.c.msgs.add(t1, 1);
    this.c.bytes.add(t1, bytes);
  }
  say(t, text, cls = '') { this.log.push({t, text, cls}); }
  phase(t0, t1, name) { this.phases.push({t0, t1, name}); }
  mark(t, key, value) { this.marks.push({t, key, value}); }
  finish() {
    for (const k in this.c) this.c[k].done();
    this.segs.sort((a, b) => a.t0 - b.t0);
    this.log.sort((a, b) => a.t - b.t);
    this.marks.sort((a, b) => a.t - b.t);
    this.duration = Math.max(1e-7, ...this.segs.map((s) => s.t1), ...this.msgs.map((m) => m.t1), ...this.marks.map((m) => m.t));
    // per-lane index for fast "what is lane i doing at t"
    this.byLane = this.lanes.map(() => []);
    for (const s of this.segs) this.byLane[s.lane].push(s);
    return this;
  }
  stateAt(lane, t) {
    const a = this.byLane[lane];
    let lo = 0, hi = a.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (a[m].t1 < t) lo = m + 1;
      else if (a[m].t0 > t) hi = m - 1;
      else {
        // segments of one lane do not overlap; return the one covering t
        return a[m];
      }
    }
    return null;
  }
  kernelAt(t) {
    for (const k of this.kernels) if (t >= k.t0 && t <= k.t1) return k;
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ placement
// single node: ranks fill the 8 P-cores first, then the 4 E-cores (what macOS does under full load)
// cluster: 4 Mac minis behind the switch, ranks mapped round-robin by node (mpirun --map-by node)
export function placeRanks(p, topo) {
  const lanes = [];
  for (let r = 0; r < p; r++) {
    if (topo === 'cluster') {
      const node = r % 4, core = Math.floor(r / 4);
      lanes.push({id: `r${r}`, label: tr(`rank ${r}`, `rang ${r}`), node, core, type: 'P', speed: 1});
    } else {
      const E = r >= 8;
      lanes.push({id: `r${r}`, label: tr(`rank ${r}`, `rang ${r}`), node: 0, core: r, type: E ? 'E' : 'P', speed: E ? MEASURED.eCore : 1});
    }
  }
  return lanes;
}

const link = (lanes, a, b) => (lanes[a].node === lanes[b].node ? LINKS.shm : LINKS.net);
const xfer = (lanes, a, b, bytes) => {
  const L = link(lanes, a, b);
  return L.lat + bytes / L.bw;
};
const fmtB = (b) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MiB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KiB` : `${b} B`);

// ------------------------------------------------------------------------------------------------ prime search
function candCost(c, pl, hbits, gpu = false) {
  const idx = c.killer ? (c.killer - 3) / 2 + 1 : SMALLDIV;
  const sieve = idx * pl * MEASURED.sieveMod;
  if (c.killer) return {t: sieve, mr: 0};
  const r = c.rounds || 1;
  return {t: sieve + r * (gpu ? gpuFull(hbits) : cpuFull(hbits)), mr: 1, rounds: r};
}

function ensure(search, upto) {
  if (upto > search.cands.length) throw new Error('candidate table too small');
  finishMR(search.start, search.cands, upto);
}

function searchCPU(S, search, t0, which, pl, hbits, R) {
  const p = S.lanes.length;
  const label = which === 'p' ? 'p' : 'q';
  S.say(t0, tr(`prime search for ${label}: odd candidates start + 2k, rows of ${R}`, `recherche du nombre premier ${label} : candidats impairs start + 2k, lignes de ${R}`), 'h');
  const testRow = (row, tStart, lane) => {
    const k0 = row * R;
    ensure(search, k0 + R);
    let t = tStart, found = -1, mr = 0;
    for (let i = 0; i < R; i++) {
      const c = search.cands[k0 + i];
      const cc = candCost(c, pl, hbits);
      t += cc.t / S.lanes[lane].speed;
      S.c.cands.add(t, 1);
      if (cc.mr) { mr++; S.c.mr.add(t, 1); }
      if (c.prime) { found = i; break; }
    }
    return {t, found, mr};
  };
  if (p === 1) {
    let t = t0, row = 0, best = -1;
    while (best < 0) {
      const r = testRow(row, t, 0);
      S.seg(0, t, r.t, r.found >= 0 ? 'hit' : 'compute', `${label}: k ${row * R}..${row * R + R - 1}`);
      if (r.found >= 0) best = row * R + r.found;
      t = r.t;
      row++;
    }
    S.say(t, tr(`found ${label} = start + 2·${best}  (${best + 1} candidates tested)`, `${label} trouvé = start + 2·${best}  (${best + 1} candidats testés)`), 'ok');
    return {t, best};
  }
  // master / workers, exactly like backend_next_prime() of rsa_mpi.c
  const q = []; // pending DONE messages at the master: {arrive, w, row, found, mr}
  let tm = t0, nextRow = 0, active = 0, best = -1;
  const sendRow = (w, tSend, stop) => {
    const dt = xfer(S.lanes, 0, w, 8);
    S.msg(0, w, tSend, tSend + dt, 8, stop ? 'ctrl' : 'ctrl', stop ? 'STOP' : tr(`row ${nextRow}`, `ligne ${nextRow}`));
    if (S.log.length < 1500) S.say(tSend, stop ? tr(`rank 0 → rank ${w}  MPI_Send(TAG_STOP)`, `rang 0 → rang ${w}  MPI_Send(TAG_STOP)`) : tr(`rank 0 → rank ${w}  MPI_Send(row ${nextRow}, TAG_WORK)`, `rang 0 → rang ${w}  MPI_Send(ligne ${nextRow}, TAG_WORK)`));
    return tSend + dt;
  };
  const work = (w, row, tArrive) => {
    const r = testRow(row, tArrive, w);
    S.seg(w, tArrive, r.t, r.found >= 0 ? 'hit' : 'compute', tr(`${label}: row ${row}`, `${label} : ligne ${row}`));
    const dt = xfer(S.lanes, w, 0, 24);
    S.msg(w, 0, r.t, r.t + dt, 24, r.found >= 0 ? 'result' : 'ctrl', r.found >= 0 ? tr(`row ${row}: prime at ${r.found}`, `ligne ${row} : premier à ${r.found}`) : tr(`row ${row}: none`, `ligne ${row} : aucun`));
    q.push({arrive: r.t + dt, w, row, found: r.found, mr: r.mr});
  };
  for (let w = 1; w < p; w++) {
    tm += 1e-6;
    const arr = sendRow(w, tm, false);
    work(w, nextRow, arr);
    nextRow++;
    active++;
  }
  const lastFree = new Array(p).fill(t0);
  while (active > 0) {
    q.sort((a, b) => a.arrive - b.arrive);
    const m = q.shift();
    if (m.arrive > tm) S.seg(0, tm, m.arrive, 'poll', 'MPI_Recv(ANY_SOURCE)');
    tm = Math.max(tm, m.arrive) + 1e-6;
    if (S.log.length < 1500) S.say(m.arrive, tr(`rank ${m.w} → rank 0  MPI_Send(TAG_DONE: row ${m.row}, ${m.found >= 0 ? 'prime at +' + m.found : 'no prime'})`, `rang ${m.w} → rang 0  MPI_Send(TAG_DONE : ligne ${m.row}, ${m.found >= 0 ? 'premier à +' + m.found : 'aucun premier'})`), m.found >= 0 ? 'ok' : '');
    if (m.found >= 0) {
      const idx = m.row * R + m.found;
      if (best < 0 || idx < best) best = idx;
    }
    if (best < 0 || nextRow * R < best) {
      const arr = sendRow(m.w, tm, false);
      work(m.w, nextRow, arr);
      nextRow++;
    } else {
      const arr = sendRow(m.w, tm, true);
      lastFree[m.w] = arr;
      active--;
    }
  }
  // MPI_Bcast(best) -- binomial tree
  const depth = Math.ceil(Math.log2(p));
  const tb = tm + depth * (S.topo === 'cluster' ? LINKS.net.lat : LINKS.shm.lat);
  for (let w = 1; w < p; w++) {
    S.seg(w, lastFree[w], tb, 'wait', 'MPI_Bcast(best)');
    S.msg(0, w, tm, tb, 8, 'ctrl', 'Bcast best');
  }
  S.say(tm, tr(`MPI_Bcast(best = ${best}) to ${p - 1} ranks — ${nextRow} rows dispatched`, `MPI_Bcast(best = ${best}) vers ${p - 1} rangs — ${nextRow} lignes distribuées`), 'ok');
  return {t: tb, best, rows: nextRow};
}

function searchGPU(S, search, t0, which, pl, hbits) {
  const label = which;
  const K = Math.max(256, 32 * pl);
  const [H, P, G] = [0, 1, 2];
  let t = t0, best = -1, base = 0, batch = 0;
  S.say(t, tr(`prime search for ${label} on the GPU: batches of ${K} candidates`, `recherche du nombre premier ${label} sur le GPU : lots de ${K} candidats`), 'h');
  const copy = (dir, bytes, what) => {
    const dt = LINKS.pcie.lat + bytes / LINKS.pcie.bw;
    S.seg(P, t, t + dt, 'copy', `${dir} ${what}`);
    S.seg(H, t, t + dt, 'wait', `cudaMemcpy ${dir}`);
    S.msg(dir === 'H2D' ? H : G, dir === 'H2D' ? G : H, t, t + dt, bytes, 'data', what);
    S.c.copies.add(t + dt, 1);
    S.say(t, `cudaMemcpy ${dir}  ${what}  (${fmtB(bytes)})`);
    t += dt;
  };
  const kernel = (name, n, tpb, dur, info) => {
    const blocks = Math.ceil(n / tpb);
    S.seg(H, t, t + MEASURED.launch, 'compute', tr(`launch ${name}`, `lancement ${name}`));
    S.seg(G, t + MEASURED.launch, t + MEASURED.launch + dur, 'kernel', `${name}<<<${blocks}, ${tpb}>>>`);
    S.kernels.push({t0: t + MEASURED.launch, t1: t + MEASURED.launch + dur, name, n, tpb, blocks, info});
    S.say(t, `${name}<<<${blocks}, ${tpb}>>>  ${n} threads — ${info}`, 'k');
    t += MEASURED.launch + dur;
    S.seg(H, t - dur, t, 'wait', 'cudaDeviceSynchronize');
  };
  S.seg(H, t, t + 0.1e-3, 'compute', 'cudaMalloc');
  t += 0.1e-3;
  copy('H2D', 4 * pl + 8, 'start');
  while (best < 0) {
    ensure(search, base + K);
    const cs = search.cands.slice(base, base + K);
    const sieveT = SMALLDIV * pl * MEASURED.sieveMod * 9; // one thread per candidate, slow 64-bit modulo on the GPU
    kernel('k_sieve', K, 128, sieveT, tr(`trial division by odd d < 2000, candidates ${base}..${base + K - 1}`, `division par les d impairs < 2000, candidats ${base}..${base + K - 1}`));
    S.c.cands.add(t, K);
    copy('D2H', K, 'flags');
    const surv = cs.filter((c) => !c.killer);
    S.seg(H, t, t + K * 4e-9, 'compute', tr('compaction', 'compactage'));
    t += K * 4e-9;
    S.say(t, tr(`host: ${surv.length} of ${K} candidates survive the sieve`, `hôte : ${surv.length} candidats sur ${K} passent le crible`));
    if (surv.length) {
      copy('H2D', 8 * surv.length, tr('survivor indices', 'indices des survivants'));
      const rounds = Math.max(...surv.map((c) => (c.prime ? 20 : c.rounds || 1)));
      kernel('k_mr', surv.length, 32, rounds * gpuFull(hbits), tr(`Miller-Rabin, one survivor per thread; atomicMin keeps the smallest prime`, `Miller-Rabin, un survivant par thread ; atomicMin garde le plus petit premier`));
      S.c.mr.add(t, surv.length);
      copy('D2H', 8, 'best');
      const pr = surv.find((c) => c.prime);
      if (pr) best = pr.k;
    }
    base += K;
    batch++;
  }
  S.say(t, tr(`found ${label} = start + 2·${best}  (${batch} batch${batch > 1 ? 'es' : ''}, ${base} candidates)`, `${label} trouvé = start + 2·${best}  (${batch} lot${batch > 1 ? 's' : ''}, ${base} candidats)`), 'ok');
  return {t, best};
}

// ------------------------------------------------------------------------------------------------ bulk modexp
function bulkCPU(S, t0, n, bits, exp, values) {
  const p = S.lanes.length, nl = Math.max(1, bits / 32);
  const per = exp === 'enc' ? cpuEnc(bits) : cpuFull(bits);
  const name = exp === 'enc' ? tr('encrypt C = B^r mod m', 'chiffrement C = B^r mod m') : tr('decrypt B = C^s mod m', 'déchiffrement B = C^s mod m');
  const lbl = (i) => (values ? String(values[i]) : `#${i}`);
  S.say(t0, tr(`${name}: ${n} block${n > 1 ? 's' : ''} of ${bits} bits`, `${name} : ${n} bloc${n > 1 ? 's' : ''} de ${bits} bits`), 'h');
  if (p === 1) {
    let t = t0;
    const step = Math.max(1, Math.ceil(n / 256));
    for (let i = 0; i < n; i += step) {
      const k = Math.min(step, n - i);
      S.seg(0, t, t + k * per, 'compute', step === 1 ? tr(`block ${i}: ${lbl(i)}`, `bloc ${i} : ${lbl(i)}`) : tr(`blocks ${i}..${i + k - 1}`, `blocs ${i}..${i + k - 1}`));
      t += k * per;
      S.c.blocks.add(t, k);
    }
    return t;
  }
  const q = Math.floor(n / p), rem = n % p;
  const cnt = [], dsp = [];
  for (let r = 0; r < p; r++) { cnt.push(q + (r < rem ? 1 : 0)); dsp.push(r * q + Math.min(r, rem)); }
  let t = t0;
  // pack + MPI_Bcast(count)
  S.seg(0, t, t + (n * nl * 4) / 10e9 + 1e-6, 'compute', tr('pack blocks', 'empaquetage des blocs'));
  t += (n * nl * 4) / 10e9 + 1e-6;
  // MPI_Scatterv from rank 0, linear
  S.say(t, tr(`MPI_Scatterv: ${cnt.join(' / ')} blocks to ranks 0..${p - 1}`, `MPI_Scatterv : ${cnt.join(' / ')} blocs vers les rangs 0..${p - 1}`));
  const ready = new Array(p).fill(t);
  let ts = t;
  for (let r = 1; r < p; r++) {
    const bytes = cnt[r] * nl * 4;
    const dt = xfer(S.lanes, 0, r, bytes);
    S.msg(0, r, ts, ts + dt, bytes, 'data', cnt[r] ? (values ? `B ${values.slice(dsp[r], dsp[r] + cnt[r]).join(' ')}` : tr(`${cnt[r]} blocks`, `${cnt[r]} blocs`)) : '0');
    S.seg(r, t, ts + dt, 'wait', 'MPI_Scatterv');
    ready[r] = ts + dt;
    ts += dt * (S.topo === 'cluster' ? 1 : 0.6);
  }
  S.seg(0, t, ts, 'comm', tr('MPI_Scatterv (root)', 'MPI_Scatterv (racine)'));
  ready[0] = ts;
  // compute
  const done = [];
  for (let r = 0; r < p; r++) {
    const dt = (cnt[r] * per) / S.lanes[r].speed;
    S.seg(r, ready[r], ready[r] + dt, 'compute', cnt[r] ? tr(`blocks ${dsp[r]}..${dsp[r] + cnt[r] - 1}${values ? ': ' + values.slice(dsp[r], dsp[r] + cnt[r]).join(' ') : ''}`, `blocs ${dsp[r]}..${dsp[r] + cnt[r] - 1}${values ? ' : ' + values.slice(dsp[r], dsp[r] + cnt[r]).join(' ') : ''}`) : tr('no block', 'aucun bloc'));
    const steps = Math.min(cnt[r], 64);
    for (let i = 1; i <= steps; i++) S.c.blocks.add(ready[r] + (dt * i) / steps, cnt[r] / steps);
    done.push(ready[r] + dt);
  }
  // MPI_Gatherv to rank 0
  let tg = done[0];
  for (let r = 1; r < p; r++) {
    const bytes = cnt[r] * nl * 4;
    const dt = xfer(S.lanes, r, 0, bytes);
    const start = Math.max(done[r], tg - dt * 0.5);
    S.msg(r, 0, start, start + dt, bytes, 'result', tr(`${cnt[r]} results`, `${cnt[r]} résultats`));
    S.seg(r, done[r], start + dt, 'comm', 'MPI_Gatherv');
    tg = Math.max(tg, start + dt);
  }
  S.seg(0, done[0], tg, 'poll', tr('MPI_Gatherv (root)', 'MPI_Gatherv (racine)'));
  S.say(tg, tr(`MPI_Gatherv: results back on rank 0`, `MPI_Gatherv : résultats rassemblés sur le rang 0`), 'ok');
  return tg;
}

function bulkGPU(S, t0, n, bits, exp) {
  const nl = Math.max(1, bits / 32);
  const [H, P, G] = [0, 1, 2];
  let t = t0;
  const name = exp === 'enc' ? tr('encrypt', 'chiffrement') : tr('decrypt', 'déchiffrement');
  S.say(t, tr(`${name}: ${n} blocks, one thread per block`, `${name} : ${n} blocs, un thread par bloc`), 'h');
  const copy = (dir, bytes, what) => {
    const dt = LINKS.pcie.lat + bytes / LINKS.pcie.bw;
    S.seg(P, t, t + dt, 'copy', `${dir} ${what}`);
    S.seg(H, t, t + dt, 'wait', `cudaMemcpy ${dir}`);
    S.msg(dir === 'H2D' ? H : G, dir === 'H2D' ? G : H, t, t + dt, bytes, 'data', what);
    S.c.copies.add(t + dt, 1);
    S.say(t, `cudaMemcpy ${dir}  ${what}  (${fmtB(bytes)})`);
    t += dt;
  };
  S.seg(H, t, t + 0.06e-3, 'compute', 'cudaMalloc ×4');
  t += 0.06e-3;
  copy('H2D', n * nl * 4, tr(`${n} blocks`, `${n} blocs`));
  copy('H2D', 4 * nl * 3 + 16, tr('exponent + Montgomery context', 'exposant + contexte de Montgomery'));
  const L = exp === 'enc' ? gpuFull(bits) * (17 / bits) * 1.25 : gpuFull(bits);
  const dur = L * Math.max(1, n / gpuCap(bits));
  const blocks = Math.ceil(n / 64);
  S.seg(H, t, t + MEASURED.launch, 'compute', tr('launch k_modexp', 'lancement k_modexp'));
  S.seg(G, t + MEASURED.launch, t + MEASURED.launch + dur, 'kernel', `k_modexp<<<${blocks}, 64>>>`);
  S.kernels.push({t0: t + MEASURED.launch, t1: t + MEASURED.launch + dur, name: 'k_modexp', n, tpb: 64, blocks, info: name});
  S.say(t, tr(`k_modexp<<<${blocks}, 64>>>  ${n} threads, same square-and-multiply in every thread (no divergence)`, `k_modexp<<<${blocks}, 64>>>  ${n} threads, le même square-and-multiply dans chaque thread (aucune divergence)`), 'k');
  for (let i = 1; i <= 32; i++) S.c.blocks.add(t + MEASURED.launch + (dur * i) / 32, n / 32);
  S.seg(H, t + MEASURED.launch, t + MEASURED.launch + dur, 'wait', 'cudaDeviceSynchronize');
  t += MEASURED.launch + dur;
  copy('D2H', n * nl * 4, tr(`${n} results`, `${n} résultats`));
  return t;
}

// ------------------------------------------------------------------------------------------------ attack
function attackCPU(S, t0, sp) {
  const p = S.lanes.length;
  const m = sp.m, d = sp.p;
  const limit = BigInt(Math.floor(Math.sqrt(Number(m))));
  const lim = Number(limit), D = Number(d);
  const CH = 65536;
  S.say(t0, tr(`factor m = ${m} (${sp.bits} bits): odd d = 3, 5, 7, … ≤ √m = ${lim}`, `factoriser m = ${m} (${sp.bits} bits) : d impairs = 3, 5, 7, … ≤ √m = ${lim}`), 'h');
  if (S.impl === 'seq') {
    const total = (D - 3) / 2 + 1;
    const steps = 200;
    let t = t0;
    for (let i = 0; i < steps; i++) {
      const k = total / steps;
      S.seg(0, t, t + k * MEASURED.division, i === steps - 1 ? 'hit' : 'compute', `d ≈ ${Math.round(3 + 2 * k * i)}`);
      t += k * MEASURED.division;
      S.c.divs.add(t, k);
    }
    S.say(t, `m % ${d} == 0  →  m = ${d} × ${sp.q}`, 'ok');
    return t;
  }
  let t = t0, round = 0, found = false;
  const sync = allreduceCost(p, S.topo === 'cluster');
  while (!found) {
    let slow = 0;
    const ends = [];
    for (let r = 0; r < p; r++) {
      const chunk = round * p + r;
      const d0 = 3 + 2 * chunk * CH;
      let n = 0, hit = false;
      if (d0 <= lim) {
        if (D >= d0 && D < d0 + 2 * CH) { n = (D - d0) / 2 + 1; hit = true; }
        else n = Math.min(CH, Math.floor((lim - d0) / 2) + 1);
      }
      const dt = (n * MEASURED.division) / S.lanes[r].speed;
      S.seg(r, t, t + dt, hit ? 'hit' : 'compute', tr(`chunk ${chunk}: d ${d0}..${d0 + 2 * CH - 2}`, `tranche ${chunk} : d ${d0}..${d0 + 2 * CH - 2}`));
      S.c.divs.add(t + dt, n);
      ends.push(t + dt);
      slow = Math.max(slow, dt);
      if (hit) found = true;
    }
    const tRound = t + slow + sync;
    for (let r = 0; r < p; r++) S.seg(r, ends[r], tRound, 'poll', 'MPI_Allreduce(MIN)');
    if (round < 40 || found) {
      for (let r = 1; r < p; r++) S.msg(r, 0, t + slow, tRound, 8, found ? 'result' : 'ctrl', 'MIN');
      S.say(t + slow, tr(`round ${round}: MPI_Allreduce(MIN) → ${found ? d : 'none yet'}`, `tour ${round} : MPI_Allreduce(MIN) → ${found ? d : 'rien encore'}`), found ? 'ok' : '');
    } else if (round === 40) S.say(t + slow, tr(`… (one Allreduce per round of ${p} × ${CH} divisors)`, `… (un Allreduce par tour de ${p} × ${CH} diviseurs)`));
    t = tRound;
    round++;
    if (!found && 3 + 2 * (round * p) * CH > lim) break;
  }
  S.say(t, tr(`every rank knows the factor: m = ${d} × ${sp.q}  (${round} rounds)`, `tous les rangs connaissent le facteur : m = ${d} × ${sp.q}  (${round} tours)`), 'ok');
  S.rounds = round;
  return t;
}

function attackGPU(S, t0, sp) {
  const [H, P, G] = [0, 1, 2];
  const D = Number(sp.p);
  const per = 1 << 24;
  let t = t0;
  S.say(t, tr(`factor m = ${sp.m} (${sp.bits} bits): one odd divisor per thread, launches of 2^24`, `factoriser m = ${sp.m} (${sp.bits} bits) : un diviseur impair par thread, lancements de 2^24`), 'h');
  S.seg(H, t, t + MEASURED.gpuSetup, 'compute', 'cudaMalloc + memcpy found');
  t += MEASURED.gpuSetup;
  let d0 = 3, launch = 0;
  for (;;) {
    const hit = D < d0 + 2 * per;
    const n = hit ? (D - d0) / 2 + 1 : per;
    const dur = n / MEASURED.gpuDivRate;
    S.seg(H, t, t + MEASURED.launch, 'compute', tr('launch k_factor', 'lancement k_factor'));
    S.seg(G, t + MEASURED.launch, t + MEASURED.launch + dur, hit ? 'hit' : 'kernel', `k_factor<<<1024, 256>>> d ${d0}..`);
    S.kernels.push({t0: t + MEASURED.launch, t1: t + MEASURED.launch + dur, name: 'k_factor', n: 262144, tpb: 256, blocks: 1024, info: tr('grid-stride trial division', 'divisions successives en boucle grid-stride')});
    if (launch < 30 || hit) S.say(t, tr(`k_factor<<<1024, 256>>> launch ${launch}: d from ${d0}`, `k_factor<<<1024, 256>>> lancement ${launch} : d à partir de ${d0}`), 'k');
    S.c.divs.add(t + MEASURED.launch + dur, n);
    S.seg(H, t + MEASURED.launch, t + MEASURED.launch + dur, 'wait', 'sync');
    t += MEASURED.launch + dur;
    const dt = LINKS.pcie.lat + 8 / LINKS.pcie.bw;
    S.seg(P, t, t + dt, 'copy', 'D2H found');
    S.msg(G, H, t, t + dt, 8, hit ? 'result' : 'ctrl', hit ? tr(`found ${D}`, `trouvé ${D}`) : tr('none', 'aucun'));
    S.c.copies.add(t + dt, 1);
    t += dt;
    launch++;
    if (hit) break;
    d0 += 2 * per;
  }
  S.say(t, `atomicMin(found) = ${D}  →  m = ${D} × ${sp.q}`, 'ok');
  return t;
}

// ------------------------------------------------------------------------------------------------ entry point
// run = {scenario: 'alice'|'hello'|'keygen'|'bulk'|'attack', impl: 'seq'|'mpi'|'cuda', p, bits, blocks, row, topo,
//        data: precomputed RSA results (key, course scenario, semiprime)}
export function buildSchedule(run) {
  const impl = run.impl;
  const topo = impl === 'mpi' ? run.topo : 'single';
  const lanes = impl === 'cuda'
    ? [{id: 'host', label: tr('host CPU (Xeon)', 'CPU hôte (Xeon)'), node: 9}, {id: 'pcie', label: 'PCIe 3.0 x16', node: 9}, {id: 'gpu', label: tr('Tesla T4 · 40 SMs', 'Tesla T4 · 40 SM'), node: 9}]
    : placeRanks(impl === 'seq' ? 1 : run.p, topo);
  if (impl === 'mpi' && run.p > 1) lanes[0].label = run.scenario === 'keygen' ? tr('rank 0 · master', 'rang 0 · maître') : tr('rank 0 · root', 'rang 0 · racine');
  const S = new Schedule({run, impl, topo, lanes});
  let t = 0;
  const D = run.data;

  if (run.scenario === 'alice' || run.scenario === 'hello' || run.scenario === 'custom') {
    const C = D.course;
    const pad = (b) => String(b).padStart(C.bw || 3, '0');
    const bits = 64;
    const who = run.scenario === 'alice' ? ['Alice', 'Bob'] : ['', ''];
    S.say(0, tr(`${who[0] || 'key'}: p = ${C.p}, q = ${C.q} → m = ${C.m}, φ(m) = ${C.phi}, r = ${C.r}`, `${who[0] || 'clé'} : p = ${C.p}, q = ${C.q} → m = ${C.m}, φ(m) = ${C.phi}, r = ${C.r}`), 'h');
    for (const st of C.euclid) S.say(0, `   ${st}`);
    S.say(0, `s = r⁻¹ mod φ(m) = ${C.s}${C.sCourse !== C.s ? tr(`  (course: ${C.sCourse} = ${C.s} + φ)`, `  (cours : ${C.sCourse} = ${C.s} + φ)`) : ''}`, 'ok');
    S.seg(0, 0, 2e-6, 'compute', tr('extended Euclid', 'Euclide étendu'));
    S.mark(2e-6, 'key', tr(`public (m, r) = (${C.m}, ${C.r}) · private (m, s) = (${C.m}, ${C.sCourse})`, `publique (m, r) = (${C.m}, ${C.r}) · privée (m, s) = (${C.m}, ${C.sCourse})`));
    t = 2e-6;
    S.say(t, tr(`${who[1] ? who[1] + ': ' : ''}'${C.plain}' → ${C.digits} → blocks ${C.blocks.map(pad).join(' ')}`, `${who[1] ? who[1] + ' : ' : ''}'${C.plain}' → ${C.digits} → blocs ${C.blocks.map(pad).join(' ')}`), 'h');
    S.mark(t, 'plain', C.blocks.map(pad).join(' '));
    const t1 = impl === 'cuda' ? bulkGPU(S, t, C.blocks.length, bits, 'enc') : bulkCPU(S, t, C.blocks.length, bits, 'enc', C.blocks.map(pad));
    S.phase(t, t1, tr(`${who[1] || ''} encrypts C = B^${C.r} mod ${C.m}`.trim(), who[1] ? `${who[1]} chiffre C = B^${C.r} mod ${C.m}` : `chiffrement C = B^${C.r} mod ${C.m}`));
    S.mark(t1, 'cipher', C.cipher.map((c) => String(c).padStart(C.width, '0')).join(' '));
    S.say(t1, `${tr('ciphertext:', 'texte chiffré :')} ${C.cipher.map((c) => String(c).padStart(C.width, '0')).join(' ')}`, 'ok');
    const t2 = impl === 'cuda' ? bulkGPU(S, t1, C.blocks.length, bits, 'dec') : bulkCPU(S, t1, C.blocks.length, bits, 'dec', C.cipher.map((c) => String(c).padStart(C.width, '0')));
    S.phase(t1, t2, tr(`${who[0] || ''} decrypts B = C^${C.sCourse} mod ${C.m}`.trim(), who[0] ? `${who[0]} déchiffre B = C^${C.sCourse} mod ${C.m}` : `déchiffrement B = C^${C.sCourse} mod ${C.m}`));
    S.mark(t2, 'back', `${C.back.map(pad).join(' ')} → '${C.plain}'`);
    if (C.euclid2) {
      S.say(t2, tr('extended Euclid on (4090, 453) — course page 3:', 'Euclide étendu sur (4090, 453) — cours, page 3 :'), 'h');
      for (const st of C.euclid2.steps) S.say(t2, `   ${st}`);
      S.say(t2, `1 = ${C.euclid2.u}·4090 + ${C.euclid2.v}·453   ${tr('(course: −209 and 1887)', '(cours : −209 et 1887)')}`, 'ok');
      S.mark(t2, 'euclid2', `1 = ${C.euclid2.u}·4090 + ${C.euclid2.v}·453`);
    }
    S.say(t2, tr(`decrypted: ${C.back.map(pad).join(' ')} → '${C.plain}'  ✓ ${run.scenario === 'custom' ? 'decrypted = the message' : 'course values'}`, `déchiffré : ${C.back.map(pad).join(' ')} → '${C.plain}'  ✓ ${run.scenario === 'custom' ? 'déchiffré = le message' : 'valeurs du cours'}`), 'ok');
  } else if (run.scenario === 'keygen') {
    const K = D.key, pl = run.bits / 64, hb = run.bits / 2;
    const f = impl === 'cuda' ? (s, t0, w) => searchGPU(S, s, t0, w, pl, hb) : (s, t0, w) => searchCPU(S, s, t0, w, pl, hb, run.row);
    const a = f(K.P, 0, 'p');
    S.phase(0, a.t, tr('prime search p', 'recherche du nombre premier p'));
    S.mark(a.t, 'p', `p = start + 2·${a.best}`);
    const b = f(K.Q, a.t, 'q');
    S.phase(a.t, b.t, tr('prime search q', 'recherche du nombre premier q'));
    S.mark(b.t, 'q', `q = start + 2·${b.best}`);
    if (impl !== 'cuda') S.seg(0, b.t, b.t + 3e-6, 'compute', 'm = pq, φ, s = r⁻¹ mod φ');
    S.mark(b.t + 3e-6, 'key', tr(`${run.bits}-bit key ready`, `clé de ${run.bits} bits prête`));
    S.say(b.t + 3e-6, tr(`m = p·q (${run.bits} bits), φ = (p−1)(q−1), s = 65537⁻¹ mod φ — same key as ./bin/rsa_seq keygen -b ${run.bits} -s ${run.seed}`, `m = p·q (${run.bits} bits), φ = (p−1)(q−1), s = 65537⁻¹ mod φ — même clé que ./bin/rsa_seq keygen -b ${run.bits} -s ${run.seed}`), 'ok');
    S.kp = a.best; S.kq = b.best;
  } else if (run.scenario === 'bulk') {
    const t1 = impl === 'cuda' ? bulkGPU(S, 0, run.blocks, run.bits, 'enc') : bulkCPU(S, 0, run.blocks, run.bits, 'enc');
    S.phase(0, t1, tr(`encrypt ${run.blocks} blocks`, `chiffrement de ${run.blocks} blocs`));
    S.mark(t1, 'enc', tr(`${run.blocks} blocks encrypted`, `${run.blocks} blocs chiffrés`));
    const t2 = impl === 'cuda' ? bulkGPU(S, t1, run.blocks, run.bits, 'dec') : bulkCPU(S, t1, run.blocks, run.bits, 'dec');
    S.phase(t1, t2, tr(`decrypt ${run.blocks} blocks`, `déchiffrement de ${run.blocks} blocs`));
    S.mark(t2, 'dec', `decrypt(encrypt(x)) == x`);
    S.tEnc = t1; S.tDec = t2 - t1;
  } else if (run.scenario === 'attack') {
    const sp = D.semi;
    const t1 = impl === 'cuda' ? attackGPU(S, 0, sp) : attackCPU(S, 0, sp);
    S.phase(0, t1, tr(`trial division of m (${sp.bits} bits)`, `divisions successives sur m (${sp.bits} bits)`));
    S.mark(t1, 'factor', `m = ${sp.p} × ${sp.q}`);
  }
  return S.finish();
}

// quick duration of the same run on every implementation (for the comparison bars)
export function compareRuns(run) {
  const out = {};
  for (const impl of ['seq', 'mpi', 'cuda']) {
    try { out[impl] = buildSchedule({...run, impl}).duration; } catch { out[impl] = NaN; }
  }
  return out;
}
