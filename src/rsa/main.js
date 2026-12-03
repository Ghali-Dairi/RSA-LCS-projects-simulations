// main.js -- RSA Parallel Machine Lab: wires the 3D bench (scene.js), the schedule of a run (model.js) and the
// real RSA numbers (rsa.js) to the control panels. One run = one schedule; playback reads it at time t, so pausing,
// scrubbing the timeline and changing the speed never change what the machines did.
import {LANG, tr, setLang} from './lang.js';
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
    <div><b>RSA Parallel Machine Lab <span class="sig" title="${tr('made by DAG', 'réalisé par DAG')}">by DAG</span></b><i>${tr('RSA keys, encryption and the attack · MPI cluster & CUDA GPU · live simulator', 'Clés RSA, chiffrement et attaque · cluster MPI & GPU CUDA · simulateur en direct')}</i></div></div>
  <nav class="scen" id="scen"></nav>
  <div class="transport">
    <button id="run" class="primary" title="${tr('Run (space)', 'Lancer (espace)')}">▶ ${tr('Run', 'Lancer')}</button>
    <button id="pause" title="${tr('Pause (space)', 'Pause (espace)')}">❚❚</button>
    <button id="reset" title="${tr('Reset (R)', 'Réinitialiser (R)')}">⟲</button>
    <select id="speed" title="${tr('playback speed', 'vitesse de lecture')}"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
    <button id="panels" title="${tr('hide / show the panels (H)', 'masquer / afficher les panneaux (H)')}">${tr('Panels', 'Panneaux')}</button>
    <button id="tour" title="${tr('guided tour', 'visite guidée')}">${tr('Tour', 'Visite')}</button>
    <button id="helpBtn" class="ic" title="${tr('Learn the basics · controls (?)', 'Comprendre les bases · commandes (?)')}">?</button>
    <div class="lang" id="lang" role="group" aria-label="${tr('Language', 'Langue')}"><button type="button" data-lang="en" class="${LANG === 'en' ? 'on' : ''}" title="English">EN</button><button type="button" data-lang="fr" class="${LANG === 'fr' ? 'on' : ''}" title="Français">FR</button></div>
  </div>
</header>
<aside class="panel left" id="left"></aside>
<aside class="panel right" id="right"></aside>
<nav class="views" id="views"></nav>
<section class="dock" id="dock">
  <div class="tabs"><button data-tab="tl" class="on">${tr('Timeline', 'Chronologie')}</button><button data-tab="log">${tr('MPI / CUDA calls', 'Appels MPI / CUDA')}</button><button data-tab="bench">${tr('Measured benchmarks', 'Mesures réelles')}</button><button data-tab="cx">${tr('Complexity', 'Complexité')}</button><button data-tab="em">${tr('expmod step by step', 'expmod pas à pas')}</button>
    <div class="legend"><i style="--c:#ff6a1a"></i>${tr('compute', 'calcul')}<i style="--c:#17c27a"></i>${tr('found', 'trouvé')}<i style="--c:#e3a008"></i>${tr('busy-wait (MPI)', 'attente active (MPI)')}<i style="--c:#2f7bff"></i>${tr('message / copy', 'message / copie')}<i style="--c:#8d96a6"></i>${tr('blocked', 'bloqué')}</div></div>
  <div class="pane on" data-pane="tl"><canvas id="tl"></canvas></div>
  <div class="pane" data-pane="log"><div id="log"></div></div>
  <div class="pane" data-pane="bench"><div id="bench"></div></div>
  <div class="pane" data-pane="cx"><div id="cx" class="scrollpane"></div></div>
  <div class="pane" data-pane="em"><div id="em" class="scrollpane"></div></div>
</section>
<div class="toast" id="toast" hidden></div>
<div class="busy" id="busy" hidden><div class="spin"></div><span>${tr('computing the actual primes…', 'calcul des vrais nombres premiers…')}</span></div>
<div class="caption" id="caption" hidden></div>
<div class="narr" id="narr"><div class="nk" id="narrK"></div><div class="nt" id="narrT"></div><div class="nd" id="narrD"></div><button class="nx" id="narrX" title="${tr('Hide (it comes back at the next run)', 'Masquer (réapparaît à la prochaine exécution)')}">×</button></div>
<div class="modal" id="help"><div class="mbox">
  <h2>${tr('Learn the basics', 'Comprendre les bases')}</h2>
  <div class="basics">${tr(`
    <div><b>RSA in one line</b><span>Anyone can lock with the public key (m, r); only the owner of the private key (m, s) can unlock: C = B<sup>r</sup> mod m, then B = C<sup>s</sup> mod m.</span></div>
    <div><b>The keys</b><span>Two primes p and q give m = p·q and φ(m) = (p − 1)(q − 1). r must have no common factor with φ; s is its inverse modulo φ (r·s ≡ 1), found with the extended Euclid algorithm.</span></div>
    <div><b>Square and multiply</b><span>B<sup>r</sup> mod m is never computed in full: the exponent is read bit by bit, squaring at each bit and multiplying when the bit is 1, always reducing modulo m (Montgomery form in the C code).</span></div>
    <div><b>Finding the primes</b><span>Start from a random odd number and test start, start + 2, … : a sieve by the small primes removes most candidates, Miller–Rabin (20 bases) checks the rest.</span></div>
    <div><b>MPI</b><span>Separate processes that only share data by messages. Key generation: rank 0 is a master that hands out rows of candidates. Many blocks: MPI_Scatterv shares them out, MPI_Gatherv brings the results back.</span></div>
    <div><b>CUDA</b><span>The GPU runs one thread per block (or per candidate, per divisor): thousands at once, which pays only when there is enough independent work.</span></div>
    <div><b>The attack</b><span>Knowing p from m breaks the key. Trial division tries d = 3, 5, 7, … up to √m: each extra bit of m multiplies the work by √2, so a real 2048-bit key is out of reach.</span></div>
  `, `
    <div><b>RSA en une ligne</b><span>Tout le monde peut verrouiller avec la clé publique (m, r) ; seul le détenteur de la clé privée (m, s) peut déverrouiller : C = B<sup>r</sup> mod m, puis B = C<sup>s</sup> mod m.</span></div>
    <div><b>Les clés</b><span>Deux nombres premiers p et q donnent m = p·q et φ(m) = (p − 1)(q − 1). r ne doit avoir aucun facteur commun avec φ ; s est son inverse modulo φ (r·s ≡ 1), obtenu par l'algorithme d'Euclide étendu.</span></div>
    <div><b>Carré et multiplication</b><span>B<sup>r</sup> mod m n'est jamais calculé en entier : l'exposant est lu bit par bit, avec une élévation au carré à chaque bit et une multiplication quand le bit vaut 1, toujours réduite modulo m (forme de Montgomery dans le code C).</span></div>
    <div><b>Trouver les nombres premiers</b><span>On part d'un nombre impair aléatoire et on teste start, start + 2, … : un crible par les petits nombres premiers élimine la plupart des candidats, Miller–Rabin (20 bases) vérifie le reste.</span></div>
    <div><b>MPI</b><span>Des processus séparés qui ne partagent des données que par messages. Génération de clé : le rang 0 est un maître qui distribue des lignes de candidats. Nombreux blocs : MPI_Scatterv les répartit, MPI_Gatherv ramène les résultats.</span></div>
    <div><b>CUDA</b><span>Le GPU exécute un thread par bloc (ou par candidat, par diviseur) : des milliers à la fois, ce qui n'est rentable que s'il y a assez de travail indépendant.</span></div>
    <div><b>L'attaque</b><span>Retrouver p à partir de m casse la clé. Les divisions successives essaient d = 3, 5, 7, … jusqu'à √m : chaque bit de plus dans m multiplie le travail par √2, donc une vraie clé de 2048 bits est hors de portée.</span></div>
  `)}</div>
  <h2 class="ctl">${tr('Controls', 'Commandes')}</h2>
  <div class="keys">${tr(`<div><kbd>Space</kbd>run / pause</div><div><kbd>R</kbd>reset</div><div><kbd>1 – 9</kbd>camera views</div><div><kbd>H</kbd>hide the panels</div><div><kbd>X</kbd>x-ray</div><div><kbd>Drag · wheel</kbd>orbit · zoom</div><div><kbd>Click a ⏻ or a plug</kbd>power a machine off, pull a cable: the job aborts like a real one</div>`,
    `<div><kbd>Espace</kbd>lancer / pause</div><div><kbd>R</kbd>réinitialiser</div><div><kbd>1 – 9</kbd>vues de la caméra</div><div><kbd>H</kbd>masquer les panneaux</div><div><kbd>X</kbd>rayons X</div><div><kbd>Glisser · molette</kbd>orbite · zoom</div><div><kbd>Clic sur un ⏻ ou une prise</kbd>éteindre une machine, débrancher un câble : l'exécution s'interrompt comme une vraie</div>`)}</div>
  <p class="sigline">RSA Parallel Machine Lab · by DAG</p>
  <button class="mclose" id="helpClose">${tr('Close', 'Fermer')}</button>
