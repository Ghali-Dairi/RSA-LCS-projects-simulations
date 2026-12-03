// complexity.js -- the "Complexity" tab of the bottom dock: how the cost of each implementation grows with the key
// size k and with the number of MPI processes p, from the same calibrated model as the 3D scene (model.js) plus the
// measured runs (bench.js), and the asymptotic cost of every part of the project.
//   mountComplexity(el) -> {update(run)}     el: an empty div, mounted once; update(run) when the run settings change.
// The pure helpers (keySizeSeries, fitSlope, procSeries, attackTime, doublingRatio) are exported for tests.

import {buildSchedule, placeRanks, MEASURED, cpuFull, gpuFull, gpuCap, allreduceCost} from './model.js';
import {BENCH} from './bench.js';
import {semiprime} from './rsa.js';
import {tr} from './lang.js';

// ------------------------------------------------------------------------------------------------ computation
export const KEY_BITS = [256, 320, 384, 448, 512, 640, 768, 896, 1024, 1280, 1536, 1792, 2048];
const N_BLOCKS = 1024; // blocks used for the per-block wall time of chart 1
const P_MAX = 12;
const memo = new Map();
const cached = (key, f) => {
  if (!memo.has(key)) memo.set(key, f());
  return memo.get(key);
};

// wall time of one block decryption (full exponent s) = model decrypt phase / N, for one implementation
export function perBlockTime(impl, p, topo, bits, N = N_BLOCKS) {
  return cached(`pb|${impl}|${p}|${topo}|${bits}|${N}`, () => {
    const S = buildSchedule({scenario: 'bulk', impl, p: impl === 'seq' ? 1 : p, topo, bits, blocks: N, row: 16, seed: 1, data: {}});
    return S.tDec / N;
  });
}

export function keySizeSeries(impl, p = 1, topo = 'single') {
  return KEY_BITS.map((bits) => ({x: bits, y: perBlockTime(impl, p, topo, bits)}));
}

// least-squares slope of log t against log k (the exponent a in t ~ k^a), on lo <= k <= hi
export function fitSlope(pts, lo = 512, hi = 2048) {
  const q = pts.filter((d) => d.x >= lo && d.x <= hi).map((d) => [Math.log(d.x), Math.log(d.y)]);
  const n = q.length, mx = q.reduce((s, d) => s + d[0], 0) / n, my = q.reduce((s, d) => s + d[1], 0) / n;
  let num = 0, den = 0;
  for (const [x, y] of q) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return num / den;
}

// one exponentiation at 2k bits / at k bits (model, one P-core and one T4 thread)
export function doublingRatio(bits) {
  return {cpu: cpuFull(2 * bits) / cpuFull(bits), gpu: gpuFull(2 * bits) / gpuFull(bits), extrapolated: 2 * bits > 2048};
}

const semi = (abits, seed) => cached(`sp|${abits}|${seed}`, () => semiprime(abits, seed));

// duration of the trial-division attack on the CPU: the same loop as attackCPU() of model.js without building the
// schedule (tens of thousands of rounds at 62 bits), so the whole p = 1..12 curve costs a few ms
export function attackTime(sp, impl, p, topo = 'single') {
  const D = Number(sp.p), lim = Math.floor(Math.sqrt(Number(sp.m)));
  if (impl === 'seq') return ((D - 3) / 2 + 1) * MEASURED.division;
  const lanes = placeRanks(p, topo), sync = allreduceCost(p, topo === 'cluster'), CH = 65536;
  let t = 0, round = 0, found = false;
  while (!found) {
    let slow = 0;
    for (let r = 0; r < p; r++) {
      const d0 = 3 + 2 * (round * p + r) * CH;
      let n = 0;
      if (d0 <= lim) {
        if (D >= d0 && D < d0 + 2 * CH) { n = (D - d0) / 2 + 1; found = true; }
        else n = Math.min(CH, Math.floor((lim - d0) / 2) + 1);
      }
      slow = Math.max(slow, (n * MEASURED.division) / lanes[r].speed);
    }
    t += slow + sync;
    round++;
    if (!found && 3 + 2 * (round * p) * CH > lim) break;
  }
  return t;
}

