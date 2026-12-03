// main.js -- RSA Parallel Machine Lab: wires the 3D bench (scene.js), the schedule of a run (model.js) and the
// real RSA numbers (rsa.js) to the control panels. One run = one schedule; playback reads it at time t, so pausing,
// scrubbing the timeline and changing the speed never change what the machines did.
import * as R from './rsa.js';
import {buildSchedule, compareRuns, MEASURED, LINKS} from './model.js';
import {createScene, COL} from './scene.js';
import {BENCH} from './bench.js';
import {mountComplexity} from './complexity.js';
import {mountExpmod} from './expmod.js';

document.title = 'RSA Parallel Machine Lab';
const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

// ------------------------------------------------------------------------------------------------ layout
const app = document.getElementById('app');
app.innerHTML = `
<canvas id="gl"></canvas>
<div id="lblhost"></div>
<header class="top">
  <div class="brand"><div class="logo"><span></span><span></span><span></span><span></span></div>
    <div><b>RSA Parallel Machine Lab <span class="sig" title="made by DAG">by DAG</span></b><i>RSA keys, encryption and the attack · MPI cluster & CUDA GPU · live simulator</i></div></div>
  <nav class="scen" id="scen"></nav>
  <div class="transport">
    <button id="run" class="primary" title="Run (space)">▶ Run</button>
    <button id="pause" title="Pause (space)">❚❚</button>
    <button id="reset" title="Reset (R)">⟲</button>
    <select id="speed" title="playback speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
    <button id="panels" title="hide / show the panels (H)">Panels</button>
    <button id="tour" title="guided tour">Tour</button>
    <button id="helpBtn" class="ic" title="Learn the basics · controls (?)">?</button>
  </div>
</header>
<aside class="panel left" id="left"></aside>
<aside class="panel right" id="right"></aside>
<nav class="views" id="views"></nav>
<section class="dock" id="dock">
  <div class="tabs"><button data-tab="tl" class="on">Timeline</button><button data-tab="log">MPI / CUDA calls</button><button data-tab="bench">Measured benchmarks</button><button data-tab="cx">Complexity</button><button data-tab="em">expmod step by step</button>
    <div class="legend"><i style="--c:#ff6a1a"></i>compute<i style="--c:#17c27a"></i>found<i style="--c:#e3a008"></i>busy-wait (MPI)<i style="--c:#2f7bff"></i>message / copy<i style="--c:#8d96a6"></i>blocked</div></div>
  <div class="pane on" data-pane="tl"><canvas id="tl"></canvas></div>
  <div class="pane" data-pane="log"><div id="log"></div></div>
  <div class="pane" data-pane="bench"><div id="bench"></div></div>
  <div class="pane" data-pane="cx"><div id="cx" class="scrollpane"></div></div>
  <div class="pane" data-pane="em"><div id="em" class="scrollpane"></div></div>
</section>
<div class="toast" id="toast" hidden></div>
<div class="busy" id="busy" hidden><div class="spin"></div><span>computing the actual primes…</span></div>
<div class="caption" id="caption" hidden></div>
<div class="narr" id="narr"><div class="nk" id="narrK"></div><div class="nt" id="narrT"></div><div class="nd" id="narrD"></div><button class="nx" id="narrX" title="Hide (it comes back at the next run)">×</button></div>
<div class="modal" id="help"><div class="mbox">
  <h2>Learn the basics</h2>
  <div class="basics">
    <div><b>RSA in one line</b><span>Anyone can lock with the public key (m, r); only the owner of the private key (m, s) can unlock: C = B<sup>r</sup> mod m, then B = C<sup>s</sup> mod m.</span></div>
    <div><b>The keys</b><span>Two primes p and q give m = p·q and φ(m) = (p − 1)(q − 1). r must have no common factor with φ; s is its inverse modulo φ (r·s ≡ 1), found with the extended Euclid algorithm.</span></div>
    <div><b>Square and multiply</b><span>B<sup>r</sup> mod m is never computed in full: the exponent is read bit by bit, squaring at each bit and multiplying when the bit is 1, always reducing modulo m (Montgomery form in the C code).</span></div>
    <div><b>Finding the primes</b><span>Start from a random odd number and test start, start + 2, … : a sieve by the small primes removes most candidates, Miller–Rabin (20 bases) checks the rest.</span></div>
    <div><b>MPI</b><span>Separate processes that only share data by messages. Key generation: rank 0 is a master that hands out rows of candidates. Many blocks: MPI_Scatterv shares them out, MPI_Gatherv brings the results back.</span></div>
    <div><b>CUDA</b><span>The GPU runs one thread per block (or per candidate, per divisor): thousands at once, which pays only when there is enough independent work.</span></div>
    <div><b>The attack</b><span>Knowing p from m breaks the key. Trial division tries d = 3, 5, 7, … up to √m: each extra bit of m multiplies the work by √2, so a real 2048-bit key is out of reach.</span></div>
  </div>
  <h2 class="ctl">Controls</h2>
  <div class="keys"><div><kbd>Space</kbd>run / pause</div><div><kbd>R</kbd>reset</div><div><kbd>1 – 9</kbd>camera views</div><div><kbd>H</kbd>hide the panels</div><div><kbd>X</kbd>x-ray</div><div><kbd>Drag · wheel</kbd>orbit · zoom</div><div><kbd>Click a ⏻ or a plug</kbd>power a machine off, pull a cable: the job aborts like a real one</div></div>
  <p class="sigline">RSA Parallel Machine Lab · by DAG</p>
  <button class="mclose" id="helpClose">Close</button>
</div></div>
`;

const canvas = $('#gl');
const S3 = createScene(canvas, $('#lblhost'));

// ------------------------------------------------------------------------------------------------ state
const SCEN = [
  {id: 'alice', name: 'Alice & Bob', sub: 'course p.1 · m = 5141'},
  {id: 'hello', name: "'HELLO'", sub: 'Exercise 1 · m = 1073'},
  {id: 'keygen', name: 'Key generation', sub: 'prime search'},
  {id: 'bulk', name: 'Encrypt / decrypt', sub: 'many blocks'},
  {id: 'attack', name: 'Attack', sub: 'factor m'},
];
const st = {
  scenario: 'keygen', impl: 'mpi', p: 8, topo: 'single', bits: 1024, seed: 1, row: 16, blocks: 1024, abits: 52,
  S: null, t: 0, playing: false, speed: 1, aborted: null, boot: {}, cache: new Map(), labels: true, quality: 2,
  custom: {p: '29', q: '37', r: '71', text: 'HELLO'},
};
let autoPlay = false;   // a change made in the console runs at once (the tour starts its runs itself)
const hw = {power: {node0: true, node1: false, node2: false, node3: false, switch: false, gpu: true}, links: [true, true, true, true], xray: false};
S3.setHardware(hw);

// ------------------------------------------------------------------------------------------------ left panel
const seg = (name, opts, get, set) => {
  const row = h('div', {class: 'seg'});
  for (const [v, l] of opts) {
    const b = h('button', {onclick: () => { set(v); autoPlay = true; refresh(); }}, l);
    b.dataset.v = v;
    row.append(b);
  }
  row._sync = () => row.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(get()) === b.dataset.v));
  return h('div', {class: 'field'}, h('label', {}, name), row);
};
const slider = (name, min, max, step, get, set, fmt = (v) => v) => {
  const val = h('span', {class: 'val'});
  const inp = h('input', {type: 'range', min, max, step});
  inp.addEventListener('input', () => { set(Number(inp.value)); val.textContent = fmt(get()); refresh(false); });
  inp.addEventListener('change', () => { autoPlay = true; refresh(); });
  const f = h('div', {class: 'field'}, h('label', {}, name, val), inp);
  f._sync = () => { inp.value = get(); val.textContent = fmt(get()); };
  return f;
};
const pick = (name, opts, get, set) => {
  const s = h('select', {onchange: (e) => { set(Number(e.target.value)); autoPlay = true; refresh(); }}, ...opts.map(([v, l]) => h('option', {value: v}, l)));
  const f = h('div', {class: 'field'}, h('label', {}, name), s);
  f._sync = () => (s.value = get());
  return f;
};
const toggle = (name, get, set, cls = '') => {
  const t = h('button', {class: `tog ${cls}`, onclick: () => { set(!get()); refresh(false); }}, h('span', {class: 'knob'}), h('span', {class: 'tl'}, name));
  t._sync = () => t.classList.toggle('on', !!get());
  return t;
};