</div></div>
`;

const canvas = $('#gl');
const S3 = createScene(canvas, $('#lblhost'));

// ------------------------------------------------------------------------------------------------ state
const SCEN = [
  {id: 'alice', name: tr('Alice & Bob', 'Alice et Bob'), sub: tr('course p.1 · m = 5141', 'cours p. 1 · m = 5141')},
  {id: 'hello', name: "'HELLO'", sub: tr('Exercise 1 · m = 1073', 'Exercice 1 · m = 1073')},
  {id: 'keygen', name: tr('Key generation', 'Génération de clé'), sub: tr('prime search', 'recherche de nombres premiers')},
  {id: 'bulk', name: tr('Encrypt / decrypt', 'Chiffrer / déchiffrer'), sub: tr('many blocks', 'nombreux blocs')},
  {id: 'attack', name: tr('Attack', 'Attaque'), sub: tr('factor m', 'factoriser m')},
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
  impl: seg(tr('Implementation', 'Implémentation'), [['seq', tr('Sequential', 'Séquentiel')], ['mpi', 'MPI'], ['cuda', 'CUDA']], () => st.impl, (v) => (st.impl = v)),
  topo: seg(tr('Topology', 'Topologie'), [['single', tr('1 node · shared mem', '1 nœud · mém. partagée')], ['cluster', tr('4 nodes · 10 GbE', '4 nœuds · 10 GbE')]], () => st.topo, (v) => {
    st.topo = v;
    if (v === 'cluster') { st.p = Math.max(st.p, 4); }
    if (v === 'single' && st.p > 12) st.p = 12;
  }),
  p: slider(tr('MPI processes  (mpirun -np)', 'Processus MPI  (mpirun -np)'), 1, 12, 1, () => st.p, (v) => (st.p = v)),
  bits: pick(tr('Key size', 'Taille de clé'), [[256, '256 bits'], [512, '512 bits'], [1024, '1024 bits'], [2048, '2048 bits']], () => st.bits, (v) => (st.bits = v)),
  seed: slider(tr('Seed  (-s)', 'Graine  (-s)'), 1, 8, 1, () => st.seed, (v) => (st.seed = v)),
  row: pick(tr('Row size  (RSA_ROW)', 'Taille de ligne  (RSA_ROW)'), [[1, '1'], [2, '2'], [4, '4'], [8, '8'], [16, tr('16 (default)', '16 (par défaut)')], [32, '32'], [64, '64']], () => st.row, (v) => (st.row = v)),
  blocks: pick(tr('Blocks  (-n)', 'Blocs  (-n)'), [[16, '16'], [128, '128'], [1024, '1024'], [4096, '4096'], [16384, '16384']], () => st.blocks, (v) => (st.blocks = v)),
  abits: slider(tr('Modulus m to factor  (-b)', 'Module m à factoriser  (-b)'), 32, 62, 2, () => st.abits, (v) => (st.abits = v), (v) => `${v} bits`),
};
const cmd = h('div', {class: 'cmd'});
const hwBox = h('div', {class: 'hw'});
const HW = [
  ['node0', tr('node-0 · M4 Pro (measured)', 'node-0 · M4 Pro (mesuré)')], ['node1', 'node-1'], ['node2', 'node-2'], ['node3', 'node-3'],
  ['switch', tr('10 GbE switch', 'commutateur 10 GbE')], ['gpu', tr('GPU node · Tesla T4', 'nœud GPU · Tesla T4')],
].map(([id, name]) => toggle(name, () => hw.power[id], (v) => setPower(id, v), 'pw'));
const LK = [0, 1, 2, 3].map((i) => toggle(tr(`cable node-${i} ⇄ port ${i + 1}`, `câble node-${i} ⇄ port ${i + 1}`), () => hw.links[i], (v) => setLink(i, v), 'lk'));
const XR = toggle(tr('X-ray (see inside)', "Rayons X (voir l'intérieur)"), () => hw.xray, (v) => { hw.xray = v; S3.setHardware({xray: v}); });
const LB = toggle(tr('3D labels', 'Étiquettes 3D'), () => st.labels, (v) => { st.labels = v; $('#lblhost').hidden = !v; });
hwBox.append(h('h4', {}, tr('Power', 'Alimentation')), ...HW, h('h4', {}, tr('Cluster cables', 'Câbles du cluster')), ...LK, h('h4', {}, tr('View', 'Affichage')), XR, LB,
  pick(tr('Render quality', 'Qualité du rendu'), [[1, tr('balanced · 1×', 'équilibrée · 1×')], [1.5, tr('high · 1.5×', 'haute · 1.5×')], [2, 'HD · 2×']], () => st.quality, (v) => { st.quality = v; S3.renderer.setPixelRatio(Math.min(v, Math.max(1, devicePixelRatio))); onResize(); }));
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
  {title: tr('Alice & Bob (course, page 1)', 'Alice et Bob (cours, page 1)'), short: tr("Bob encrypts 'JEVOUSAIME' with Alice's public key (5141, 7) · 4 MPI ranks", "Bob chiffre 'JEVOUSAIME' avec la clé publique d'Alice (5141, 7) · 4 rangs MPI"), set: {scenario: 'alice', impl: 'mpi', p: 4, topo: 'single'}, view: 'die'},
  {title: tr("'HELLO' (Exercise 1)", "'HELLO' (Exercice 1)"), short: tr('p = 29, q = 37, r = 71: the key, then encrypt and decrypt, on one core', 'p = 29, q = 37, r = 71 : la clé, puis chiffrement et déchiffrement, sur un cœur'), set: {scenario: 'hello', impl: 'seq'}, view: 'die'},
  {title: tr('Key generation · 8 processes', 'Génération de clé · 8 processus'), short: tr('The master hands out rows of 16 candidates; the workers sieve and run Miller–Rabin', 'Le maître distribue des lignes de 16 candidats ; les travailleurs criblent et lancent Miller–Rabin'), set: {scenario: 'keygen', impl: 'mpi', p: 8, topo: 'single', bits: 1024, seed: 1, row: 16}, view: 'die'},
  {title: tr('Key generation · 12 processes', 'Génération de clé · 12 processus'), short: tr('The 4 efficiency cores are slower: watch them finish last', 'Les 4 cœurs E (efficacité) sont plus lents : regardez-les finir en dernier'), set: {scenario: 'keygen', impl: 'mpi', p: 12, topo: 'single', bits: 1024, seed: 1, row: 16}, view: 'die'},
  {title: tr('Many blocks on 8 processes', 'Nombreux blocs sur 8 processus'), short: tr('1 024 blocks of 1 024 bits: Scatterv, decrypt, Gatherv', '1 024 blocs de 1 024 bits : Scatterv, déchiffrement, Gatherv'), set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'single', bits: 1024, blocks: 1024}, view: 'die'},
  {title: tr('The same on a 4-node cluster', 'La même chose sur un cluster de 4 nœuds'), short: tr('Every message now crosses the 10 GbE switch (watch the port LEDs)', 'Chaque message traverse maintenant le commutateur 10 GbE (regardez les LED des ports)'), set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'cluster', bits: 2048, blocks: 128}, view: 'cluster'},
  {title: tr('Many blocks on the GPU', 'Nombreux blocs sur le GPU'), short: tr('16 384 blocks of 512 bits: one CUDA thread per block', '16 384 blocs de 512 bits : un thread CUDA par bloc'), set: {scenario: 'bulk', impl: 'cuda', bits: 512, blocks: 16384}, view: 't4'},
  {title: tr('The attack on 8 processes', "L'attaque sur 8 processus"), short: tr('Trial division of a 52-bit m, chunks of 65 536 divisors per rank', 'Divisions successives sur un m de 52 bits, tranches de 65 536 diviseurs par rang'), set: {scenario: 'attack', impl: 'mpi', p: 8, topo: 'single', abits: 52, seed: 1}, view: 'die'},
  {title: tr('The attack on the GPU', "L'attaque sur le GPU"), short: tr('A 62-bit m: one divisor per thread, 2²⁴ per launch', 'Un m de 62 bits : un diviseur par thread, 2²⁴ par lancement'), set: {scenario: 'attack', impl: 'cuda', abits: 62, seed: 1}, view: 'sm'},
];
let guidedOn = -1;
const guidedBtns = GUIDED.map((g, i) => h('button', {class: 'scb', type: 'button', onclick: () => runGuided(i)}, h('span', {class: 'n'}, String(i + 1)), h('span', {}, h('b', {}, g.title), h('small', {}, g.short))));
const tourB2 = h('button', {class: 'wide', type: 'button', onclick: () => { if (!tour) $('#tour').click(); }}, tr('▶  Play the auto tour (narrated)', '▶  Lancer la visite automatique (commentée)'));
const guidedBox = h('div', {}, h('h3', {}, tr('Scenarios', 'Scénarios')), h('p', {class: 'hint'}, tr('Each scenario shows one idea. Click one: it loads and runs on its own.', "Chaque scénario montre une idée. Cliquez sur l'un d'eux : il se charge et se lance tout seul.")), h('div', {class: 'scl'}, ...guidedBtns), tourB2);

// 1 · what to compute
const TASK = cardsOf([
  ['custom', tr('My message, my key', 'Mon message, ma clé'), tr('Choose p, q, r and a message: see the key, the encryption and the decryption.', 'Choisissez p, q, r et un message : voyez la clé, le chiffrement et le déchiffrement.')],
  ['keygen', tr('Generate a key', 'Générer une clé'), tr('Find two large primes p and q, then m, φ and s.', 'Trouver deux grands nombres premiers p et q, puis m, φ et s.')],
  ['bulk', tr('Encrypt & decrypt many blocks', 'Chiffrer et déchiffrer de nombreux blocs'), tr('The heavy part: thousands of modular exponentiations.', "La partie lourde : des milliers d'exponentiations modulaires.")],
  ['attack', tr('Break a key (the attack)', "Casser une clé (l'attaque)"), tr('Factor m by trial division to recover p, q and s.', 'Factoriser m par divisions successives pour retrouver p, q et s.')],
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
  custInfo.textContent = tr(`m = ${m} · φ(m) = ${phi} · blocks of ${String(m).length - 1} digits`, `m = ${m} · φ(m) = ${phi} · blocs de ${String(m).length - 1} chiffres`);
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
}}, tr('▶  Encrypt my message and run', '▶  Chiffrer mon message et lancer'));
const preset = (label, p, q, r, t) => h('button', {class: 'chip', type: 'button', onclick: () => { inP.value = p; inQ.value = q; inR.value = r; inM.value = t; custErr.textContent = custPreview() || ''; }}, label);
const custPane = h('div', {class: 'cpane'},
  h('div', {class: 'grid3'}, h('label', {}, 'p', inP), h('label', {}, 'q', inQ), h('label', {}, 'r', inR)),
  h('label', {class: 'ml'}, tr('Message (A–Z, digits, spaces)', 'Message (A–Z, chiffres, espaces)'), inM), custInfo, custErr,
  h('div', {class: 'chips'}, h('span', {class: 'hint'}, tr('Examples:', 'Exemples :')), preset(tr('Exercise 1', 'Exercice 1'), 29, 37, 71, 'HELLO'), preset(tr('Bigger key', 'Clé plus grande'), 1009, 1013, 65537, 'PARALLEL 2026')),
  applyCust);
const taskPane = h('div', {}, F.bits, F.seed, F.blocks, F.abits);

// 2 · which machine
const MACH = cardsOf([
  ['seq', tr('Sequential · 1 core', 'Séquentiel · 1 cœur'), tr('One process does everything, one step after the other.', "Un seul processus fait tout, une étape après l'autre.")],
  ['mpi', tr('MPI · up to 16 processes', "MPI · jusqu'à 16 processus"), tr('Several processes share the work and exchange messages (one Mac, or 4 Macs on a switch).', 'Plusieurs processus se partagent le travail et échangent des messages (un Mac, ou 4 Mac reliés par un commutateur).')],
  ['cuda', tr('CUDA GPU · Tesla T4', 'GPU CUDA · Tesla T4'), tr('Thousands of GPU threads: one per block, candidate or divisor.', 'Des milliers de threads GPU : un par bloc, par candidat ou par diviseur.')],
], () => st.impl, (v) => { st.impl = v; autoPlay = true; refresh(); });
const seqNote = h('p', {class: 'hint'}, tr('Nothing to tune: the reference program, run on one performance core.', 'Rien à régler : le programme de référence, exécuté sur un cœur performance.'));
const cudaNote = h('p', {class: 'hint'}, tr('Nothing to tune: the program runs on the Tesla T4 of Google Colab; the host CPU only copies and launches.', 'Rien à régler : le programme tourne sur le Tesla T4 de Google Colab ; le CPU hôte ne fait que copier et lancer.'));

// 4 · run
const runBig = h('button', {class: 'go big', type: 'button', onclick: () => { stopTour(); st.playing ? (st.playing = false) : play(); }}, tr('▶  Run', '▶  Lancer'));
const resetSmall = h('button', {class: 'wide', type: 'button', onclick: () => $('#reset').click()}, tr('⟲  Reset', '⟲  Réinitialiser'));

const modeSeg = h('div', {class: 'seg modes'},
  h('button', {type: 'button', 'data-m': 'guided', onclick: () => setConMode('guided')}, tr('Guided scenarios', 'Scénarios guidés')),
  h('button', {type: 'button', 'data-m': 'own', onclick: () => setConMode('own')}, tr('My own setup', 'Ma configuration')));
const ownBox = h('div', {},
  stepBox(1, tr('What to compute', 'Que calculer'), '', TASK, custPane, taskPane),
  stepBox(2, tr('Which machine', 'Quelle machine'), '', MACH),
  stepBox(3, tr('Its settings', 'Ses réglages'), '', seqNote, cudaNote, F.topo, F.p, F.row),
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
  stepBox(4, tr('Run', 'Exécution'), tr('Watch the machines; the bar at the bottom says what happens, and explains the result at the end.', 'Observez les machines ; la barre du bas indique ce qui se passe et explique le résultat à la fin.'), runBig, resetSmall),
  h('div', {class: 'field'}, h('label', {}, tr('The same run in the terminal', 'La même exécution dans le terminal')), cmd),
  h('details', {class: 'more'}, h('summary', {}, tr('Hardware & view', 'Matériel et affichage')), hwBox),
);
setConMode('guided');
custErr.textContent = custPreview() || '';

// ------------------------------------------------------------------------------------------------ right panel
$('#right').innerHTML = `
  <h3>${tr('Telemetry', 'Télémétrie')}</h3>
  <div class="clock"><div class="big" id="clk">0.000 ms</div><div class="sub" id="clk2"></div><div class="bar"><i id="prog"></i></div><div class="phase" id="phase">${tr('ready', 'prêt')}</div></div>
  <div class="lanes" id="lanes"></div>
  <div class="ctr" id="ctr"></div>
  <h3>${tr('Result', 'Résultat')} <small>${tr('actual numbers', 'valeurs réelles')}</small></h3>
  <div class="res" id="res"></div>
  <h3>${tr('Same run on each implementation', 'Même exécution sur chaque implémentation')} <small>${tr('model, s', 'modèle, s')}</small></h3>
  <div class="cmp" id="cmp"></div>`;

// views: inside views switch the x-ray on, outside views switch it off
const INSIDE = new Set(['die', 'server', 't4', 'gpudie', 'sm']);
function go(id, dur) {
  hw.xray = INSIDE.has(id);
  S3.setHardware({xray: hw.xray});
  S3.flyTo(id, dur);
  syncPanel();
}
const VIEWS = [['lab', tr('Lab', 'Labo')], ['overview', tr('Bench', 'Banc')], ['die', tr('M4 Pro die', 'Puce M4 Pro')], ['cluster', 'Cluster'], ['switch', tr('Switch', 'Commutateur')], ['server', tr('GPU node', 'Nœud GPU')], ['t4', 'Tesla T4'], ['gpudie', tr('TU104 die', 'Puce TU104')], ['sm', tr('SM lanes', 'Voies du SM')]];
VIEWS.forEach(([id, name], i) => $('#views').append(h('button', {title: tr(`view ${i + 1}`, `vue ${i + 1}`), onclick: () => { stopTour(); go(id); }}, h('kbd', {}, String(i + 1)), name)));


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
    toast(tr(`${id === 'gpu' ? 'GPU node' : id === 'switch' ? 'switch' : id.replace('node', 'node-')} powering on…`, `${id === 'gpu' ? 'nœud GPU' : id === 'switch' ? 'commutateur' : id.replace('node', 'node-')} en cours de démarrage…`), 'info', 1800);
  }
  S3.setHardware({power: hw.power});
  if (!v) checkFault(id === 'gpu' ? tr(`GPU node powered off — <b>cudaErrorDevicesUnavailable</b>: the CUDA context is lost, the command exits.`, `nœud GPU éteint — <b>cudaErrorDevicesUnavailable</b> : le contexte CUDA est perdu, la commande s'arrête.`)
    : id === 'switch' ? tr(`switch powered off — every inter-node TCP link drops. <b>Open MPI aborts the whole job</b> (MPI has no fault tolerance by default).`, `commutateur éteint — tous les liens TCP entre nœuds tombent. <b>Open MPI interrompt toute l'exécution</b> (MPI n'a pas de tolérance aux pannes par défaut).`)
      : tr(`${id.replace('node', 'node-')} powered off — its ranks die. <b>prterun</b>: "a process exited unexpectedly", MPI_ABORT kills the other ranks.`, `${id.replace('node', 'node-')} éteint — ses rangs meurent. <b>prterun</b> : "a process exited unexpectedly", MPI_ABORT tue les autres rangs.`), 'power', id);
}
function setLink(i, v) {
  hw.links[i] = v;
  S3.setHardware({links: hw.links});
  if (!v) checkFault(tr(`cable of node-${i} unplugged — the ranks on node-${i} are unreachable; the next MPI call that needs them never completes, <b>Open MPI aborts the job</b>.`, `câble de node-${i} débranché — les rangs de node-${i} sont injoignables ; le prochain appel MPI qui en a besoin ne se termine jamais, <b>Open MPI interrompt l'exécution</b>.`), 'link', i);
}
function checkFault(msg, kind, id) {
  if (!st.S || st.aborted) return;
  const n = needs();
  const hit = kind === 'power' ? n.power.includes(id) : n.links.includes(id);
  if (!hit) return;
  if (st.t > 0 && st.t < st.S.duration) {
    st.aborted = {t: st.t, msg};
    st.playing = false;
    toast(tr(`<b>Job aborted at ${fmtT(st.t)}</b> — ${msg}`, `<b>Exécution interrompue à ${fmtT(st.t)}</b> — ${msg}`), 'err', 9000);
  }
}
function validate() {
  const n = needs();
  for (const id of n.power) {
    if (!hw.power[id]) {
      const nm = id === 'gpu' ? tr('the GPU node', 'le nœud GPU') : id === 'switch' ? tr('the 10 GbE switch', 'le commutateur 10 GbE') : id.replace('node', 'node-');
      return tr(`${nm} is off. Switch it on (Hardware panel, or click its ⏻ button in 3D).`, `${nm} est éteint. Allumez-le (panneau Matériel et affichage, ou bouton ⏻ en 3D).`);
    }
    if (!ready(id)) return tr(`${id.replace('node', 'node-')} is still booting…`, `${id.replace('node', 'node-')} est encore en cours de démarrage…`);
  }
  for (const i of n.links) if (!hw.links[i]) return tr(`the cable of node-${i} is unplugged: mpirun cannot start a daemon on it (“ssh: connect to host node-${i}: No route to host”).`, `le câble de node-${i} est débranché : mpirun ne peut pas y lancer de démon (“ssh: connect to host node-${i}: No route to host”).`);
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
  if (r.scenario === 'custom') return tr(`# p = ${st.custom.p}, q = ${st.custom.q}, r = ${st.custom.r}: the method of ./bin/rsa_seq demo (which uses the course values)`, `# p = ${st.custom.p}, q = ${st.custom.q}, r = ${st.custom.r} : la méthode de ./bin/rsa_seq demo (qui utilise les valeurs du cours)`);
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
  for (const id of n.power) if (!hw.power[id] || !ready(id)) { if (!hw.power[id]) on.push(id === 'gpu' ? tr('GPU node', 'nœud GPU') : id === 'switch' ? tr('switch', 'commutateur') : id.replace('node', 'node-')); hw.power[id] = true; st.boot[id] = 0; }
  for (const i of n.links) if (!hw.links[i]) { hw.links[i] = true; on.push(tr(`cable of node-${i}`, `câble de node-${i}`)); }
  if (on.length) {
    S3.setHardware({power: hw.power, links: hw.links});
    toast(tr(`Switched on for this run: <b>${on.join(', ')}</b>`, `Allumé pour cette exécution : <b>${on.join(', ')}</b>`), 'info', 3200);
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
  S.lanes.forEach((ln, i) => L.append(h('div', {class: 'ln', 'data-i': i}, h('b', {}, ln.label.replace(/^(rank|rang) /, 'r')), h('i', {}, ln.id === 'host' || ln.id === 'pcie' || ln.id === 'gpu' ? '' : `${S.topo === 'cluster' ? 'node-' + ln.node + ' · ' : ''}${tr(`${ln.type}-core ${ln.type === 'E' ? ln.core - 8 : ln.core}`, `cœur ${ln.type} ${ln.type === 'E' ? ln.core - 8 : ln.core}`)}`), h('span', {class: 'u'}))));
  // compare bars (model), with measured value when this exact configuration was benchmarked
  const c = S.cmp;
  const max = Math.max(...Object.values(c).filter(Number.isFinite));
  const meas = measuredFor(runOf());
  $('#cmp').innerHTML = ['seq', 'mpi', 'cuda'].map((k) => {
    const v = c[k];
    const m = meas[k];
    return `<div class="cb ${k === st.impl ? 'on' : ''}"><span>${k === 'mpi' ? `MPI p=${st.p}` : k === 'seq' ? tr('sequential', 'séquentiel') : 'CUDA T4'}</span><div><i class="${k}" style="width:${(100 * v) / max}%"></i></div><b>${fmtT(v)}</b>${m ? `<em title="${tr('measured', 'mesuré')}">${tr('meas.', 'mes.')} ${fmtT(m)}</em>` : '<em></em>'}</div>`;
  }).join('') + `<p class="note">${st.impl === 'mpi' ? `${tr('speedup vs sequential:', 'accélération / séquentiel :')} <b>${(c.seq / c.mpi).toFixed(2)}×</b>` : st.impl === 'cuda' ? `${tr('speedup vs sequential:', 'accélération / séquentiel :')} <b>${(c.seq / c.cuda).toFixed(2)}×</b>` : tr('baseline', 'référence')} · ${tr('costs calibrated on the measured runs', 'coûts calibrés sur les exécutions mesurées')}</p>`;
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
  $('#clk2').innerHTML = tr(`of ${fmtT(S.duration)} machine time · slow motion: 1 s on screen = ${fmtT(rate)}`, `sur ${fmtT(S.duration)} de temps machine · ralenti : 1 s à l'écran = ${fmtT(rate)}`);
  $('#prog').style.width = `${(100 * Math.min(t, S.duration)) / S.duration}%`;
  const ph = S.phases.find((p) => t >= p.t0 && t <= p.t1);
  $('#phase').innerHTML = st.aborted ? `<b class="ab">${tr('ABORTED', 'INTERROMPU')}</b>` : t >= S.duration ? `<b class="ok">${tr('✓ done', '✓ terminé')}</b>` : ph ? ph.name : t === 0 ? tr('ready — press Run', 'prêt — appuyez sur Lancer') : '';
  // lanes
  $('#lanes').querySelectorAll('.ln').forEach((el) => {
    const i = +el.dataset.i;
    const s = S.stateAt(i, t);
    const type = s ? s.type : 'idle';
    el.style.setProperty('--c', `#${(COL[type] || COL.idle).getHexString()}`);
    el.classList.toggle('act', type !== 'idle');
    el.querySelector('.u').textContent = s ? s.label : t >= S.duration ? tr('done', 'terminé') : tr('idle', 'inactif');
  });
  // counters
  const c = S.c;
  const rows = [
    [tr('MPI messages', 'messages MPI'), S.impl === 'mpi' ? fmtN(c.msgs.at(t)) : '—'],
    [S.impl === 'cuda' ? tr('PCIe copies', 'copies PCIe') : tr('bytes moved', 'octets transférés'), S.impl === 'cuda' ? fmtN(c.copies.at(t)) : fmtB(c.bytes.at(t))],
  ];
  if (S.run.scenario === 'keygen') rows.push([tr('candidates tested', 'candidats testés'), fmtN(c.cands.at(t))], [tr('Miller–Rabin tests', 'tests de Miller–Rabin'), fmtN(c.mr.at(t))]);
  if (['bulk', 'alice', 'hello', 'custom'].includes(S.run.scenario)) rows.push([tr('blocks processed (enc+dec)', 'blocs traités (chiff.+déchiff.)'), fmtN(c.blocks.at(t))], [S.impl === 'cuda' ? tr('bytes over PCIe', 'octets via PCIe') : tr('link', 'lien'), S.impl === 'cuda' ? fmtB(c.bytes.at(t)) : S.impl === 'mpi' ? (S.topo === 'cluster' ? LINKS.net.name : LINKS.shm.name) : '—']);
  if (S.run.scenario === 'attack') rows.push(['divisions', fmtN(c.divs.at(t))], [tr('rate', 'débit'), t > 0 ? `${fmtN(c.divs.at(t) / t)}/s` : '—']);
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
    return row(tr('public key (m, r)', 'clé publique (m, r)'), `(${C.m}, ${C.r})`, shown('key')) + row(tr('private key (m, s)', 'clé privée (m, s)'), `(${C.m}, ${C.sCourse})`, shown('key')) +
      row(`message '${C.plain}'`, C.blocks.map(pd).join(' '), shown('plain')) +
      row(tr('ciphertext', 'texte chiffré'), C.cipher.map((c) => String(c).padStart(C.width, '0')).join(' '), shown('cipher')) +
      row(tr('decrypted', 'déchiffré'), `${C.back.map(pd).join(' ')} → '${C.decoded || C.plain}'`, shown('back')) +
      (C.euclid2 ? row(tr('Euclid (4090, 453), p. 3', 'Euclide (4090, 453), p. 3'), `1 = ${C.euclid2.u}·4090 + ${C.euclid2.v}·453`, shown('euclid2')) : '');
  }
  if (r.scenario === 'keygen') {
    const K = D.key;
    return row(tr('start p', 'start de p'), R.hex(K.P.start, 24), true) + row(`p = start + 2·${K.P.k}`, R.hex(K.p, 24), shown('p')) +
      row(`q = start + 2·${K.Q.k}`, R.hex(K.q, 24), shown('q')) + row(`m = p·q (${K.n.toString(2).length} bits)`, R.hex(K.n, 24), shown('key')) +
      row('s = 65537⁻¹ mod φ', R.hex(K.d, 24), shown('key'));
  }
  if (r.scenario === 'bulk') {
    return row(tr('blocks', 'blocs'), `${r.blocks} × ${r.bits} bits (${fmtB(r.blocks * r.bits / 8)})`) + row(tr('encryption (r = 65537)', 'chiffrement (r = 65537)'), fmtT(S.tEnc), shown('enc')) +
      row(tr('decryption (s full size)', 'déchiffrement (s pleine taille)'), fmtT(S.tDec), shown('dec')) + row(tr('throughput (decrypt)', 'débit (déchiffrement)'), `${fmtN(r.blocks / S.tDec)} ${tr('blocks/s', 'blocs/s')}`, shown('dec'));
  }
  const sp = D.semi;
  return row(tr(`m (${sp.bits} bits, public)`, `m (${sp.bits} bits, public)`), String(sp.m)) + row('√m', String(BigInt(Math.floor(Math.sqrt(Number(sp.m)))))) +
    row(tr('p (smallest factor)', 'p (plus petit facteur)'), String(sp.p), shown('factor')) + row('q = m / p', String(sp.q), shown('factor')) +
    row(tr('→ φ(m), s recovered', '→ φ(m), s retrouvés'), tr('private key broken', 'clé privée cassée'), shown('factor'));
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
  el.innerHTML = group(tr('Decryption of many blocks — speedup vs sequential', 'Déchiffrement de nombreux blocs — accélération / séquentiel'), tr('M4 Pro, MPI p processes (min of 2 reps) · T4: one thread per block', 'M4 Pro, MPI p processus (minimum de 2 répétitions) · T4 : un thread par bloc'), sp.bulk, [tr('key', 'clé'), tr('blocks', 'blocs'), tr('seq', 'séq'), 'p=4', 'p=8', 'p=12', 'T4']) +
    group(tr('Key generation (prime search)', 'Génération de clé (recherche de nombres premiers)'), tr('mean of 8 seeds (CPU) / 5 seeds (T4) — same primes everywhere', 'moyenne sur 8 graines (CPU) / 5 graines (T4) — mêmes nombres premiers partout'), sp.keygen, [tr('key', 'clé'), tr('seq', 'séq'), 'p=4', 'p=8', 'p=12', 'T4']) +
    group(tr('Attack: trial division of m', 'Attaque : divisions successives sur m'), tr('smallest factor d ≈ √m — d/2 divisions', 'plus petit facteur d ≈ √m — d/2 divisions'), sp.attack, ['m', tr('seq', 'séq'), 'p=4', 'p=8', 'p=12', 'T4']);
})();