// the run chart 2 is about: the attack, or bulk encrypt + decrypt (keygen / alice / hello fall back to bulk)
const baseOf = (run) => (run.scenario === 'attack'
  ? {scenario: 'attack', abits: run.abits, seed: run.seed}
  : {scenario: 'bulk', bits: run.bits, blocks: run.blocks, seed: 1});

function runTime(base, impl, p) {
  if (base.scenario === 'attack') {
    const sp = semi(base.abits, base.seed);
    if (impl !== 'cuda') return attackTime(sp, impl, p);
    return buildSchedule({...base, impl, p: 1, topo: 'single', row: 16, data: {semi: sp}}).duration;
  }
  return buildSchedule({...base, impl, p, topo: 'single', row: 16, data: {}}).duration;
}

// model curve p = 1..12 on one node (p = 1 is the sequential program), CUDA, ideal T1/p, and the measured points
export function procSeries(run) {
  const base = baseOf(run);
  const att = base.scenario === 'attack';
  const key = att ? `ps|a|${base.abits}|${base.seed}` : `ps|b|${base.bits}|${base.blocks}`;
  return cached(key, () => {
    const model = [];
    for (let p = 1; p <= P_MAX; p++) model.push({x: p, y: runTime(base, p === 1 ? 'seq' : 'mpi', p)});
    const t1 = model[0].y;
    const same = (d) => d.s === base.scenario && (att ? d.abits === base.abits && base.seed === 1 : d.bits === base.bits && d.blocks === base.blocks);
    const meas = BENCH.filter(same);
    const cm = meas.find((d) => d.impl === 'cuda');
    return {
      base, model, t1,
      ideal: model.map((d) => ({x: d.x, y: t1 / d.x})),
      cuda: runTime(base, 'cuda', 1),
      measured: meas.filter((d) => d.impl !== 'cuda').map((d) => ({x: d.p, y: d.v, impl: d.impl})),
      cudaMeasured: cm ? cm.v : null,
      seedNote: att && base.seed !== 1,
    };
  });
}

// measured bulk runs as one-block costs: (enc + dec) / blocks
export function measuredPerBlock(impl, p) {
  return BENCH.filter((d) => d.s === 'bulk' && d.impl === impl && (impl !== 'mpi' || d.p === p) && (impl !== 'cuda' || d.blocks === N_BLOCKS))
    .map((d) => ({x: d.bits, y: d.v / d.blocks, n: d.blocks}));
}

// ------------------------------------------------------------------------------------------------ formatting
export function fmtT(s) {
  if (!isFinite(s)) return '–';
  if (s >= 1) return `${s.toFixed(s >= 10 ? 1 : 2)} s`;
  if (s >= 1e-3) return `${+(s * 1e3).toPrecision(3)} ms`;
  if (s >= 1e-6) return `${+(s * 1e6).toPrecision(3)} µs`;
  return `${+(s * 1e9).toPrecision(3)} ns`;
}
const tickT = (s) => (s >= 1 ? `${+s.toPrecision(2)} s` : s >= 1e-3 ? `${+(s * 1e3).toPrecision(2)} ms` : s >= 1e-6 ? `${+(s * 1e6).toPrecision(2)} µs` : `${+(s * 1e9).toPrecision(2)} ns`);

const C = {seq: '#4b5363', mpi: '#ff6a1a', cuda: '#2f7bff', ink2: '#4b5363', ink3: '#8a92a0', grid: 'rgba(20,24,33,0.07)', band: 'rgba(227,160,8,0.10)'};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function logTicks(y0, y1) {
  const out = [];
  const d0 = Math.floor(Math.log10(y0)), d1 = Math.ceil(Math.log10(y1));
  const mult = d1 - d0 <= 2 ? [1, 2, 5] : [1];
  for (let d = d0; d <= d1; d++) for (const m of mult) { const v = m * 10 ** d; if (v >= y0 && v <= y1) out.push(v); }
  return d1 - d0 > 5 ? out.filter((v, i) => i % 2 === 0) : out;
}