const F = {
  impl: seg('Implementation', [['seq', 'Sequential'], ['mpi', 'MPI'], ['cuda', 'CUDA']], () => st.impl, (v) => (st.impl = v)),
  topo: seg('Topology', [['single', '1 node · shared mem'], ['cluster', '4 nodes · 10 GbE']], () => st.topo, (v) => {
    st.topo = v;
    if (v === 'cluster') { st.p = Math.max(st.p, 4); }
    if (v === 'single' && st.p > 12) st.p = 12;
  }),
  p: slider('MPI processes  (mpirun -np)', 1, 12, 1, () => st.p, (v) => (st.p = v)),
  bits: pick('Key size', [[256, '256 bits'], [512, '512 bits'], [1024, '1024 bits'], [2048, '2048 bits']], () => st.bits, (v) => (st.bits = v)),
  seed: slider('Seed  (-s)', 1, 8, 1, () => st.seed, (v) => (st.seed = v)),
  row: pick('Row size  (RSA_ROW)', [[1, '1'], [2, '2'], [4, '4'], [8, '8'], [16, '16 (default)'], [32, '32'], [64, '64']], () => st.row, (v) => (st.row = v)),
  blocks: pick('Blocks  (-n)', [[16, '16'], [128, '128'], [1024, '1024'], [4096, '4096'], [16384, '16384']], () => st.blocks, (v) => (st.blocks = v)),
  abits: slider('Modulus m to factor  (-b)', 32, 62, 2, () => st.abits, (v) => (st.abits = v), (v) => `${v} bits`),
};
const cmd = h('div', {class: 'cmd'});
const hwBox = h('div', {class: 'hw'});
const HW = [
  ['node0', 'node-0 · M4 Pro (measured)'], ['node1', 'node-1'], ['node2', 'node-2'], ['node3', 'node-3'],
  ['switch', '10 GbE switch'], ['gpu', 'GPU node · Tesla T4'],
].map(([id, name]) => toggle(name, () => hw.power[id], (v) => setPower(id, v), 'pw'));
const LK = [0, 1, 2, 3].map((i) => toggle(`cable node-${i} ⇄ port ${i + 1}`, () => hw.links[i], (v) => setLink(i, v), 'lk'));
const XR = toggle('X-ray (see inside)', () => hw.xray, (v) => { hw.xray = v; S3.setHardware({xray: v}); });
const LB = toggle('3D labels', () => st.labels, (v) => { st.labels = v; $('#lblhost').hidden = !v; });
hwBox.append(h('h4', {}, 'Power'), ...HW, h('h4', {}, 'Cluster cables'), ...LK, h('h4', {}, 'View'), XR, LB,
  pick('Render quality', [[1, 'balanced · 1×'], [1.5, 'high · 1.5×'], [2, 'HD · 2×']], () => st.quality, (v) => { st.quality = v; S3.renderer.setPixelRatio(Math.min(v, Math.max(1, devicePixelRatio))); onResize(); }));
// ---- the console: guided scenarios, or my own setup in numbered steps
const cardsOf = (opts, get, set, cls = '') => {
  const el = h('div', {class: `cards ${cls}`});
  for (const [v, title, sub] of opts) {
    const b = h('button', {class: 'card', type: 'button', onclick: () => { set(v); }}, h('b', {}, title), h('small', {}, sub));
    b.dataset.v = v;
    el.append(b);
  }
  el._sync = () => el.querySelectorAll('.card').forEach((b) => b.classList.toggle('sel', String(get()) === b.dataset.v));
  return el;
};
const stepBox = (n, title, hint, ...kids) => h('section', {class: 'step'}, h('h3', {}, h('i', {class: 'num'}, String(n)), title), hint ? h('p', {class: 'hint'}, hint) : null, ...kids);
const GUIDED = [
  {title: 'Alice & Bob (course, page 1)', short: "Bob encrypts 'JEVOUSAIME' with Alice's public key (5141, 7) · 4 MPI ranks", set: {scenario: 'alice', impl: 'mpi', p: 4, topo: 'single'}, view: 'die'},
  {title: "'HELLO' (Exercise 1)", short: 'p = 29, q = 37, r = 71: the key, then encrypt and decrypt, on one core', set: {scenario: 'hello', impl: 'seq'}, view: 'die'},
  {title: 'Key generation · 8 processes', short: 'The master hands out rows of 16 candidates; the workers sieve and run Miller–Rabin', set: {scenario: 'keygen', impl: 'mpi', p: 8, topo: 'single', bits: 1024, seed: 1, row: 16}, view: 'die'},
  {title: 'Key generation · 12 processes', short: 'The 4 efficiency cores are slower: watch them finish last', set: {scenario: 'keygen', impl: 'mpi', p: 12, topo: 'single', bits: 1024, seed: 1, row: 16}, view: 'die'},
  {title: 'Many blocks on 8 processes', short: '1 024 blocks of 1 024 bits: Scatterv, decrypt, Gatherv', set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'single', bits: 1024, blocks: 1024}, view: 'die'},
  {title: 'The same on a 4-node cluster', short: 'Every message now crosses the 10 GbE switch (watch the port LEDs)', set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'cluster', bits: 2048, blocks: 128}, view: 'cluster'},
  {title: 'Many blocks on the GPU', short: '16 384 blocks of 512 bits: one CUDA thread per block', set: {scenario: 'bulk', impl: 'cuda', bits: 512, blocks: 16384}, view: 't4'},
  {title: 'The attack on 8 processes', short: 'Trial division of a 52-bit m, chunks of 65 536 divisors per rank', set: {scenario: 'attack', impl: 'mpi', p: 8, topo: 'single', abits: 52, seed: 1}, view: 'die'},
  {title: 'The attack on the GPU', short: 'A 62-bit m: one divisor per thread, 2²⁴ per launch', set: {scenario: 'attack', impl: 'cuda', abits: 62, seed: 1}, view: 'sm'},
];
let guidedOn = -1;
const guidedBtns = GUIDED.map((g, i) => h('button', {class: 'scb', type: 'button', onclick: () => runGuided(i)}, h('span', {class: 'n'}, String(i + 1)), h('span', {}, h('b', {}, g.title), h('small', {}, g.short))));
const tourB2 = h('button', {class: 'wide', type: 'button', onclick: () => { if (!tour) $('#tour').click(); }}, '▶  Play the auto tour (narrated)');
const guidedBox = h('div', {}, h('h3', {}, 'Scenarios'), h('p', {class: 'hint'}, 'Each scenario shows one idea. Click one: it loads and runs on its own.'), h('div', {class: 'scl'}, ...guidedBtns), tourB2);

// 1 · what to compute
const TASK = cardsOf([
  ['custom', 'My message, my key', 'Choose p, q, r and a message: see the key, the encryption and the decryption.'],
  ['keygen', 'Generate a key', 'Find two large primes p and q, then m, φ and s.'],
  ['bulk', 'Encrypt & decrypt many blocks', 'The heavy part: thousands of modular exponentiations.'],
  ['attack', 'Break a key (the attack)', 'Factor m by trial division to recover p, q and s.'],
], () => st.scenario, (v) => { st.scenario = v; autoPlay = true; refresh(); });
const inP = h('input', {class: 'num', value: '29', inputmode: 'numeric', 'aria-label': 'p'});
const inQ = h('input', {class: 'num', value: '37', inputmode: 'numeric', 'aria-label': 'q'});
const inR = h('input', {class: 'num', value: '71', inputmode: 'numeric', 'aria-label': 'r'});
const inM = h('input', {class: 'msg', value: 'HELLO', maxlength: '24', spellcheck: 'false', 'aria-label': 'message'});
const custErr = h('p', {class: 'err'});
const custInfo = h('p', {class: 'hint mono'});
function custPreview() {
  const err = R.checkCustom(inP.value, inQ.value, inR.value, inM.value);
  if (err) { custInfo.textContent = ''; return err; }
  const P = BigInt(inP.value), Q = BigInt(inQ.value), m = P * Q, phi = (P - 1n) * (Q - 1n);
  custInfo.textContent = `m = ${m} · φ(m) = ${phi} · blocks of ${String(m).length - 1} digits`;
  return null;
}
for (const i of [inP, inQ, inR, inM]) {
  i.addEventListener('input', () => { if (i === inM) inM.value = inM.value.toUpperCase(); custErr.textContent = custPreview() || ''; });
  i.addEventListener('keydown', (e) => e.key === 'Enter' && applyCust.click());
}
const applyCust = h('button', {class: 'go', type: 'button', onclick: () => {
  const err = custPreview();
  custErr.textContent = err || '';
  if (err) return;
  st.custom = {p: inP.value.trim(), q: inQ.value.trim(), r: inR.value.trim(), text: inM.value.trim().toUpperCase()};
  st.scenario = 'custom';
  stopTour();
  autoPlay = true;
  refresh();
}}, '▶  Encrypt my message and run');
const preset = (label, p, q, r, t) => h('button', {class: 'chip', type: 'button', onclick: () => { inP.value = p; inQ.value = q; inR.value = r; inM.value = t; custErr.textContent = custPreview() || ''; }}, label);
const custPane = h('div', {class: 'cpane'},
  h('div', {class: 'grid3'}, h('label', {}, 'p', inP), h('label', {}, 'q', inQ), h('label', {}, 'r', inR)),
  h('label', {class: 'ml'}, 'Message (A–Z, digits, spaces)', inM), custInfo, custErr,
  h('div', {class: 'chips'}, h('span', {class: 'hint'}, 'Examples:'), preset('Exercise 1', 29, 37, 71, 'HELLO'), preset('Bigger key', 1009, 1013, 65537, 'PARALLEL 2026')),
  applyCust);