// complexity + expmod tabs (complexity.js, expmod.js)
const CX = mountComplexity($('#cx'));
const EM = mountExpmod($('#em'));
const EM_PRESET = {
  hello: {a: 726n, y: 71n, n: 1073n, label: tr("'HELLO' block 1: 726^71 mod 1073", "'HELLO' bloc 1 : 726^71 mod 1073")},
  alice: {a: 10n, y: 7n, n: 5141n, label: tr('Bob, block 010: 10^7 mod 5141', 'Bob, bloc 010 : 10^7 mod 5141')},
};
let lastEm = '';
function syncTabs() {
  try { CX.update(runOf()); } catch (e) { console.warn(e); }
  let pr = EM_PRESET[st.scenario];
  const C = st.S?.run?.data?.course;
  if (st.scenario === 'custom' && C) pr = {a: C.blocks[0], y: C.r, n: C.m, label: tr(`your block 1: ${C.blocks[0]}^${C.r} mod ${C.m}`, `votre bloc 1 : ${C.blocks[0]}^${C.r} mod ${C.m}`)};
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
$('#lang').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.lang !== LANG) setLang(b.dataset.lang); });
function play() {
  const err = validate();
  if (err) { toast(tr(`<b>Cannot start the run</b> — ${err}`, `<b>Impossible de lancer l'exécution</b> — ${err}`)); return; }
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
  {view: 'lab', set: {}, cap: tr('The lab: one desk, four Mac minis (M4 Pro), a 10 GbE switch and the GPU node with a Tesla T4; the monitor shows the live MPI / CUDA calls of the run. The bench: four Mac minis (M4 Pro), a 10 GbE switch and the GPU node with a Tesla T4. node-0 is the machine all MPI numbers were measured on.', "Le labo : un bureau, quatre Mac mini (M4 Pro), un commutateur 10 GbE et le nœud GPU avec un Tesla T4 ; l'écran affiche en direct les appels MPI / CUDA de l'exécution. node-0 est la machine sur laquelle toutes les mesures MPI ont été faites."), dur: 6},
  {view: 'die', set: {scenario: 'alice', impl: 'mpi', p: 4, topo: 'single'}, run: true, cap: tr("Course scenario: Bob encrypts 'JEVOUSAIME' with Alice's public key (5141, 7). MPI_Scatterv sends the 7 blocks to 4 ranks on the P-cores; Alice decrypts with s = 4279.", "Scénario du cours : Bob chiffre 'JEVOUSAIME' avec la clé publique d'Alice (5141, 7). MPI_Scatterv envoie les 7 blocs à 4 rangs sur les cœurs P ; Alice déchiffre avec s = 4279."), dur: 9},
  {view: 'die', set: {scenario: 'keygen', impl: 'mpi', p: 12, topo: 'single', bits: 1024, seed: 1}, run: true, cap: tr('Key generation, 12 processes: rank 0 is the master, it hands out rows of 16 candidates; the workers sieve and run Miller–Rabin. The 4 E-cores are slower — watch them finish last.', 'Génération de clé, 12 processus : le rang 0 est le maître, il distribue des lignes de 16 candidats ; les travailleurs criblent et lancent Miller–Rabin. Les 4 cœurs E sont plus lents — regardez-les finir en dernier.'), dur: 10},
  {view: 'cluster', set: {scenario: 'bulk', impl: 'mpi', p: 8, topo: 'cluster', bits: 2048, blocks: 128}, power: ['node1', 'node2', 'node3', 'switch'], run: true, cap: tr('Same program on a 4-node cluster: ranks are spread with --map-by node, every Scatterv/Gatherv message now crosses the switch (port LEDs blink).', 'Même programme sur un cluster de 4 nœuds : les rangs sont répartis avec --map-by node, chaque message Scatterv/Gatherv traverse maintenant le commutateur (les LED des ports clignotent).'), dur: 10},
  {view: 'switch', cap: tr('Pull a cable (click a plug) or flip the switch power while a run is going: Open MPI has no fault tolerance, the job aborts.', "Débranchez un câble (cliquez sur une prise) ou coupez l'alimentation du commutateur pendant une exécution : Open MPI n'a pas de tolérance aux pannes, l'exécution s'interrompt."), dur: 6},
  {view: 't4', set: {scenario: 'bulk', impl: 'cuda', bits: 512, blocks: 16384}, run: true, cap: tr('CUDA: the blocks are copied over PCIe, one thread per block runs the same square-and-multiply, results are copied back.', 'CUDA : les blocs sont copiés via PCIe, un thread par bloc exécute le même square-and-multiply, les résultats sont recopiés.'), dur: 8},
  {view: 'gpudie', cap: tr('The TU104 die: 6 GPCs × 8 SMs, 40 enabled on the T4. 16384 threads fill every SM.', 'La puce TU104 : 6 GPC × 8 SM, dont 40 activés sur le T4. 16384 threads remplissent tous les SM.'), dur: 7},
  {view: 'sm', set: {scenario: 'attack', impl: 'cuda', abits: 62}, run: true, cap: tr('One SM up close: 4 partitions × 16 FP32 lanes. The attack launches 1024 × 256 threads per kernel, one trial divisor each.', "Un SM vu de près : 4 partitions × 16 voies FP32. L'attaque lance 1024 × 256 threads par kernel, un diviseur à tester chacun."), dur: 9},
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
const IMPL_TXT = (S) => S.impl === 'mpi' ? tr(`${S.run.p} MPI process${S.run.p > 1 ? 'es' : ''}${S.topo === 'cluster' ? ' on 4 nodes' : ''}`, `${S.run.p} processus MPI${S.topo === 'cluster' ? ' sur 4 nœuds' : ''}`) : S.impl === 'cuda' ? tr('the Tesla T4', 'le Tesla T4') : tr('one core', 'un cœur');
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
  if (st.aborted) return setNarr(tr('Job aborted', 'Exécution interrompue'), st.aborted.msg, tr('Without fault tolerance one lost process or link ends the whole MPI job. Switch it back on (Hardware & view) and run again.', "Sans tolérance aux pannes, un seul processus ou lien perdu met fin à toute l'exécution MPI. Rallumez-le (Matériel et affichage) et relancez."), 'bad');
  if (done) {
    if (!wasDone) { wasDone = true; $('#caption').hidden = !tour; }
    return setNarr(tr('Finished · the answer', 'Terminé · la réponse'), ...answer(S), 'result');
  }
  if (t <= 0 && !st.playing) {
    const what = sc === 'keygen' ? tr(`find two ${r.bits / 2}-bit primes and build a ${r.bits}-bit key`, `trouver deux nombres premiers de ${r.bits / 2} bits et construire une clé de ${r.bits} bits`) : sc === 'bulk' ? tr(`encrypt then decrypt ${r.blocks.toLocaleString('en-US')} blocks of ${r.bits} bits`, `chiffrer puis déchiffrer ${r.blocks.toLocaleString('en-US')} blocs de ${r.bits} bits`) : sc === 'attack' ? tr(`factor a ${r.abits}-bit m by trial division`, `factoriser un m de ${r.abits} bits par divisions successives`) : tr(`build the key, encrypt '${esc(D.course.plain)}' and decrypt it`, `construire la clé, chiffrer '${esc(D.course.plain)}' puis le déchiffrer`);
    return setNarr(tr('Ready', 'Prêt'), tr(`Press <b>▶ Run</b> (or Space): ${IMPL_TXT(S)} will ${what}.`, `Appuyez sur <b>▶ Lancer</b> (ou Espace) : ${IMPL_TXT(S)} ${S.impl === 'mpi' && r.p > 1 ? 'vont' : 'va'} ${what}.`), `$ ${esc(cliFor(r))}`);
  }
  const ph = S.phases.find((p) => t >= p.t0 && t <= p.t1) || S.phases[0];
  const lc = laneCounts(S, t);
  const who = S.impl === 'mpi' && r.p > 1 ? tr(` · now: <b>${lc.compute}</b> computing, <b>${lc.comm}</b> sending, <b>${lc.wait}</b> waiting`, ` · en ce moment : <b>${lc.compute}</b> en calcul, <b>${lc.comm}</b> en envoi, <b>${lc.wait}</b> en attente`) : S.impl === 'cuda' ? tr(` · now: ${lc.comm ? 'copying over PCIe' : lc.compute ? 'GPU kernels running' : 'host'}`, ` · en ce moment : ${lc.comm ? 'copie via PCIe' : lc.compute ? 'kernels GPU en cours' : 'hôte'}`) : '';
  if (sc === 'custom' || sc === 'hello' || sc === 'alice') {
    const C = D.course;
    const dec = /decrypt|déchiffr/.test(ph.name);
    const how = S.impl === 'mpi' ? tr(' MPI_Scatterv gives each rank its share of the blocks; MPI_Gatherv brings the results back to rank 0.', ' MPI_Scatterv donne à chaque rang sa part des blocs ; MPI_Gatherv ramène les résultats au rang 0.') : S.impl === 'cuda' ? tr(' The blocks are copied to the GPU, one thread per block, and copied back.', ' Les blocs sont copiés vers le GPU, un thread par bloc, puis recopiés.') : tr(' One block after the other.', " Un bloc après l'autre.");
    const text = dec
      ? tr(`Decryption: every block C becomes B = C<sup>${C.sCourse}</sup> mod ${C.m}. The private exponent s undoes r because r·s ≡ 1 (mod φ).${how}`, `Déchiffrement : chaque bloc C devient B = C<sup>${C.sCourse}</sup> mod ${C.m}. L'exposant privé s annule r car r·s ≡ 1 (mod φ).${how}`)
      : tr(`Encryption: every block B becomes C = B<sup>${C.r}</sup> mod ${C.m}, computed by square and multiply (read the bits of ${C.r}: square at each bit, multiply when it is 1).${how}`, `Chiffrement : chaque bloc B devient C = B<sup>${C.r}</sup> mod ${C.m}, calculé par carré et multiplication (on lit les bits de ${C.r} : carré à chaque bit, multiplication quand il vaut 1).${how}`);
    return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, text, last);
  }
  if (sc === 'keygen') {
    const which = /q/.test(ph.name) ? 'q' : 'p';
    const how = S.impl === 'mpi' ? tr(`Rank 0 (the master) hands out rows of ${r.row} candidates (start, start + 2, …); each worker sieves its row by the small primes and runs Miller–Rabin on the survivors. The smallest prime found wins, so the key is the same as on one core.`, `Le rang 0 (le maître) distribue des lignes de ${r.row} candidats (start, start + 2, …) ; chaque travailleur crible sa ligne par les petits nombres premiers et applique Miller–Rabin aux survivants. Le plus petit nombre premier trouvé l'emporte, donc la clé est la même que sur un cœur.`)
      : S.impl === 'cuda' ? tr('The GPU tests a whole batch of candidates at once: a sieve kernel, then a Miller–Rabin kernel, one thread per candidate; atomicMin keeps the smallest prime.', 'Le GPU teste tout un lot de candidats à la fois : un kernel de crible, puis un kernel Miller–Rabin, un thread par candidat ; atomicMin garde le plus petit nombre premier.')
        : tr('One core tests start, start + 2, start + 4, …: a cheap sieve by the primes below 2000 first, then Miller–Rabin with 20 bases on the survivors.', "Un cœur teste start, start + 2, start + 4, … : d'abord un crible peu coûteux par les nombres premiers inférieurs à 2000, puis Miller–Rabin avec 20 bases sur les survivants.");
    return setNarr(tr(`Searching the prime ${which}${who.replace(/<[^>]+>/g, '')}`, `Recherche du nombre premier ${which}${who.replace(/<[^>]+>/g, '')}`), tr(`${how} <span class="mono">${fmtN(S.c.cands.at(t))} candidates, ${fmtN(S.c.mr.at(t))} Miller–Rabin tests so far.</span>`, `${how} <span class="mono">${fmtN(S.c.cands.at(t))} candidats, ${fmtN(S.c.mr.at(t))} tests de Miller–Rabin jusqu'ici.</span>`), last);
  }
  if (sc === 'bulk') {
    const dec = /decrypt|déchiffr/.test(ph.name);
    const how = S.impl === 'mpi' ? tr(`MPI_Scatterv splits the ${r.blocks.toLocaleString('en-US')} blocks among the ${r.p} ranks; each works on its share; MPI_Gatherv collects the results on rank 0.`, `MPI_Scatterv répartit les ${r.blocks.toLocaleString('en-US')} blocs entre les ${r.p} rangs ; chacun traite sa part ; MPI_Gatherv rassemble les résultats sur le rang 0.`)
      : S.impl === 'cuda' ? tr('The blocks cross PCIe to the GPU; one thread per block runs the same square and multiply; the results cross back.', 'Les blocs traversent le PCIe vers le GPU ; un thread par bloc exécute le même carré et multiplication ; les résultats reviennent.') : tr('One core does every block, one after the other.', "Un cœur traite tous les blocs, l'un après l'autre.");
    return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, `${dec ? tr(`Decryption: C<sup>s</sup> mod m with the full-size private exponent (about 1.5 × ${r.bits} modular multiplications per block): the expensive part.`, `Déchiffrement : C<sup>s</sup> mod m avec l'exposant privé pleine taille (environ 1.5 × ${r.bits} multiplications modulaires par bloc) : la partie coûteuse.`) : tr('Encryption: B<sup>65537</sup> mod m, only 17 modular multiplications per block (65537 = 2¹⁶ + 1).', 'Chiffrement : B<sup>65537</sup> mod m, seulement 17 multiplications modulaires par bloc (65537 = 2¹⁶ + 1).')} ${how} <span class="mono">${fmtN(S.c.blocks.at(t))} ${tr('blocks done.', 'blocs traités.')}</span>`, last);
  }
  const how = S.impl === 'mpi' ? tr(`each rank takes its own chunks of 65 536 odd divisors in turn; after every round MPI_Allreduce(MIN) tells all ranks whether someone found a factor.`, `chaque rang prend à son tour ses propres tranches de 65 536 diviseurs impairs ; après chaque tour, MPI_Allreduce(MIN) indique à tous les rangs si l'un d'eux a trouvé un facteur.`) : S.impl === 'cuda' ? tr('each launch gives one odd divisor to each of 2²⁴ threads; atomicMin keeps the smallest divisor found.', 'chaque lancement donne un diviseur impair à chacun des 2²⁴ threads ; atomicMin garde le plus petit diviseur trouvé.') : tr('one core divides m by 3, 5, 7, 9, … until a division leaves no remainder.', "un cœur divise m par 3, 5, 7, 9, … jusqu'à ce qu'une division ne laisse aucun reste.");
  return setNarr(`${ph.name}${who.replace(/<[^>]+>/g, '')}`, tr(`Trial division: ${how} <span class="mono">${fmtN(S.c.divs.at(t))} divisions so far.</span>`, `Divisions successives : ${how} <span class="mono">${fmtN(S.c.divs.at(t))} divisions jusqu'ici.</span>`), last);
}
function answer(S) {
  const r = S.run, D = r.data, sc = r.scenario;
  const acts = (em) => `<div class="ract">${em ? `<button data-act="em" class="pk">${tr('Follow one block step by step', 'Suivre un bloc pas à pas')}</button>` : ''}<button data-act="replay">${tr('Replay the end', 'Revoir la fin')}</button><button data-act="again">${tr('Run everything again', 'Tout relancer')}</button><button data-act="bench">${tr('Measured numbers', 'Mesures réelles')}</button></div>`;
  const sp = S.cmp && S.impl !== 'seq' && Number.isFinite(S.cmp.seq) ? S.cmp.seq / S.cmp[S.impl] : null;
  const time = tr(`${IMPL_TXT(S)}: ${fmtT(S.duration)}${sp ? ` · ${sp.toFixed(1)}× the speed of one core${sp < 1 ? ' (too little work: the messages and copies cost more than the computing)' : ''}` : ''}`,
    `${IMPL_TXT(S)} : ${fmtT(S.duration)}${sp ? ` · ${sp.toFixed(1)}× la vitesse d'un cœur${sp < 1 ? ' (trop peu de travail : les messages et les copies coûtent plus que le calcul)' : ''}` : ''}`);
  if (sc === 'custom' || sc === 'hello' || sc === 'alice') {
    const C = D.course, w = C.bw || 3;
    const back = C.decoded || C.plain;
    const codes = C.codes ? C.codes.join(' ') : C.digits.match(/../g).join(' ');
    const head = tr(`'<b>${esc(C.plain)}</b>' was encrypted and decrypted back to '<b class="ok">${esc(back)}</b>' · ${time}`, `'<b>${esc(C.plain)}</b>' a été chiffré, puis déchiffré : on retrouve '<b class="ok">${esc(back)}</b>' · ${time}`);
    const det = chain(`'${esc(C.plain)}'`, '→', `codes ${codes}`, '→', tr(`blocks of ${w} digits ${bl(C.blocks, w)}`, `blocs de ${w} chiffres ${bl(C.blocks, w)}`), '→', `C = B<sup>${C.r}</sup> mod ${C.m}`, '→', bl(C.cipher, C.width), '→', `B = C<sup>${C.sCourse}</sup> mod ${C.m}`, '→', bl(C.back, w), '→', `'${esc(back)}'`) +
      `<div class="kline">${tr('The key:', 'La clé :')} m = p·q = ${C.p}·${C.q} = <b>${C.m}</b> · φ(m) = (p − 1)(q − 1) = ${C.phi} · r = ${C.r} · s = r⁻¹ mod φ = <b>${C.sCourse}</b>` +
      ` (${tr('extended Euclid:', 'Euclide étendu :')} ${C.euclid.slice(0, 4).map(esc).join(' ; ')}${C.euclid.length > 4 ? ' ; …' : ''}). ${tr('Check:', 'Vérification :')} r·s = ${C.r * C.sCourse} = ${(C.r * C.sCourse) / C.phi}·${C.phi} + ${(C.r * C.sCourse) % C.phi} ≡ 1 (mod φ), ${tr('so', 'donc')} (B<sup>r</sup>)<sup>s</sup> ≡ B (mod m).</div>` + acts(true);
    return [head, det];
  }
  if (sc === 'keygen') {
    const K = D.key;
    const sieved = (X) => X.cands.slice(0, X.k + 1).filter((c) => c.killer).length;
    const mr = (X) => X.cands.slice(0, X.k + 1).filter((c) => c.mr).length;
    const head = tr(`A ${r.bits}-bit key: m = p·q with p and q of ${r.bits / 2} bits · ${time}`, `Une clé de ${r.bits} bits : m = p·q avec p et q de ${r.bits / 2} bits · ${time}`);
    const det = chain(tr('random odd start', 'start impair aléatoire'), '→', tr(`start, +2, +4, … (${K.P.k + 1} candidates)`, `start, +2, +4, … (${K.P.k + 1} candidats)`), '→', tr(`sieve removed ${sieved(K.P)}`, `${sieved(K.P)} éliminés par le crible`), '→', tr(`Miller–Rabin on ${mr(K.P)}`, `Miller–Rabin sur ${mr(K.P)}`), '→', `p = <code>${short(R.hex(K.p))}</code>`) +
      chain(tr('next start', 'start suivant'), '→', tr(`${K.Q.k + 1} candidates`, `${K.Q.k + 1} candidats`), '→', tr(`sieve removed ${sieved(K.Q)}`, `${sieved(K.Q)} éliminés par le crible`), '→', tr(`Miller–Rabin on ${mr(K.Q)}`, `Miller–Rabin sur ${mr(K.Q)}`), '→', `q = <code>${short(R.hex(K.q))}</code>`) +
      chain(`m = p·q (${K.n.toString(2).length} bits)`, '→', 'φ = (p − 1)(q − 1)', '→', `s = 65537⁻¹ mod φ = <code>${short(R.hex(K.d))}</code>`) +
      `<div class="kline">${tr(`Every implementation tests the same candidates from the same start, so the C programs (sequential, MPI, CUDA) write the same key file for seed ${r.seed}.${S.impl === 'mpi' ? ' With MPI the rows are tested in parallel; the master keeps the smallest prime.' : ''}`, `Toutes les implémentations testent les mêmes candidats à partir du même start, donc les programmes C (séquentiel, MPI, CUDA) écrivent le même fichier de clé pour la graine ${r.seed}.${S.impl === 'mpi' ? ' Avec MPI, les lignes sont testées en parallèle ; le maître garde le plus petit nombre premier.' : ''}`)}</div>` + acts(false);
    return [head, det];
  }
  if (sc === 'bulk') {
    const head = tr(`${r.blocks.toLocaleString('en-US')} blocks of ${r.bits} bits encrypted then decrypted · ${time}`, `${r.blocks.toLocaleString('en-US')} blocs de ${r.bits} bits chiffrés puis déchiffrés · ${time}`);
    const split = S.impl === 'mpi' ? [tr(`MPI_Scatterv → ${r.p} ranks`, `MPI_Scatterv → ${r.p} rangs`), '→', tr(`each: C<sup>s</sup> mod m on ~${Math.ceil(r.blocks / r.p).toLocaleString('en-US')} blocks`, `chacun : C<sup>s</sup> mod m sur ~${Math.ceil(r.blocks / r.p).toLocaleString('en-US')} blocs`), '→', tr('MPI_Gatherv → rank 0', 'MPI_Gatherv → rang 0')] : S.impl === 'cuda' ? ['PCIe → GPU', '→', tr(`${r.blocks.toLocaleString('en-US')} threads, one block each`, `${r.blocks.toLocaleString('en-US')} threads, un bloc chacun`), '→', tr('PCIe → host', 'PCIe → hôte')] : [tr('one core, block after block', 'un cœur, bloc après bloc')];
    const det = chain(tr(`${r.blocks.toLocaleString('en-US')} blocks`, `${r.blocks.toLocaleString('en-US')} blocs`), '→', ...split, '→', tr(`decrypted = original (check OK)`, `déchiffré = original (vérification OK)`)) +
      `<div class="kline">${tr(`Encryption ${fmtT(S.tEnc)} (r = 65537: 17 multiplications per block) · decryption ${fmtT(S.tDec)} (s of ${r.bits} bits: about ${Math.round(1.5 * r.bits)} multiplications per block) · ${fmtN(r.blocks / S.tDec)} blocks/s. The blocks are independent: this is the part that scales with the number of processes or GPU threads.`, `Chiffrement ${fmtT(S.tEnc)} (r = 65537 : 17 multiplications par bloc) · déchiffrement ${fmtT(S.tDec)} (s de ${r.bits} bits : environ ${Math.round(1.5 * r.bits)} multiplications par bloc) · ${fmtN(r.blocks / S.tDec)} blocs/s. Les blocs sont indépendants : c'est la partie qui passe à l'échelle avec le nombre de processus ou de threads GPU.`)}</div>` + acts(false);
    return [head, det];
  }
  const P = D.semi;
  const divs = (P.p - 3n) / 2n + 1n;
  const head = `m = ${P.m} (${P.bits} bits) = <b>${P.p}</b> × <b>${P.q}</b> · ${tr('the key is broken', 'la clé est cassée')} · ${time}`;
  const det = chain(`m = ${P.m}`, '→', tr('try d = 3, 5, 7, …', 'essayer d = 3, 5, 7, …'), '→', tr(`d = ${P.p} divides m (after ${divs.toLocaleString('en-US')} divisions)`, `d = ${P.p} divise m (après ${divs.toLocaleString('en-US')} divisions)`), '→', `q = m / p = ${P.q}`, '→', 'φ = (p − 1)(q − 1)', '→', tr('s = r⁻¹ mod φ: private key recovered', 's = r⁻¹ mod φ : clé privée retrouvée')) +
    `<div class="kline">${tr(`The work is about √m / 2 divisions: every extra bit of m multiplies it by √2. A ${P.bits}-bit m takes ${fmtT(S.duration)} here; a real 2048-bit m would need about 2<sup>1023</sup> divisions, far beyond any computer.`, `Le travail est d'environ √m / 2 divisions : chaque bit de plus dans m le multiplie par √2. Un m de ${P.bits} bits prend ${fmtT(S.duration)} ici ; un vrai m de 2048 bits demanderait environ 2<sup>1023</sup> divisions, bien au-delà de tout ordinateur.`)}</div>` + acts(false);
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
  if (!n) lines.push(tr('ready — press Run', 'prêt — appuyez sur Lancer'));
  const foot = st.aborted ? tr('✗ job aborted — ', '✗ exécution interrompue — ') + (st.aborted.msg.replace(/<[^>]+>/g, '').slice(0, 60)) : t >= S.duration ? tr(`✓ done in ${fmtT(S.duration)}`, `✓ terminé en ${fmtT(S.duration)}`) : t > 0 ? tr(`running… ${fmtT(t)} / ${fmtT(S.duration)}`, `en cours… ${fmtT(t)} / ${fmtT(S.duration)}`) : '';
  S3.setScreen(`$ ${cliFor(S.run)}`, lines, foot);
}
function syncRun() {
  const fin = st.S && st.t >= st.S.duration;
  const lbl = st.playing ? '❚❚  Pause' : fin ? tr('▶  Run again', '▶  Relancer') : st.t > 0 ? tr('▶  Continue', '▶  Continuer') : tr('▶  Run', '▶  Lancer');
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