// one chart as an SVG string. o: {x0, x1, xlog, xticks, xfmt, y0, y1, series, hlines, dots, bands, vlines, notes}
function chartSVG(W, H, o) {
  const m = {l: 44, r: 78, t: 8, b: 17};
  const pw = Math.max(40, W - m.l - m.r), ph = Math.max(30, H - m.t - m.b);
  const X = o.xlog ? (v) => m.l + (Math.log(v / o.x0) / Math.log(o.x1 / o.x0)) * pw : (v) => m.l + ((v - o.x0) / (o.x1 - o.x0)) * pw;
  const Y = (v) => m.t + ph - (Math.log(v / o.y0) / Math.log(o.y1 / o.y0)) * ph;
  const f = (v) => v.toFixed(1);
  const s = [];
  s.push(`<svg class="cx-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || '')}">`);
  for (const b of o.bands || []) {
    const xa = X(b.x0), xb = X(b.x1);
    s.push(`<rect x="${f(xa)}" y="${m.t}" width="${f(xb - xa)}" height="${ph}" fill="${C.band}"/>`);
    s.push(`<text class="cx-bl" x="${f(xb - 3)}" y="${m.t + 9}" text-anchor="end">${esc(b.label)}</text>`);
  }
  for (const v of logTicks(o.y0, o.y1)) {
    const y = Y(v);
    s.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(y)}" y2="${f(y)}" stroke="${C.grid}"/>`);
    s.push(`<text class="cx-tk" x="${m.l - 4}" y="${f(y + 3)}" text-anchor="end">${tickT(v)}</text>`);
  }
  o.xticks.forEach((v, i) => {
    const x = X(v);
    s.push(`<line x1="${f(x)}" x2="${f(x)}" y1="${m.t + ph}" y2="${m.t + ph + 3}" stroke="${C.ink3}"/>`);
    s.push(`<text class="cx-tk" x="${f(x)}" y="${m.t + ph + 13}" text-anchor="${i === o.xticks.length - 1 ? 'end' : 'middle'}">${o.xfmt(v, i === o.xticks.length - 1)}</text>`);
  });
  s.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${m.t + ph}" y2="${m.t + ph}" stroke="rgba(20,24,33,0.25)"/>`);
  for (const v of o.vlines || []) {
    s.push(`<line x1="${f(X(v.x))}" x2="${f(X(v.x))}" y1="${m.t}" y2="${m.t + ph}" stroke="${v.color}" stroke-width="1" stroke-dasharray="2 3"/>`);
  }
  const labels = [];
  for (const h of o.hlines || []) {
    const y = Y(h.y);
    s.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(y)}" y2="${f(y)}" stroke="${h.color}" stroke-width="2" stroke-dasharray="${h.dash || ''}"><title>${esc(h.tip)}</title></line>`);
    labels.push({y, text: h.label, color: h.color});
  }
  for (const se of o.series) {
    const d = se.pts.map((p, i) => `${i ? 'L' : 'M'}${f(X(p.x))} ${f(Y(p.y))}`).join('');
    s.push(`<path d="${d}" fill="none" stroke="${se.color}" stroke-width="${se.w || 2}" stroke-linejoin="round" stroke-linecap="round"${se.dash ? ` stroke-dasharray="${se.dash}"` : ''}/>`);
    if (se.tip) for (const p of se.pts) s.push(`<circle cx="${f(X(p.x))}" cy="${f(Y(p.y))}" r="7" fill="transparent"><title>${esc(se.tip(p))}</title></circle>`);
    if (se.label) { const p = se.pts[se.pts.length - 1]; labels.push({y: Y(p.y), text: se.label, color: se.color, dash: se.dash}); }
  }
  for (const d of o.dots || []) {
    const cx = f(X(d.x)), cy = f(Y(d.y));
    s.push(`<circle cx="${cx}" cy="${cy}" r="4.2" fill="${d.hollow ? '#fff' : d.color}" stroke="#fff" stroke-width="2"/>`);
    s.push(`<circle cx="${cx}" cy="${cy}" r="4" fill="${d.hollow ? '#fff' : d.color}" stroke="${d.color}" stroke-width="1.5"><title>${esc(d.tip)}</title></circle>`);
  }
  // direct labels in the right margin, pushed apart so they never overlap
  labels.sort((a, b) => a.y - b.y);
  for (let i = 0; i < labels.length; i++) labels[i].ly = Math.max(m.t + 4, i ? labels[i - 1].ly + 11 : -1e9, Math.min(labels[i].y, m.t + ph));
  for (let i = labels.length - 1; i >= 0; i--) labels[i].ly = Math.min(labels[i].ly, i < labels.length - 1 ? labels[i + 1].ly - 11 : m.t + ph);
  for (const l of labels) {
    const x = m.l + pw + 4;
    s.push(`<line x1="${x}" x2="${x + 9}" y1="${f(l.ly)}" y2="${f(l.ly)}" stroke="${l.color}" stroke-width="2"${l.dash ? ` stroke-dasharray="3 2"` : ''}/>`);
    s.push(`<text class="cx-dl" x="${x + 12}" y="${f(l.ly + 3.5)}">${esc(l.text)}</text>`);
  }
  for (const n of o.notes || []) s.push(`<text class="${n.cls || 'cx-nt'}" x="${f(m.l + n.x)}" y="${f(m.t + n.y)}">${n.html}</text>`);
  s.push('</svg>');
  return s.join('');
}