const taskPane = h('div', {}, F.bits, F.seed, F.blocks, F.abits);

// 2 · which machine
const MACH = cardsOf([
  ['seq', 'Sequential · 1 core', 'One process does everything, one step after the other.'],
  ['mpi', 'MPI · up to 16 processes', 'Several processes share the work and exchange messages (one Mac, or 4 Macs on a switch).'],
  ['cuda', 'CUDA GPU · Tesla T4', 'Thousands of GPU threads: one per block, candidate or divisor.'],
], () => st.impl, (v) => { st.impl = v; autoPlay = true; refresh(); });
const seqNote = h('p', {class: 'hint'}, 'Nothing to tune: the reference program, run on one performance core.');
const cudaNote = h('p', {class: 'hint'}, 'Nothing to tune: the program runs on the Tesla T4 of Google Colab; the host CPU only copies and launches.');

// 4 · run
const runBig = h('button', {class: 'go big', type: 'button', onclick: () => { stopTour(); st.playing ? (st.playing = false) : play(); }}, '▶  Run');
const resetSmall = h('button', {class: 'wide', type: 'button', onclick: () => $('#reset').click()}, '⟲  Reset');

const modeSeg = h('div', {class: 'seg modes'},
  h('button', {type: 'button', 'data-m': 'guided', onclick: () => setConMode('guided')}, 'Guided scenarios'),
  h('button', {type: 'button', 'data-m': 'own', onclick: () => setConMode('own')}, 'My own setup'));
const ownBox = h('div', {},
  stepBox(1, 'What to compute', '', TASK, custPane, taskPane),
  stepBox(2, 'Which machine', '', MACH),
  stepBox(3, 'Its settings', '', seqNote, cudaNote, F.topo, F.p, F.row),
);
let conMode = 'guided';
function setConMode(v) {
  conMode = v;
  modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === v));
  guidedBox.hidden = v !== 'guided';
  ownBox.hidden = v !== 'own';
  if (v === 'own' && (st.scenario === 'hello' || st.scenario === 'alice')) {
    const C = st.scenario === 'hello' ? [29, 37, 71, 'HELLO'] : [53, 97, 7, 'JEVOUSAIME'];
    [inP.value, inQ.value, inR.value, inM.value] = C.map(String);
    custErr.textContent = custPreview() || '';
  }
}
$('#left').append(
  h('div', {class: 'modesec'}, modeSeg),
  guidedBox, ownBox,
  stepBox(4, 'Run', 'Watch the machines; the bar at the bottom says what happens, and explains the result at the end.', runBig, resetSmall),
  h('div', {class: 'field'}, h('label', {}, 'The same run in the terminal'), cmd),
  h('details', {class: 'more'}, h('summary', {}, 'Hardware & view'), hwBox),
);
setConMode('guided');
custErr.textContent = custPreview() || '';

// ------------------------------------------------------------------------------------------------ right panel
$('#right').innerHTML = `
  <h3>Telemetry</h3>
  <div class="clock"><div class="big" id="clk">0.000 ms</div><div class="sub" id="clk2"></div><div class="bar"><i id="prog"></i></div><div class="phase" id="phase">ready</div></div>
  <div class="lanes" id="lanes"></div>
  <div class="ctr" id="ctr"></div>
  <h3>Result <small>actual numbers</small></h3>
  <div class="res" id="res"></div>
  <h3>Same run on each implementation <small>model, s</small></h3>
  <div class="cmp" id="cmp"></div>`;

// views: inside views switch the x-ray on, outside views switch it off
const INSIDE = new Set(['die', 'server', 't4', 'gpudie', 'sm']);
function go(id, dur) {
  hw.xray = INSIDE.has(id);
  S3.setHardware({xray: hw.xray});
  S3.flyTo(id, dur);
  syncPanel();
}
const VIEWS = [['lab', 'Lab'], ['overview', 'Bench'], ['die', 'M4 Pro die'], ['cluster', 'Cluster'], ['switch', 'Switch'], ['server', 'GPU node'], ['t4', 'Tesla T4'], ['gpudie', 'TU104 die'], ['sm', 'SM lanes']];
VIEWS.forEach(([id, name], i) => $('#views').append(h('button', {title: `view ${i + 1}`, onclick: () => { stopTour(); go(id); }}, h('kbd', {}, String(i + 1)), name)));


// ------------------------------------------------------------------------------------------------ hardware
let toastT = 0;
function toast(msg, kind = 'err', ms = 6000) {
  const el = $('#toast');
  el.className = `toast ${kind}`;
  el.innerHTML = msg;
  el.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (el.hidden = true), ms);
}
function needs() {
  // what the current run depends on
  if (st.impl === 'cuda') return {power: ['gpu'], links: []};
  if (st.impl === 'seq' || st.topo === 'single') return {power: ['node0'], links: []};
  const used = Math.min(4, st.p);
  const nodes = [...Array(used).keys()];
  return {power: [...nodes.map((n) => `node${n}`), ...(used > 1 ? ['switch'] : [])], links: used > 1 ? nodes : []};
}
function ready(id) { return hw.power[id] && !(st.boot[id] > performance.now()); }
function setPower(id, v) {
  hw.power[id] = v;
  if (v) {
    st.boot[id] = performance.now() + 1600;
    toast(`${id === 'gpu' ? 'GPU node' : id === 'switch' ? 'switch' : id.replace('node', 'node-')} powering on…`, 'info', 1800);
  }
  S3.setHardware({power: hw.power});
  if (!v) checkFault(id === 'gpu' ? `GPU node powered off — <b>cudaErrorDevicesUnavailable</b>: the CUDA context is lost, the command exits.`
    : id === 'switch' ? `switch powered off — every inter-node TCP link drops. <b>Open MPI aborts the whole job</b> (MPI has no fault tolerance by default).`
      : `${id.replace('node', 'node-')} powered off — its ranks die. <b>prterun</b>: "a process exited unexpectedly", MPI_ABORT kills the other ranks.`, 'power', id);
}
function setLink(i, v) {
  hw.links[i] = v;
  S3.setHardware({links: hw.links});
  if (!v) checkFault(`cable of node-${i} unplugged — the ranks on node-${i} are unreachable; the next MPI call that needs them never completes, <b>Open MPI aborts the job</b>.`, 'link', i);
}
function checkFault(msg, kind, id) {
  if (!st.S || st.aborted) return;
  const n = needs();
  const hit = kind === 'power' ? n.power.includes(id) : n.links.includes(id);
  if (!hit) return;
  if (st.t > 0 && st.t < st.S.duration) {
    st.aborted = {t: st.t, msg};
    st.playing = false;
    toast(`<b>Job aborted at ${fmtT(st.t)}</b> — ${msg}`, 'err', 9000);
  }
}
function validate() {
  const n = needs();
  for (const id of n.power) {
    if (!hw.power[id]) {
      const nm = id === 'gpu' ? 'the GPU node' : id === 'switch' ? 'the 10 GbE switch' : id.replace('node', 'node-');
      return `${nm} is off. Switch it on (Hardware panel, or click its ⏻ button in 3D).`;
    }
    if (!ready(id)) return `${id.replace('node', 'node-')} is still booting…`;
  }
  for (const i of n.links) if (!hw.links[i]) return `the cable of node-${i} is unplugged: mpirun cannot start a daemon on it (“ssh: connect to host node-${i}: No route to host”).`;
  return null;
}

canvas.addEventListener('pointerdown', (e) => { st.downAt = [e.clientX, e.clientY]; stopTour(); });
canvas.addEventListener('pointerup', (e) => {
  if (!st.downAt || Math.hypot(e.clientX - st.downAt[0], e.clientY - st.downAt[1]) > 4) return;
  const tog = S3.pick(e);
  if (!tog) return;
  if (tog.kind === 'power') setPower(tog.id, !hw.power[tog.id]);
  else setLink(tog.id, !hw.links[tog.id]);
  syncPanel();
});
canvas.addEventListener('pointermove', (e) => S3.hover(e));
canvas.addEventListener('dblclick', (e) => S3.focusAt(e));
canvas.addEventListener('wheel', () => stopTour(), {passive: true});