const rangeOf = (vals, pad = 1.35) => {
  const v = vals.filter((x) => x > 0 && isFinite(x));
  return [Math.min(...v) / pad, Math.max(...v) * pad];
};

// ------------------------------------------------------------------------------------------------ chart specs
function keySpec(run) {
  const pm = run.impl === 'mpi' && run.p > 1 ? run.p : 8;
  const topo = run.impl === 'mpi' ? run.topo : 'single';
  const seq = keySizeSeries('seq'), mpi = keySizeSeries('mpi', pm, topo), cuda = keySizeSeries('cuda');
  const slope = fitSlope(seq), slopeG = fitSlope(cuda), slopeM = fitSlope(mpi);
  const mS = measuredPerBlock('seq'), mM = topo === 'single' ? measuredPerBlock('mpi', pm) : [], mC = measuredPerBlock('cuda');
  const [y0, y1] = rangeOf([...seq, ...mpi, ...cuda, ...mS, ...mM, ...mC].map((d) => d.y));
  const tip = (who) => (p) => tr(`${who} · ${p.x} bits: ${fmtT(p.y)} per block (model, decrypt)`, `${who} · ${p.x} bits : ${fmtT(p.y)} par bloc (modèle, déchiffrement)`);
  const mtip = (who) => (d) => tr(`${who} measured · ${d.x} bits: ${fmtT(d.y)} per block ((enc+dec) / ${d.n} blocks)`, `${who} mesuré · ${d.x} bits : ${fmtT(d.y)} par bloc ((chiffr.+déchiffr.) / ${d.n} blocs)`);
  const mpiName = `MPI p=${pm}${topo === 'cluster' ? tr(' ·4 nodes', ' ·4 nœuds') : ''}`;
  return {
    slope, slopeG, slopeM, pm, mpiName,
    o: {
      aria: tr('one block exponentiation time against key size, log-log', "temps d'exponentiation d'un bloc selon la taille de clé, log-log"),
      x0: 256, x1: 2048, xlog: true, xticks: [256, 512, 1024, 2048], xfmt: (v, last) => (last ? `${v} bits` : String(v)),
      y0, y1,
      vlines: [{x: Math.min(2048, Math.max(256, run.bits)), color: 'rgba(20,24,33,0.35)'}],
      series: [
        {pts: seq, color: C.seq, label: tr('seq 1 core', 'séq. 1 cœur'), tip: tip(tr('seq', 'séq.'))},
        {pts: mpi, color: C.mpi, label: mpiName, tip: tip(mpiName)},
        {pts: cuda, color: C.cuda, label: 'CUDA T4', tip: tip('CUDA T4 (N = 1024)')},
      ],
      dots: [
        ...mS.map((d) => ({...d, color: C.seq, tip: mtip(tr('seq', 'séq.'))(d)})),
        ...mM.map((d) => ({...d, color: C.mpi, tip: mtip(mpiName)(d)})),
        ...mC.map((d) => ({...d, color: C.cuda, tip: mtip('CUDA T4')(d)})),
      ],
      notes: [{x: 6, y: 11, cls: 'cx-nt', html: tr(`seq slope ≈ <tspan class="cx-em">${slope.toFixed(2)}</tspan> → Θ(k³)`, `pente séq. ≈ <tspan class="cx-em">${slope.toFixed(2)}</tspan> → Θ(k³)`)}, {x: 6, y: 23, cls: 'cx-nt cx-sm', html: `MPI ${slopeM.toFixed(2)} · T4 ${slopeG.toFixed(2)}`}],
    },
  };
}

function procSpec(run) {
  const P = procSeries(run);
  const att = P.base.scenario === 'attack';
  const vals = [...P.model, ...P.ideal, ...P.measured].map((d) => d.y).concat([P.cuda, P.cudaMeasured || P.cuda]);
  const [y0, y1] = rangeOf(vals);
  const cur = Math.min(P_MAX, Math.max(1, run.p || 1));
  const dots = P.measured.map((d) => ({...d, color: d.impl === 'seq' ? C.seq : C.mpi,
    tip: tr(`${d.impl === 'seq' ? 'seq' : `MPI p=${d.x}`} measured: ${fmtT(d.y)} (speedup ×${(P.t1 / d.y).toFixed(2)} vs model T1)`, `${d.impl === 'seq' ? 'séq.' : `MPI p=${d.x}`} mesuré : ${fmtT(d.y)} (accélération ×${(P.t1 / d.y).toFixed(2)} par rapport à T1 du modèle)`)}));
  if (P.cudaMeasured) dots.push({x: P_MAX, y: P.cudaMeasured, color: C.cuda, hollow: true, tip: tr(`CUDA T4 measured: ${fmtT(P.cudaMeasured)}`, `CUDA T4 mesuré : ${fmtT(P.cudaMeasured)}`)});
  return {
    P, att, cur,
    o: {
      aria: tr('run time against number of MPI processes, log time axis', "temps d'exécution selon le nombre de processus MPI, axe des temps logarithmique"),
      x0: 0.6, x1: P_MAX + 0.4, xlog: false, xticks: [1, 2, 4, 6, 8, 10, 12], xfmt: (v, last) => (last ? `p=${v}` : String(v)),
      y0, y1,
      bands: [{x0: 8.5, x1: P_MAX + 0.4, label: tr('E-cores ×0.62', 'cœurs E ×0.62')}],
      vlines: run.impl === 'mpi' ? [{x: cur, color: C.mpi}] : [],
      hlines: [{y: P.cuda, color: C.cuda, label: 'CUDA T4', dash: '', tip: tr(`CUDA T4 (model): ${fmtT(P.cuda)}`, `CUDA T4 (modèle) : ${fmtT(P.cuda)}`)}],
      series: [
        {pts: P.ideal, color: C.ink3, dash: '4 3', w: 1.5, label: tr('ideal T₁/p', 'idéal T₁/p'), tip: (p) => tr(`ideal p=${p.x}: ${fmtT(p.y)}`, `idéal p=${p.x} : ${fmtT(p.y)}`)},
        {pts: P.model, color: C.mpi, label: tr('MPI model', 'modèle MPI'), tip: (p) => tr(`${p.x === 1 ? 'seq' : `MPI p=${p.x}`} (model): ${fmtT(p.y)} · speedup ×${(P.t1 / p.y).toFixed(2)} · efficiency ${Math.round((100 * P.t1) / p.y / p.x)}%`, `${p.x === 1 ? 'séq.' : `MPI p=${p.x}`} (modèle) : ${fmtT(p.y)} · accélération ×${(P.t1 / p.y).toFixed(2)} · efficacité ${Math.round((100 * P.t1) / p.y / p.x)} %`)},
      ],
      dots,
    },
  };
}