// ------------------------------------------------------------------------------------------------ data + schedule
function dataFor(run) {
  const key = run.scenario === 'keygen' ? `k${run.bits}:${run.seed}` : run.scenario === 'attack' ? `a${run.abits}:${run.seed}` : run.scenario === 'custom' ? `c${JSON.stringify(st.custom)}` : run.scenario;
  if (st.cache.has(key)) return st.cache.get(key);
  let d;
  if (run.scenario === 'alice') d = {course: R.courseAlice()};
  else if (run.scenario === 'hello') d = {course: R.courseHello()};
  else if (run.scenario === 'custom') d = {course: R.courseCustom(st.custom.p, st.custom.q, st.custom.r, st.custom.text)};
  else if (run.scenario === 'keygen') d = {key: R.keygen(run.bits, run.seed)};
  else if (run.scenario === 'attack') d = {semi: R.semiprime(run.abits, run.seed)};
  else d = {};
  st.cache.set(key, d);
  return d;
}
const runOf = () => ({scenario: st.scenario, impl: st.impl, p: st.impl === 'seq' ? 1 : st.p, topo: st.topo, bits: st.bits, seed: st.seed, row: st.row, blocks: st.blocks, abits: st.abits});

function cliFor(r) {
  const bin = r.impl === 'seq' ? './bin/rsa_seq' : r.impl === 'cuda' ? './bin/rsa_cuda' : `mpirun -np ${r.p}${r.topo === 'cluster' ? ' --hostfile nodes.txt --map-by node' : ''} ./bin/rsa_mpi`;
  const env = r.impl === 'mpi' && r.scenario === 'keygen' && r.row !== 16 ? `RSA_ROW=${r.row} ` : '';
  if (r.scenario === 'custom') return `# p = ${st.custom.p}, q = ${st.custom.q}, r = ${st.custom.r}: the method of ./bin/rsa_seq demo (which uses the course values)`;
  const args = {alice: 'alice', hello: 'demo', keygen: `keygen -b ${r.bits} -s ${r.seed} -k key.txt`, bulk: `bench -b ${r.bits} -n ${r.blocks} -s ${r.seed}`, attack: `factor -b ${r.abits} -s ${r.seed}`}[r.scenario];
  return `${env}${bin} ${args}`;
}

let pending = 0;
function rebuild() {
  const run = runOf();
  const k = run.scenario === 'keygen' ? `k${run.bits}:${run.seed}` : '';
  const go = () => {
    const t0 = performance.now();
    run.data = dataFor(run);
    st.S = buildSchedule(run);
    st.S.cmp = compareRuns(run);
    st.t = 0;
    st.aborted = null;
    st.playing = false;
    $('#busy').hidden = true;
    st.buildMs = performance.now() - t0;
    renderStatic();
    syncTabs();
    if (autoPlay) {
      autoPlay = false;
      ensureHardware();
      play();
    }
  };
  if (k && !st.cache.has(k)) {
    $('#busy').hidden = false;
    const my = ++pending;
    setTimeout(() => { if (my === pending) go(); }, 30);
  } else go();
}

// ------------------------------------------------------------------------------------------------ panels
const fmtT = (s) => (s >= 1 ? `${s.toFixed(3)} s` : s >= 1e-3 ? `${(s * 1e3).toFixed(3)} ms` : `${(s * 1e6).toFixed(2)} µs`);
const fmtN = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} G` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)} k` : String(Math.round(n)));
const fmtB = (b) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(2)} MiB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KiB` : `${Math.round(b)} B`);

function syncPanel() {
  Object.values(F).forEach((f) => f._sync && f._sync());
  [F.impl, F.topo].forEach((f) => f.querySelector('.seg')._sync());
  const inp = F.p.querySelector('input');
  inp.max = st.topo === 'cluster' ? 16 : 12;
  F.p.hidden = st.impl !== 'mpi';
  F.topo.hidden = st.impl !== 'mpi';
  F.bits.hidden = !['keygen', 'bulk'].includes(st.scenario);
  F.seed.hidden = !['keygen', 'attack'].includes(st.scenario);
  F.row.hidden = !(st.scenario === 'keygen' && st.impl === 'mpi');
  F.blocks.hidden = st.scenario !== 'bulk';
  F.abits.hidden = st.scenario !== 'attack';
  [...HW, ...LK, XR, LB].forEach((t) => t._sync());
  HW.forEach((t, i) => { const id = ['node0', 'node1', 'node2', 'node3', 'switch', 'gpu'][i]; t.classList.toggle('boot', hw.power[id] && !ready(id)); });
  cmd.textContent = `$ ${cliFor(runOf())}`;
  TASK._sync();
  MACH._sync();
  custPane.hidden = st.scenario !== 'custom';
  seqNote.hidden = st.impl !== 'seq';
  cudaNote.hidden = st.impl !== 'cuda';
  guidedBtns.forEach((b, i) => b.classList.toggle('on', i === guidedOn));
}

function refresh(re = true) {
  if (guidedOn >= 0 && Object.entries(GUIDED[guidedOn].set).some(([k, v]) => st[k] !== v)) guidedOn = -1;
  syncPanel();
  if (re) rebuild();
}
// the hardware a run needs is switched on (a fault is something you inject during a run, not a setup trap)
function ensureHardware() {
  const n = needs();
  const on = [];
  for (const id of n.power) if (!hw.power[id] || !ready(id)) { if (!hw.power[id]) on.push(id === 'gpu' ? 'GPU node' : id === 'switch' ? 'switch' : id.replace('node', 'node-')); hw.power[id] = true; st.boot[id] = 0; }
  for (const i of n.links) if (!hw.links[i]) { hw.links[i] = true; on.push(`cable of node-${i}`); }
  if (on.length) {
    S3.setHardware({power: hw.power, links: hw.links});
    toast(`Switched on for this run: <b>${on.join(', ')}</b>`, 'info', 3200);
  }
  syncPanel();
}
let capT = 0;
function runGuided(i) {
  stopTour();
  const g = GUIDED[i];
  Object.assign(st, g.set);
  guidedOn = i;
  autoPlay = true;
  refresh();
  go(g.view, 1.6);
  const cap = $('#caption');
  cap.innerHTML = `<b>${i + 1} / ${GUIDED.length}</b> ${g.title} · ${g.short}`;
  cap.hidden = false;
  clearTimeout(capT);
  capT = setTimeout(() => { if (!tour) cap.hidden = true; }, 9000);
}

function renderStatic() {
  const S = st.S;
  // lane chips
  const L = $('#lanes');
  L.innerHTML = '';
  L.classList.toggle('many', S.lanes.length > 8);
  S.lanes.forEach((ln, i) => L.append(h('div', {class: 'ln', 'data-i': i}, h('b', {}, ln.label.replace('rank ', 'r')), h('i', {}, ln.id === 'host' || ln.id === 'pcie' || ln.id === 'gpu' ? '' : `${S.topo === 'cluster' ? 'node-' + ln.node + ' · ' : ''}${ln.type}-core ${ln.type === 'E' ? ln.core - 8 : ln.core}`), h('span', {class: 'u'}))));
  // compare bars (model), with measured value when this exact configuration was benchmarked
  const c = S.cmp;
  const max = Math.max(...Object.values(c).filter(Number.isFinite));
  const meas = measuredFor(runOf());
  $('#cmp').innerHTML = ['seq', 'mpi', 'cuda'].map((k) => {
    const v = c[k];
    const m = meas[k];
    return `<div class="cb ${k === st.impl ? 'on' : ''}"><span>${k === 'mpi' ? `MPI p=${st.p}` : k === 'seq' ? 'sequential' : 'CUDA T4'}</span><div><i class="${k}" style="width:${(100 * v) / max}%"></i></div><b>${fmtT(v)}</b>${m ? `<em title="measured">meas. ${fmtT(m)}</em>` : '<em></em>'}</div>`;
  }).join('') + `<p class="note">${st.impl === 'mpi' ? `speedup vs sequential: <b>${(c.seq / c.mpi).toFixed(2)}×</b>` : st.impl === 'cuda' ? `speedup vs sequential: <b>${(c.seq / c.cuda).toFixed(2)}×</b>` : 'baseline'} · costs calibrated on the measured runs</p>`;
  // log
  const lg = $('#log');
  lg.innerHTML = '';
  st.logShown = 0;
  drawTimeline();
  updateDynamic();
}

function measuredFor(r) {
  const out = {};
  const pick = (impl, p) => BENCH.find((b) => b.impl === impl && (impl !== 'mpi' || b.p === p) && b.match(r));
  for (const [k, p] of [['seq', 1], ['mpi', r.p], ['cuda', 1]]) {
    const b = pick(k, p);
    if (b) out[k] = b.value(r);
  }
  return out;
}

function updateDynamic() {
  const S = st.S;
  if (!S) return;
  const t = st.t;
  $('#clk').textContent = fmtT(Math.min(t, S.duration));
  const rate = S.duration / 16 * st.speed;
  $('#clk2').innerHTML = `of ${fmtT(S.duration)} machine time · slow motion: 1 s on screen = ${fmtT(rate)}`;
  $('#prog').style.width = `${(100 * Math.min(t, S.duration)) / S.duration}%`;
  const ph = S.phases.find((p) => t >= p.t0 && t <= p.t1);
  $('#phase').innerHTML = st.aborted ? '<b class="ab">ABORTED</b>' : t >= S.duration ? '<b class="ok">✓ done</b>' : ph ? ph.name : t === 0 ? 'ready — press Run' : '';
  // lanes
  $('#lanes').querySelectorAll('.ln').forEach((el) => {
    const i = +el.dataset.i;
    const s = S.stateAt(i, t);
    const type = s ? s.type : 'idle';
    el.style.setProperty('--c', `#${(COL[type] || COL.idle).getHexString()}`);
    el.classList.toggle('act', type !== 'idle');
    el.querySelector('.u').textContent = s ? s.label : t >= S.duration ? 'done' : 'idle';
  });
  // counters
  const c = S.c;
  const rows = [
    ['MPI messages', S.impl === 'mpi' ? fmtN(c.msgs.at(t)) : '—'],
    [S.impl === 'cuda' ? 'PCIe copies' : 'bytes moved', S.impl === 'cuda' ? fmtN(c.copies.at(t)) : fmtB(c.bytes.at(t))],
  ];
  if (S.run.scenario === 'keygen') rows.push(['candidates tested', fmtN(c.cands.at(t))], ['Miller–Rabin tests', fmtN(c.mr.at(t))]);
  if (['bulk', 'alice', 'hello', 'custom'].includes(S.run.scenario)) rows.push(['blocks processed (enc+dec)', fmtN(c.blocks.at(t))], [S.impl === 'cuda' ? 'bytes over PCIe' : 'link', S.impl === 'cuda' ? fmtB(c.bytes.at(t)) : S.impl === 'mpi' ? (S.topo === 'cluster' ? LINKS.net.name : LINKS.shm.name) : '—']);
  if (S.run.scenario === 'attack') rows.push(['divisions', fmtN(c.divs.at(t))], ['rate', t > 0 ? `${fmtN(c.divs.at(t) / t)}/s` : '—']);
  $('#ctr').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  // results
  $('#res').innerHTML = resultHTML(S, t);
  // log
  const lg = $('#log');
  let n = 0;
  while (n < S.log.length && S.log[n].t <= t) n++;
  if (n < st.logShown) { lg.innerHTML = ''; st.logShown = 0; }
  const frag = document.createDocumentFragment();
  for (let i = st.logShown; i < n; i++) {
    const e = S.log[i];
    frag.append(h('div', {class: `le ${e.cls}`}, h('span', {}, fmtT(e.t)), document.createTextNode(e.text)));
  }
  if (n > st.logShown) { lg.append(frag); lg.scrollTop = lg.scrollHeight; }
  st.logShown = n;
}