// ------------------------------------------------------------------------------------------------ table
const ROWS = [
  {id: 'keygen', part: tr('prime search', 'recherche de premiers'), sub: tr('keygen, k/2-bit p, q', 'keygen, p, q de k/2 bits'),
    seq: 'Θ(k⁴) = ~k cand. × Θ(k³)', mpi: tr('Θ(k⁴)/(p−1) · master/worker rows', 'Θ(k⁴)/(p−1) · lignes maître/travailleurs'), cuda: tr('Θ(k⁴)/K · batches of K cand.', 'Θ(k⁴)/K · lots de K cand.')},
  {id: 'bulk', part: tr('encrypt / decrypt', 'chiffrer / déchiffrer'), sub: tr('N blocks of k bits', 'N blocs de k bits'),
    seq: 'N·Θ(k³)', mpi: tr('N·Θ(k³)/p + O(N·k) comm', 'N·Θ(k³)/p + O(N·k) comm.'), cuda: 'N·Θ(k³)/min(N, T)'},
  {id: 'attack', part: tr('factor m', 'factoriser m'), sub: tr('trial division, k-bit m', 'divisions successives, m de k bits'),
    seq: 'Θ(2^(k/2))', mpi: tr('Θ(2^(k/2))/p + 1 Allreduce/round', 'Θ(2^(k/2))/p + 1 Allreduce/tour'), cuda: tr('Θ(2^(k/2))/threads · 2¹⁸/launch', 'Θ(2^(k/2))/threads · 2¹⁸/lancement')},
];
const rowOf = (s) => (s === 'keygen' ? 'keygen' : s === 'attack' ? 'attack' : 'bulk');