function resultHTML(S, t) {
  const r = S.run, D = r.data;
  const shown = (k) => S.marks.some((m) => m.key === k && m.t <= t);
  const row = (k, v, on = true) => `<div class="rr ${on ? 'on' : ''}"><span>${k}</span><code>${on ? v : '…'}</code></div>`;
  if (r.scenario === 'alice' || r.scenario === 'hello' || r.scenario === 'custom') {
    const C = D.course;
    const pd = (b) => String(b).padStart(C.bw || 3, '0');
    return row('public key (m, r)', `(${C.m}, ${C.r})`, shown('key')) + row('private key (m, s)', `(${C.m}, ${C.sCourse})`, shown('key')) +
      row(`message '${C.plain}'`, C.blocks.map(pd).join(' '), shown('plain')) +
      row('ciphertext', C.cipher.map((c) => String(c).padStart(C.width, '0')).join(' '), shown('cipher')) +
      row('decrypted', `${C.back.map(pd).join(' ')} → '${C.decoded || C.plain}'`, shown('back')) +
      (C.euclid2 ? row('Euclid (4090, 453), p. 3', `1 = ${C.euclid2.u}·4090 + ${C.euclid2.v}·453`, shown('euclid2')) : '');
  }
  if (r.scenario === 'keygen') {
    const K = D.key;
    return row('start p', R.hex(K.P.start, 24), true) + row(`p = start + 2·${K.P.k}`, R.hex(K.p, 24), shown('p')) +
      row(`q = start + 2·${K.Q.k}`, R.hex(K.q, 24), shown('q')) + row(`m = p·q (${K.n.toString(2).length} bits)`, R.hex(K.n, 24), shown('key')) +
      row('s = 65537⁻¹ mod φ', R.hex(K.d, 24), shown('key'));
  }
  if (r.scenario === 'bulk') {
    return row('blocks', `${r.blocks} × ${r.bits} bits (${fmtB(r.blocks * r.bits / 8)})`) + row('encryption (r = 65537)', fmtT(S.tEnc), shown('enc')) +
      row('decryption (s full size)', fmtT(S.tDec), shown('dec')) + row('throughput (decrypt)', `${fmtN(r.blocks / S.tDec)} blocks/s`, shown('dec'));
  }
  const sp = D.semi;
  return row(`m (${sp.bits} bits, public)`, String(sp.m)) + row('√m', String(BigInt(Math.floor(Math.sqrt(Number(sp.m)))))) +
    row('p (smallest factor)', String(sp.p), shown('factor')) + row('q = m / p', String(sp.q), shown('factor')) +
    row('→ φ(m), s recovered', 'private key broken', shown('factor'));
}

// ------------------------------------------------------------------------------------------------ timeline
const tl = $('#tl');
function drawTimeline() {
  const S = st.S;
  if (!S) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const W = tl.clientWidth, H = tl.clientHeight;
  if (!W || !H) return;
  tl.width = W * dpr; tl.height = H * dpr;
  const g = tl.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const n = S.lanes.length, padL = 118, padT = 20, laneH = Math.max(6, Math.min(18, (H - padT - 16) / n));
  const X = (t) => padL + ((W - padL - 14) * t) / S.duration;
  // phases
  g.font = '600 11px Inter, sans-serif';
  S.phases.forEach((p, i) => {
    g.fillStyle = i % 2 ? 'rgba(20,24,33,0.035)' : 'rgba(20,24,33,0.06)';
    g.fillRect(X(p.t0), 0, X(p.t1) - X(p.t0), H);
    g.fillStyle = '#5b6474';
    const w = X(p.t1) - X(p.t0);
    if (g.measureText(p.name).width + 10 < w) g.fillText(p.name, X(p.t0) + 5, 13);
    else if (i === S.phases.length - 1 || w > 40) g.fillText(p.name, Math.min(X(p.t0) + 5, W - g.measureText(p.name).width - 16), 13);
  });
  // lanes
  g.font = '11px JetBrains Mono, monospace';
  for (let i = 0; i < n; i++) {
    const y = padT + i * laneH;
    g.fillStyle = '#5b6474';
    g.fillText(S.lanes[i].label.slice(0, 16), 8, y + laneH * 0.72);
    g.fillStyle = 'rgba(20,24,33,0.05)';
    g.fillRect(padL, y + 1, W - padL - 14, laneH - 2);
  }
  // segments (merge sub-pixel ones)
  const last = new Array(n).fill(-1);
  for (const s of S.segs) {
    const x0 = X(s.t0), x1 = Math.max(x0 + 0.6, X(s.t1));
    if (x1 < last[s.lane] + 0.3 && s.type !== 'hit') continue;
    last[s.lane] = x1;
    g.fillStyle = `#${(COL[s.type] || COL.idle).getHexString()}`;
    g.globalAlpha = s.type === 'wait' ? 0.45 : s.type === 'poll' ? 0.7 : 1;
    const y = padT + s.lane * laneH;
    g.fillRect(x0, y + 2, x1 - x0, laneH - 4);
  }
  g.globalAlpha = 1;
  // time axis
  g.fillStyle = '#8a92a0';
  g.font = '10px JetBrains Mono, monospace';
  for (let k = 0; k <= 5; k++) g.fillText(fmtT((S.duration * k) / 5), Math.min(W - 70, X((S.duration * k) / 5)), H - 3);
  st.tlGeom = {X, padL, W};
  drawHead();
}
const head = h('div', {class: 'head'});
$('[data-pane="tl"]').append(head);
function drawHead() {
  if (!st.tlGeom || !st.S) return;
  const x = st.tlGeom.X(Math.min(st.t, st.S.duration));
  head.style.left = `${x}px`;
  head.classList.toggle('ab', !!st.aborted);
}
tl.addEventListener('pointerdown', (e) => {
  if (!st.S || !st.tlGeom) return;
  const seek = (ev) => {
    const r = tl.getBoundingClientRect();
    const f = (ev.clientX - r.left - st.tlGeom.padL) / (st.tlGeom.W - st.tlGeom.padL - 14);
    st.t = Math.max(0, Math.min(1, f)) * st.S.duration;
    if (st.aborted && st.t < st.aborted.t) st.aborted = null;
    updateDynamic();
    drawHead();
  };
  seek(e);
  const up = () => { removeEventListener('pointermove', seek); removeEventListener('pointerup', up); };
  addEventListener('pointermove', seek);
  addEventListener('pointerup', up);
});