// ------------------------------------------------------------------------------------------------ mount
const CSS = `
.cx-root { height: 100%; box-sizing: border-box; display: flex; gap: 14px; padding: 7px 12px 6px; overflow: auto; font: 11.5px/1.35 Inter, system-ui, sans-serif; color: var(--ink, #141821); scrollbar-width: thin; }
.cx-b { flex: 1 1 0; min-width: 330px; display: flex; flex-direction: column; min-height: 150px; }
.cx-b.cx-k { flex: 0.9 1 0; }
.cx-b.cx-p { flex: 1.15 1 0; }
.cx-b.cx-t { flex: 1.45 1 0; min-width: 470px; }
.cx-hd { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 2px; }
.cx-hd h5 { margin: 0; font-size: 12px; font-weight: 700; letter-spacing: -0.005em; white-space: nowrap; }
.cx-hd p { margin: 0; font-size: 10.5px; color: var(--ink3, #8a92a0); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1; }
.cx-hd b { color: var(--ink2, #4b5363); font-weight: 600; }
.cx-plot { flex: 1; min-height: 0; position: relative; }
.cx-svg { display: block; position: absolute; inset: 0; overflow: visible; }
.cx-svg text { font-family: Inter, system-ui, sans-serif; }
.cx-tk { font: 9.5px 'JetBrains Mono', monospace !important; fill: var(--ink3, #8a92a0); }
.cx-dl { font-size: 10px; fill: var(--ink2, #4b5363); font-weight: 600; }
.cx-bl { font-size: 9.5px; fill: #9a6a00; font-weight: 600; }
.cx-nt { font-size: 10.5px; fill: var(--ink2, #4b5363); }
.cx-sm { font-size: 9.5px; fill: var(--ink3, #8a92a0); }
.cx-em { font-weight: 700; fill: var(--ink, #141821); font-family: 'JetBrains Mono', monospace; }
.cx-mk { display: inline-block; vertical-align: middle; margin: 0 2px 0 6px; }
.cx-tb { border-collapse: collapse; width: 100%; font-size: 10.5px; }
.cx-tb th { text-align: left; font-weight: 600; font-size: 10px; color: var(--ink2, #4b5363); border-bottom: 1px solid var(--line, rgba(20,24,33,0.09)); padding: 2px 6px; white-space: nowrap; }
.cx-tb td { padding: 2px 6px; border-bottom: 1px solid var(--line, rgba(20,24,33,0.09)); vertical-align: top; font-family: 'JetBrains Mono', monospace; font-size: 10px; color: var(--ink, #141821); }
.cx-tb td:first-child { font-family: Inter, system-ui, sans-serif; font-size: 11px; font-weight: 600; white-space: nowrap; }
.cx-tb td:first-child i { display: block; font-style: normal; font-weight: 400; font-size: 9.5px; color: var(--ink3, #8a92a0); }
.cx-tb tr.cx-on td { background: rgba(255,106,26,0.07); }
.cx-tb tr.cx-on td:first-child { box-shadow: inset 2px 0 0 var(--acc, #ff6a1a); }
.cx-live { margin-top: 4px; font-size: 10.5px; line-height: 1.3; color: var(--ink2, #4b5363); }
.cx-live b { font-family: 'JetBrains Mono', monospace; color: var(--ink, #141821); }
`;

const mark = (color, kind) => (kind === 'dot'
  ? `<svg class="cx-mk" width="9" height="9"><circle cx="4.5" cy="4.5" r="3.5" fill="${color}"/></svg>`
  : `<svg class="cx-mk" width="14" height="6"><line x1="0" x2="14" y1="3" y2="3" stroke="${color}" stroke-width="2"${kind === 'dash' ? ' stroke-dasharray="3 2"' : ''}/></svg>`);