// dock tabs
$('#dock .tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#dock').querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  $('#dock').querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
  if (b.dataset.tab === 'tl') drawTimeline();
});

// measured benchmarks pane
(function benchPane() {
  const el = $('#bench');
  const group = (title, note, rows, cols) => `<div class="bt"><h5>${title}</h5><p>${note}</p><table><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
  const sp = BENCH.summary;
  el.innerHTML = group('Decryption of many blocks — speedup vs sequential', 'M4 Pro, MPI p processes (min of 2 reps) · T4: one thread per block', sp.bulk, ['key', 'blocks', 'seq', 'p=4', 'p=8', 'p=12', 'T4']) +
    group('Key generation (prime search)', 'mean of 8 seeds (CPU) / 5 seeds (T4) — same primes everywhere', sp.keygen, ['key', 'seq', 'p=4', 'p=8', 'p=12', 'T4']) +
    group('Attack: trial division of m', 'smallest factor d ≈ √m — d/2 divisions', sp.attack, ['m', 'seq', 'p=4', 'p=8', 'p=12', 'T4']);
})();

// complexity + expmod tabs (complexity.js, expmod.js)
const CX = mountComplexity($('#cx'));
const EM = mountExpmod($('#em'));
const EM_PRESET = {
  hello: {a: 726n, y: 71n, n: 1073n, label: "'HELLO' block 1: 726^71 mod 1073"},
  alice: {a: 10n, y: 7n, n: 5141n, label: 'Bob, block 010: 10^7 mod 5141'},
};
let lastEm = '';
function syncTabs() {
  try { CX.update(runOf()); } catch (e) { console.warn(e); }
  let pr = EM_PRESET[st.scenario];
  const C = st.S?.run?.data?.course;
  if (st.scenario === 'custom' && C) pr = {a: C.blocks[0], y: C.r, n: C.m, label: `your block 1: ${C.blocks[0]}^${C.r} mod ${C.m}`};
  const k = st.scenario === 'custom' ? `custom${JSON.stringify(st.custom)}` : st.scenario;
  if (pr && lastEm !== k) { lastEm = k; try { EM.set(pr); } catch (e) { console.warn(e); } }
}

// ------------------------------------------------------------------------------------------------ transport
$('#run').onclick = () => play();
$('#pause').onclick = () => { st.playing = false; };
$('#reset').onclick = () => { st.t = 0; st.aborted = null; st.playing = false; renderStatic(); };
function togglePanels() {
  document.body.classList.toggle('clean');
  $('#panels').classList.toggle('on', document.body.classList.contains('clean'));
  onResize();
}
$('#panels').onclick = togglePanels;
$('#speed').onchange = (e) => (st.speed = Number(e.target.value));
function play() {
  const err = validate();
  if (err) { toast(`<b>Cannot start the run</b> — ${err}`); return; }
  if (!st.S) return;
  if (st.t >= st.S.duration || st.aborted) { st.t = 0; st.aborted = null; renderStatic(); }
  st.playing = true;
  $('#toast').hidden = true;
}
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); stopTour(); st.playing ? (st.playing = false) : play(); }
  else if (e.key === 'r') $('#reset').click();
  else if (e.key === 'h') togglePanels();
  else if (e.key === '?') $('#help').classList.toggle('on');
  else if (e.key === 'Escape') $('#help').classList.remove('on');
  else if (e.key === 'x') { hw.xray = !hw.xray; S3.setHardware({xray: hw.xray}); syncPanel(); }
  else if (/^[1-9]$/.test(e.key)) { stopTour(); go(VIEWS[+e.key - 1][0]); }
});

// ------------------------------------------------------------------------------------------------ guided tour
const TOUR = [
  {view: 'lab', set: {}, cap: 'The lab: one desk, four Mac minis (M4 Pro), a 10 GbE switch and the GPU node with a Tesla T4; the monitor shows the live MPI / CUDA calls of the run. The bench: four Mac minis (M4 Pro), a 10 GbE switch and the GPU node with a Tesla T4. node-0 is the machine all MPI numbers were measured on.', dur: 6},
  {view: 'die', set: {scenario: 'alice', impl: 'mpi', p: 4, topo: 'single'}, run: true, cap: "Course scenario: Bob encrypts 'JEVOUSAIME' with Alice's public key (5141, 7). MPI_Scatterv sends the 7 blocks to 4 ranks on the P-cores; Alice decrypts with s = 4279.", dur: 9},
  {view: 'die', set: {scenario: 'keygen', impl: 'mpi', p: 12, topo: 'single', bits: 1024, seed: 1}, run: true, cap: 'Key generation, 12 processes: rank 0 is the master, it hands out rows of 16 candidates; the workers sieve and run Miller–Rabin. The 4 E-cores are slower — watch them finish last.', dur: 10},
  {view: 'cluster', set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'cluster', bits: 2048, blocks: 128}, power: ['node1', 'node2', 'node3', 'switch'], run: true, cap: 'Same program on a 4-node cluster: ranks are spread with --map-by node, every Scatterv/Gatherv message now crosses the switch (port LEDs blink).', dur: 10},
  {view: 'switch', cap: 'Pull a cable (click a plug) or flip the switch power while a run is going: Open MPI has no fault tolerance, the job aborts.', dur: 6},
  {view: 't4', set: {scenario: 'bulk', impl: 'cuda', bits: 512, blocks: 16384}, run: true, cap: 'CUDA: the blocks are copied over PCIe, one thread per block runs the same square-and-multiply, results are copied back.', dur: 8},
  {view: 'gpudie', cap: 'The TU104 die: 6 GPCs × 8 SMs, 40 enabled on the T4. 16384 threads fill every SM.', dur: 7},
  {view: 'sm', set: {scenario: 'attack', impl: 'cuda', abits: 62}, run: true, cap: 'One SM up close: 4 partitions × 16 FP32 lanes. The attack launches 1024 × 256 threads per kernel, one trial divisor each.', dur: 9},
];
let tour = null;
function stopTour() { if (tour) { tour = null; $('#caption').hidden = true; $('#tour').classList.remove('on'); } }
function tourStep(i) {
  if (!tour) return;
  if (i >= TOUR.length) { stopTour(); return; }
  const s = TOUR[i];
  if (s.power) for (const id of s.power) if (!hw.power[id]) { hw.power[id] = true; st.boot[id] = 0; }
  S3.setHardware({power: hw.power});
  if (s.set) { Object.assign(st, s.set); refresh(); }
  go(s.view, 2);
  const cap = $('#caption');
  cap.innerHTML = `<b>${i + 1} / ${TOUR.length}</b> ${s.cap}`;
  cap.hidden = false;
  if (s.run) setTimeout(() => tour && play(), 1400);
  tour.timer = setTimeout(() => tourStep(i + 1), s.dur * 1000);
}
$('#tour').onclick = () => {
  if (tour) { clearTimeout(tour.timer); stopTour(); return; }
  tour = {};
  $('#tour').classList.add('on');
  tourStep(0);
};


// ------------------------------------------------------------------------------------------------ narration + the answer
const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
const chain = (...items) => `<div class="flow">${items.map((it) => (it === '→' ? '<i class="ar">→</i>' : `<span class="fb">${it}</span>`)).join('')}</div>`;
const bl = (arr, w) => arr.map((b) => `<code>${String(b).padStart(w, '0')}</code>`).join(' ');
const short = (n, k = 18) => { const x = String(n); return x.length > k ? `${x.slice(0, k / 2)}…${x.slice(-k / 2 + 1)}` : x; };
let narrHidden = false, narrKey = '', wasDone = false;
$('#narrX').onclick = () => { narrHidden = true; $('#narr').classList.remove('on'); placeScene(); };
$('#narr').addEventListener('click', (e) => {
  const a = e.target.closest?.('[data-act]')?.dataset.act;
  if (!a) return;
  stopTour();
  if (a === 'again') { st.t = 0; st.aborted = null; play(); }
  else if (a === 'replay') { const ph = st.S.phases[st.S.phases.length - 1]; st.t = ph ? ph.t0 : 0; st.playing = true; }
  else if (a === 'em') { $('#dock .tabs [data-tab="em"]').click(); }
  else if (a === 'bench') { $('#dock .tabs [data-tab="bench"]').click(); }
});
function setNarr(k, t, d, cls = '') {
  const key = `${cls}|${k}|${t}|${d}`;
  const el = $('#narr');
  if (key !== narrKey) {
    narrKey = key;
    el.className = `narr on ${cls}`;
    $('#narrK').textContent = k;
    $('#narrT').innerHTML = t;
    $('#narrD').innerHTML = d;
  }
  if (!el.classList.contains('on')) el.classList.add('on');
  placeScene();
}
const IMPL_TXT = (S) => S.impl === 'mpi' ? `${S.run.p} MPI process${S.run.p > 1 ? 'es' : ''}${S.topo === 'cluster' ? ' on 4 nodes' : ''}` : S.impl === 'cuda' ? 'the Tesla T4' : 'one core';
function laneCounts(S, t) {
  const c = {compute: 0, wait: 0, comm: 0, idle: 0};
  for (let i = 0; i < S.lanes.length; i++) {
    const x = S.stateAt(i, t);
    const ty = x ? x.type : 'idle';
    if (ty === 'compute' || ty === 'kernel' || ty === 'hit') c.compute++;
    else if (ty === 'comm' || ty === 'copy') c.comm++;
    else if (ty === 'wait' || ty === 'poll') c.wait++;
    else c.idle++;
  }
  return c;
}
function updateNarr() {
  const S = st.S;
  if (!S) return;
  const t = st.aborted ? st.aborted.t : st.t;
  const done = t >= S.duration && !st.aborted;
  if (!done) wasDone = false;
  if (!done && st.playing) narrHidden = false;
  if (narrHidden || document.body.classList.contains('clean')) { $('#narr').classList.remove('on'); placeScene(); return; }
  const r = S.run, D = r.data, sc = r.scenario;
  let n = 0;
  while (n < S.log.length && S.log[n].t <= t) n++;
  const last = n ? esc(S.log[n - 1].text.trim()) : '';
  if (st.aborted) return setNarr('Job aborted', st.aborted.msg, 'Without fault tolerance one lost process or link ends the whole MPI job. Switch it back on (Hardware & view) and run again.', 'bad');
  if (done) {
    if (!wasDone) { wasDone = true; $('#caption').hidden = !tour; }
    return setNarr('Finished · the answer', ...answer(S), 'result');
  }
  if (t <= 0 && !st.playing) {
    const what = sc === 'keygen' ? `find two ${r.bits / 2}-bit primes and build a ${r.bits}-bit key` : sc === 'bulk' ? `encrypt then decrypt ${r.blocks.toLocaleString('en-US')} blocks of ${r.bits} bits` : sc === 'attack' ? `factor a ${r.abits}-bit m by trial division` : `build the key, encrypt '${esc(D.course.plain)}' and decrypt it`;
    return setNarr('Ready', `Press <b>▶ Run</b> (or Space): ${IMPL_TXT(S)} will ${what}.`, `$ ${esc(cliFor(r))}`);
  }
  const ph = S.phases.find((p) => t >= p.t0 && t <= p.t1) || S.phases[0];
  const lc = laneCounts(S, t);
  const who = S.impl === 'mpi' && r.p > 1 ? ` · now: <b>${lc.compute}</b> computing, <b>${lc.comm}</b> sending, <b>${lc.wait}</b> waiting` : S.impl === 'cuda' ? ` · now: ${lc.comm ? 'copying over PCIe' : lc.compute ? 'GPU kernels running' : 'host'}` : '';
  if (sc === 'custom' || sc === 'hello' || sc === 'alice') {
    const C = D.course;
    const dec = /decrypt/.test(ph.name);
    const how = S.impl === 'mpi' ? ' MPI_Scatterv gives each rank its share of the blocks; MPI_Gatherv brings the results back to rank 0.' : S.impl === 'cuda' ? ' The blocks are copied to the GPU, one thread per block, and copied back.' : ' One block after the other.';
    const text = dec
      ? `Decryption: every block C becomes B = C<sup>${C.sCourse}</sup> mod ${C.m}. The private exponent s undoes r because r·s ≡ 1 (mod φ).${how}`
      : `Encryption: every block B becomes C = B<sup>${C.r}</sup> mod ${C.m}, computed by square and multiply (read the bits of ${C.r}: square at each bit, multiply when it is 1).${how}`;
    return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, text, last);
  }
  if (sc === 'keygen') {
    const which = /q/.test(ph.name) ? 'q' : 'p';
    const how = S.impl === 'mpi' ? `Rank 0 (the master) hands out rows of ${r.row} candidates (start, start + 2, …); each worker sieves its row by the small primes and runs Miller–Rabin on the survivors. The smallest prime found wins, so the key is the same as on one core.`
      : S.impl === 'cuda' ? 'The GPU tests a whole batch of candidates at once: a sieve kernel, then a Miller–Rabin kernel, one thread per candidate; atomicMin keeps the smallest prime.'
        : 'One core tests start, start + 2, start + 4, …: a cheap sieve by the primes below 2000 first, then Miller–Rabin with 20 bases on the survivors.';
    return setNarr(`Searching the prime ${which}${who.replace(/<[^>]+>/g, '')}`, `${how} <span class="mono">${fmtN(S.c.cands.at(t))} candidates, ${fmtN(S.c.mr.at(t))} Miller–Rabin tests so far.</span>`, last);
  }
  if (sc === 'bulk') {
    const dec = /decrypt/.test(ph.name);
    const how = S.impl === 'mpi' ? `MPI_Scatterv splits the ${r.blocks.toLocaleString('en-US')} blocks among the ${r.p} ranks; each works on its share; MPI_Gatherv collects the results on rank 0.`
      : S.impl === 'cuda' ? 'The blocks cross PCIe to the GPU; one thread per block runs the same square and multiply; the results cross back.' : 'One core does every block, one after the other.';
    return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, `${dec ? `Decryption: C<sup>s</sup> mod m with the full-size private exponent (about 1.5 × ${r.bits} modular multiplications per block): the expensive part.` : 'Encryption: B<sup>65537</sup> mod m, only 17 modular multiplications per block (65537 = 2¹⁶ + 1).'} ${how} <span class="mono">${fmtN(S.c.blocks.at(t))} blocks done.</span>`, last);
  }
  const how = S.impl === 'mpi' ? `each rank takes its own chunks of 65 536 odd divisors in turn; after every round MPI_Allreduce(MIN) tells all ranks whether someone found a factor.` : S.impl === 'cuda' ? 'each launch gives one odd divisor to each of 2²⁴ threads; atomicMin keeps the smallest divisor found.' : 'one core divides m by 3, 5, 7, 9, … until a division leaves no remainder.';
  return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, `Trial division: ${how} <span class="mono">${fmtN(S.c.divs.at(t))} divisions so far.</span>`, last);
}
function answer(S) {
  const r = S.run, D = r.data, sc = r.scenario;
  const acts = (em) => `<div class="ract">${em ? '<button data-act="em" class="pk">Follow one block step by step</button>' : ''}<button data-act="replay">Replay the end</button><button data-act="again">Run everything again</button><button data-act="bench">Measured numbers</button></div>`;
  const sp = S.cmp && S.impl !== 'seq' && Number.isFinite(S.cmp.seq) ? S.cmp.seq / S.cmp[S.impl] : null;
  const time = `${IMPL_TXT(S)}: ${fmtT(S.duration)}${sp ? ` · ${sp.toFixed(1)}× the speed of one core${sp < 1 ? ' (too little work: the messages and copies cost more than the computing)' : ''}` : ''}`;
  if (sc === 'custom' || sc === 'hello' || sc === 'alice') {
    const C = D.course, w = C.bw || 3;
    const back = C.decoded || C.plain;
    const codes = C.codes ? C.codes.join(' ') : C.digits.match(/../g).join(' ');
    const head = `'<b>${esc(C.plain)}</b>' was encrypted and decrypted back to '<b class="ok">${esc(back)}</b>' · ${time}`;
    const det = chain(`'${esc(C.plain)}'`, '→', `codes ${codes}`, '→', `blocks of ${w} digits ${bl(C.blocks, w)}`, '→', `C = B<sup>${C.r}</sup> mod ${C.m}`, '→', bl(C.cipher, C.width), '→', `B = C<sup>${C.sCourse}</sup> mod ${C.m}`, '→', bl(C.back, w), '→', `'${esc(back)}'`) +
      `<div class="kline">The key: m = p·q = ${C.p}·${C.q} = <b>${C.m}</b> · φ(m) = (p − 1)(q − 1) = ${C.phi} · r = ${C.r} · s = r⁻¹ mod φ = <b>${C.sCourse}</b>` +
      ` (extended Euclid: ${C.euclid.slice(0, 4).map(esc).join(' ; ')}${C.euclid.length > 4 ? ' ; …' : ''}). Check: r·s = ${C.r * C.sCourse} = ${(C.r * C.sCourse) / C.phi}·${C.phi} + ${(C.r * C.sCourse) % C.phi} ≡ 1 (mod φ), so (B<sup>r</sup>)<sup>s</sup> ≡ B (mod m).</div>` + acts(true);
    return [head, det];
  }
  if (sc === 'keygen') {
    const K = D.key;
    const sieved = (X) => X.cands.slice(0, X.k + 1).filter((c) => c.killer).length;
    const mr = (X) => X.cands.slice(0, X.k + 1).filter((c) => c.mr).length;
    const head = `A ${r.bits}-bit key: m = p·q with p and q of ${r.bits / 2} bits · ${time}`;
    const det = chain('random odd start', '→', `start, +2, +4, … (${K.P.k + 1} candidates)`, '→', `sieve removed ${sieved(K.P)}`, '→', `Miller–Rabin on ${mr(K.P)}`, '→', `p = <code>${short(R.hex(K.p))}</code>`) +
      chain('next start', '→', `${K.Q.k + 1} candidates`, '→', `sieve removed ${sieved(K.Q)}`, '→', `Miller–Rabin on ${mr(K.Q)}`, '→', `q = <code>${short(R.hex(K.q))}</code>`) +
      chain(`m = p·q (${K.n.toString(2).length} bits)`, '→', 'φ = (p − 1)(q − 1)', '→', `s = 65537⁻¹ mod φ = <code>${short(R.hex(K.d))}</code>`) +
      `<div class="kline">Every implementation tests the same candidates from the same start, so the C programs (sequential, MPI, CUDA) write the same key file for seed ${r.seed}.${S.impl === 'mpi' ? ' With MPI the rows are tested in parallel; the master keeps the smallest prime.' : ''}</div>` + acts(false);
    return [head, det];
  }
  if (sc === 'bulk') {
    const head = `${r.blocks.toLocaleString('en-US')} blocks of ${r.bits} bits encrypted then decrypted · ${time}`;
    const split = S.impl === 'mpi' ? [`MPI_Scatterv → ${r.p} ranks`, '→', `each: C<sup>s</sup> mod m on ~${Math.ceil(r.blocks / r.p).toLocaleString('en-US')} blocks`, '→', 'MPI_Gatherv → rank 0'] : S.impl === 'cuda' ? ['PCIe → GPU', '→', `${r.blocks.toLocaleString('en-US')} threads, one block each`, '→', 'PCIe → host'] : ['one core, block after block'];
    const det = chain(`${r.blocks.toLocaleString('en-US')} blocks`, '→', ...split, '→', `decrypted = original (check OK)`) +
      `<div class="kline">Encryption ${fmtT(S.tEnc)} (r = 65537: 17 multiplications per block) · decryption ${fmtT(S.tDec)} (s of ${r.bits} bits: about ${Math.round(1.5 * r.bits)} multiplications per block) · ${fmtN(r.blocks / S.tDec)} blocks/s. The blocks are independent: this is the part that scales with the number of processes or GPU threads.</div>` + acts(false);
    return [head, det];
  }
  const P = D.semi;
  const divs = (P.p - 3n) / 2n + 1n;
  const head = `m = ${P.m} (${P.bits} bits) = <b>${P.p}</b> × <b>${P.q}</b> · the key is broken · ${time}`;
  const det = chain(`m = ${P.m}`, '→', 'try d = 3, 5, 7, …', '→', `d = ${P.p} divides m (after ${divs.toLocaleString('en-US')} divisions)`, '→', `q = m / p = ${P.q}`, '→', 'φ = (p − 1)(q − 1)', '→', 's = r⁻¹ mod φ: private key recovered') +
    `<div class="kline">The work is about √m / 2 divisions: every extra bit of m multiplies it by √2. A ${P.bits}-bit m takes ${fmtT(S.duration)} here; a real 2048-bit m would need about 2<sup>1023</sup> divisions, far beyond any computer.</div>` + acts(false);
  return [head, det];
}
// the 3D view keeps the machines between the panels, above the narration bar
function placeScene() {
  if (document.body.classList.contains('clean') || innerWidth <= 820) return;
  const n = $('#narr');
  const nb = n.classList.contains('on') ? n.getBoundingClientRect() : null;
  const b = innerHeight - Math.min($('#dock').getBoundingClientRect().top, nb ? nb.top - 6 : Infinity);
  if (Math.abs(b - (placeScene.b || 0)) > 2) {
    placeScene.b = b;
    const box = (sel) => $(sel).getBoundingClientRect();
    S3.setInsets({l: box('#left').right, r: innerWidth - box('#right').left, t: box('#views').bottom, b});
    S3.resize(innerWidth, innerHeight);
  }
}
// help
$('#helpBtn').onclick = () => $('#help').classList.add('on');
$('#helpClose').onclick = () => $('#help').classList.remove('on');
$('#help').addEventListener('click', (e) => { if (e.target.id === 'help') $('#help').classList.remove('on'); });

// ------------------------------------------------------------------------------------------------ loop
function onResize() {
  const box = (sel) => $(sel).getBoundingClientRect();
  const wide = innerWidth > 820;
  if (document.body.classList.contains('clean')) { S3.setInsets({l: 0, r: 0, t: 70, b: 0}); S3.resize(innerWidth, innerHeight); return; }
  S3.setInsets(wide ? {l: box('#left').right, r: innerWidth - box('#right').left, t: box('#views').bottom, b: innerHeight - box('#dock').top} : {l: 0, r: 0, t: 120, b: innerHeight - box('#left').top});
  S3.resize(innerWidth, innerHeight);
  drawTimeline();
}
addEventListener('resize', () => { placeScene.b = -1; onResize(); placeScene(); });
onResize();

let last = performance.now();
let lastPanel = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const S = st.S;
  if (S && st.playing && !st.aborted) {
    st.t += dt * (S.duration / 16) * st.speed;
    if (st.t >= S.duration) { st.t = S.duration; st.playing = false; }
  }
  const tShow = st.aborted ? st.aborted.t : st.t;
  S3.update(S && (st.t > 0 || st.playing) ? S : null, tShow, now / 1000);
  S3.render();
  if (now - lastPanel > 60) { updateDynamic(); drawHead(); lastPanel = now; syncBoot(); monitor(); updateNarr(); syncRun(); }
  requestAnimationFrame(frame);
}
// the desk monitor mirrors the run: the command, the last calls of the log, the machine time
function monitor() {
  const S = st.S;
  if (!S) return;
  const t = st.aborted ? st.aborted.t : st.t;
  let n = 0;
  while (n < S.log.length && S.log[n].t <= t) n++;
  const lines = S.log.slice(Math.max(0, n - 15), n).map((e) => e.text.replace(/^\s+/, '  '));
  if (!n) lines.push('ready — press Run');
  const foot = st.aborted ? '✗ job aborted — ' + (st.aborted.msg.replace(/<[^>]+>/g, '').slice(0, 60)) : t >= S.duration ? `✓ done in ${fmtT(S.duration)}` : t > 0 ? `running… ${fmtT(t)} / ${fmtT(S.duration)}` : '';
  S3.setScreen(`$ ${cliFor(S.run)}`, lines, foot);
}
function syncRun() {
  const fin = st.S && st.t >= st.S.duration;
  const lbl = st.playing ? '❚❚  Pause' : fin ? '▶  Run again' : st.t > 0 ? '▶  Continue' : '▶  Run';
  if (runBig.textContent !== lbl) runBig.textContent = lbl;
}
function syncBoot() {
  HW.forEach((t, i) => { const id = ['node0', 'node1', 'node2', 'node3', 'switch', 'gpu'][i]; t.classList.toggle('boot', hw.power[id] && !ready(id)); });
}

refresh();
go('lab', 0.01);
setConMode('guided');
requestAnimationFrame(frame);
window.SIM = {st, hw, S3, play, refresh, setPower, setLink, go};