export function mountComplexity(el) {
  if (!document.getElementById('cx-style')) {
    const st = document.createElement('style');
    st.id = 'cx-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  el.innerHTML = `
    <div class="cx-root">
      <section class="cx-b cx-k"><div class="cx-hd"><h5>${tr('Time vs key size', 'Temps selon la taille de clé')}</h5><p data-k="h1"></p></div><div class="cx-plot" data-k="c1"></div></section>
      <section class="cx-b cx-p"><div class="cx-hd"><h5>${tr('Time vs processes', 'Temps selon le nombre de processus')}</h5><p data-k="h2"></p></div><div class="cx-plot" data-k="c2"></div></section>
      <section class="cx-b cx-t"><div class="cx-hd"><h5>${tr('Θ per part', 'Θ par partie')}</h5><p>${tr('k = key bits, N = blocks, p = ranks', 'k = bits de clé, N = blocs, p = rangs')}</p></div>
        <table class="cx-tb"><thead><tr><th></th><th>${tr('sequential', 'séquentiel')}</th><th>MPI</th><th>CUDA</th></tr></thead><tbody data-k="tb"></tbody></table>
        <div class="cx-live" data-k="live"></div></section>
    </div>`;
  const q = (k) => el.querySelector(`[data-k="${k}"]`);
  const c1 = q('c1'), c2 = q('c2');
  let spec1 = null, spec2 = null, key1 = '', key2 = '', key3 = '';

  const draw = (box, spec) => {
    if (!spec) return;
    const W = Math.floor(box.clientWidth), H = Math.floor(box.clientHeight);
    if (W < 60 || H < 40) return; // hidden tab: the ResizeObserver draws when it is shown
    if (box._wh === `${W}x${H}` && box._spec === spec) return;
    box._wh = `${W}x${H}`;
    box._spec = spec;
    box.innerHTML = chartSVG(W, H, spec.o);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => { draw(c1, spec1); draw(c2, spec2); });
    ro.observe(c1);
    ro.observe(c2);
  }

  function update(run) {
    if (!run) return;
    // chart 1 depends on the MPI p / topology only
    const k1 = `${run.impl}|${run.impl === 'mpi' ? run.p : 0}|${run.impl === 'mpi' ? run.topo : ''}|${run.bits}`;
    if (k1 !== key1) {
      key1 = k1;
      spec1 = keySpec(run);
      q('h1').innerHTML = tr(`per block: model tDec/${N_BLOCKS} ${mark(C.seq, 'dot')}measured (enc+dec)/N`, `par bloc : modèle tDec/${N_BLOCKS} ${mark(C.seq, 'dot')}mesuré (chiffr.+déchiffr.)/N`);
      draw(c1, spec1);
    }
    const b = baseOf(run);
    const k2 = `${b.scenario}|${b.bits}|${b.blocks}|${b.abits}|${b.seed}|${run.impl}|${run.p}`;
    if (k2 !== key2) {
      key2 = k2;
      spec2 = procSpec(run);
      const P = spec2.P;
      const what = spec2.att ? tr(`factor ${b.abits}-bit m`, `factoriser m de ${b.abits} bits`) : `${run.scenario !== 'bulk' ? `${run.scenario === 'custom' ? tr('custom', 'perso') : run.scenario} → ` : ''}${tr('bulk', 'blocs')} ${b.bits} b × ${b.blocks}`;
      const at = P.model[spec2.cur - 1];
      const curTxt = run.impl === 'mpi' ? ` · p=${spec2.cur}: <b>${fmtT(at.y)}</b> ×${(P.t1 / at.y).toFixed(2)} ${Math.round((100 * P.t1) / at.y / spec2.cur)}%` : '';
      const noMeas = !P.measured.length ? (P.seedNote ? tr(' · measured at seed 1 only', ' · mesuré avec la graine 1 seulement') : tr(' · no measured run here', ' · aucune mesure pour ce cas')) : '';
      q('h2').innerHTML = tr(`1 node · ${what}${curTxt}${noMeas} ${mark(C.mpi, 'dot')}measured`, `1 nœud · ${what}${curTxt}${noMeas} ${mark(C.mpi, 'dot')}mesuré`);
      draw(c2, spec2);
    }
    const k3 = `${rowOf(run.scenario)}|${run.bits}|${run.blocks}`;
    if (k3 !== key3) {
      key3 = k3;
      const T = Math.round(gpuCap(run.bits));
      q('tb').innerHTML = ROWS.map((r) => `<tr class="${r.id === rowOf(run.scenario) ? 'cx-on' : ''}"><td>${r.part}<i>${r.sub}</i></td><td>${r.seq}</td><td>${r.mpi}</td><td>${
        r.id === 'bulk' ? `N·Θ(k³)/min(N, T≈${T})` : r.cuda}</td></tr>`).join('');
      const d = doublingRatio(run.bits);
      q('live').innerHTML = tr(`at <b>${run.bits}</b> bits: doubling k multiplies one exponentiation by <b>×${d.cpu.toFixed(2)}</b> on a P-core, <b>×${d.gpu.toFixed(2)}</b> on a T4 thread${d.extrapolated ? ' (extrapolated)' : ''} · Θ(k³) predicts ×8`,
        `à <b>${run.bits}</b> bits : doubler k multiplie le temps d'une exponentiation par <b>×${d.cpu.toFixed(2)}</b> sur un cœur P, <b>×${d.gpu.toFixed(2)}</b> sur un thread du T4${d.extrapolated ? ' (extrapolé)' : ''} · Θ(k³) prévoit ×8`);
    }
  }
  return {update};
}
