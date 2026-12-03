// LCS Machine Lab: the state, the controls, the camera, the clock and the frame loop.
import * as THREE from 'three';
import {fnv1a, genSeq, seedY, solveLCS} from './lcs.js';
import {COL, RANK_COLORS, unitColor} from './mats.js';
import MEAS from './measured.json';
import {autoB, buildSchedule, fmtUs, MSG, msgUpper, resultLine, SM_COUNT, unitState, unitStateWin} from './sched.js';
import {buildLayout, cards, chips, h, hint, ICON, section, step, toggle} from './ui.js';
import {tr} from './lang.js';
import {createWorld, GPU_X, QUALITY, RACK_X} from './world.js';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const PROTEIN = 'ACDEFGHIKLMNPQRSTVWY';

// ------------------------------------------------------------------ measured numbers quoted by the scenarios
const mq = {
  seq: (m) => MEAS.scaling.find((r) => r.impl === 'seq' && r.m === m),
  mpi: (m, p) => MEAS.scaling.find((r) => r.impl === 'mpi' && r.m === m && r.p === p),
  bs: (b, pr) => MEAS.blocksize.find((r) => r.b === b && r.progress === pr),
  cu: (k, m, tb = 'gpu', b) => MEAS.cuda.find((r) => r.impl === `cuda-k${k}` && r.m === m && r.tb === tb && r.b === (b ?? (k === 3 ? 32 : 256))),
};
const sec = (r, f = 't1') => (r ? `${r[f].toFixed(3)} s` : tr('n/a', 'n.d.'));

const SCEN = [
  {
    id: 'subject',
    title: tr('The subject example, sequential', "L'exemple de l'énoncé, en séquentiel"),
    text: () => tr('X = GAATTCAGTTA, Y = GGATCGA from the project statement. One core fills L row by row (phase 1), then walks back from L[11][7] to read the LCS (phase 2). Hover any cell to read L[i][j] and the characters it compares.',
      "X = GAATTCAGTTA, Y = GGATCGA, tirés de l'énoncé du projet. Un cœur remplit L ligne par ligne (phase 1), puis remonte depuis L[11][7] pour lire la LCS (phase 2). Survolez une cellule pour lire L[i][j] et les caractères qu'elle compare."),
    input: {kind: 'str', X: 'GAATTCAGTTA', Y: 'GGATCGA'},
    cfg: {mode: 'seq'},
    view: 'matrixTop',
  },
  {
    id: 'mpi8',
    title: tr('MPI pipelined wavefront · 8 ranks · 20 000 × 20 000', "Front d'onde MPI en pipeline · 8 rangs · 20 000 × 20 000"),
    text: () => tr(`Each node owns a strip of 2 500 columns. After every block of B rows a rank sends its last column (the halo) to its right neighbour through the switch and carries on. Measured phase 1: ${sec(mq.mpi(20000, 8))} on 8 ranks vs ${sec(mq.seq(20000))} on one core.`,
      `Chaque nœud possède une bande de 2 500 colonnes. Après chaque bloc de B lignes, un rang envoie sa dernière colonne (le halo) à son voisin de droite via le switch, puis continue. Phase 1 mesurée : ${sec(mq.mpi(20000, 8))} sur 8 rangs contre ${sec(mq.seq(20000))} sur un seul cœur.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'mpi', p: 8, B: 0, progress: true},
    view: 'overview',
  },
  {
    id: 'fill',
    title: tr('Pipeline fill and drain · 8 ranks · 20 000 × 20 000 · B = 625', 'Remplissage et vidange du pipeline · 8 rangs · 20 000 × 20 000 · B = 625'),
    text: () => tr(`32 blocks of 625 rows per strip. Rank r starts block b once rank r−1 has finished it and its halo has crossed the switch: the staircase is the pipeline filling (p − 1 = 7 steps) and draining. ${32 + 7} pipeline steps instead of ${32 * 8}. Measured: ${sec(mq.bs(625, 'yes'))}.`,
      `32 blocs de 625 lignes par bande. Le rang r commence le bloc b dès que le rang r−1 l'a terminé et que son halo a traversé le switch : l'escalier, c'est le pipeline qui se remplit (p − 1 = 7 étapes) puis se vide. ${32 + 7} étapes de pipeline au lieu de ${32 * 8}. Mesuré : ${sec(mq.bs(625, 'yes'))}.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'mpi', p: 8, B: 625, progress: true},
    view: 'matrix',
  },
  {
    id: 'tiny',
    title: tr('Tiny input: latency dominates · 8 ranks · 128 × 128', 'Très petite entrée : la latence domine · 8 rangs · 128 × 128'),
    text: () => tr('Every cell is shown. A block of 8 rows × 16 columns takes about 0.1 µs, a halo message about 1.5 µs: each rank waits (red) far longer than it computes, so the ranks finish almost one after another. MPI only pays when the blocks are large enough to hide the latency.',
      "Toutes les cellules sont affichées. Un bloc de 8 lignes × 16 colonnes prend environ 0.1 µs, un message de halo environ 1.5 µs : chaque rang attend (en rouge) bien plus longtemps qu'il ne calcule, si bien que les rangs finissent presque l'un après l'autre. MPI n'est rentable que si les blocs sont assez grands pour masquer la latence."),
    input: {kind: 'rand', m: 128, n: 128},
    cfg: {mode: 'mpi', p: 8, B: 8, progress: true},
    view: 'matrix',
  },
  {
    id: 'naive',
    title: tr('Naive MPI_Isend without progress · rendezvous stall', 'MPI_Isend naïf sans progression · blocage en rendezvous'),
    text: () => tr(`B = 2 500 rows gives 10 KB halos, above the 4 KB eager limit. Without MPI_Test polling a halo only moves when its sender re-enters MPI, one block later, so each rank lags its neighbour by a whole block. Measured: ${sec(mq.bs(2500, 'no'))} without progress vs ${sec(mq.bs(2500, 'yes'))} with it.`,
      `B = 2 500 lignes donne des halos de 10 Ko, au-dessus de la limite eager de 4 Ko. Sans appels réguliers à MPI_Test, un halo ne part que lorsque son émetteur revient dans MPI, un bloc plus tard : chaque rang a donc un bloc entier de retard sur son voisin. Mesuré : ${sec(mq.bs(2500, 'no'))} sans progression contre ${sec(mq.bs(2500, 'yes'))} avec.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'mpi', p: 8, B: 2500, progress: false},
    view: 'cluster',
  },
  {
    id: 'bigB',
    title: tr('Block too large · B = m · no pipelining', 'Bloc trop grand · B = m · pas de pipeline'),
    text: () => tr(`With one block per rank, rank r waits for rank r−1 to finish its whole strip: the ranks run one after another, plus contention. Measured: ${sec(mq.bs(20000, 'yes'))}, slower than one core (${sec(mq.seq(20000))}).`,
      `Avec un seul bloc par rang, le rang r attend que le rang r−1 ait fini toute sa bande : les rangs s'exécutent l'un après l'autre, avec en plus la contention. Mesuré : ${sec(mq.bs(20000, 'yes'))}, plus lent qu'un seul cœur (${sec(mq.seq(20000))}).`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'mpi', p: 8, B: 20000, progress: true},
    view: 'cluster',
  },
  {
    id: 'k1',
    title: tr('CUDA kernel 1 · one launch per anti-diagonal · row-major', 'Noyau CUDA 1 · un lancement par anti-diagonale · rangement par lignes'),
    text: () => tr(`39 999 launches, one thread per cell. Neighbouring threads of a warp touch addresses n+1 ints apart (uncoalesced) and the launch overhead dominates. Measured phase 1 on the T4: ${sec(mq.cu(1, 20000))}.`,
      `39 999 lancements, un thread par cellule. Des threads voisins d'un même warp accèdent à des adresses distantes de n+1 entiers (accès non coalescés) et le coût des lancements domine. Phase 1 mesurée sur le T4 : ${sec(mq.cu(1, 20000))}.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'cuda', kernel: 1, T: 32, tb: 'gpu'},
    view: 'gpu',
  },
  {
    id: 'k2',
    title: tr('CUDA kernel 2 · diagonal-major storage · coalesced', 'Noyau CUDA 2 · rangement par diagonales · accès coalescés'),
    text: () => tr(`Same launches as kernel 1, but L is stored diagonal after diagonal, so a warp reads 32 consecutive ints. Measured: ${sec(mq.cu(2, 20000))} (kernel 1: ${sec(mq.cu(1, 20000))}).`,
      `Mêmes lancements que le noyau 1, mais L est rangée diagonale après diagonale : un warp lit 32 entiers consécutifs. Mesuré : ${sec(mq.cu(2, 20000))} (noyau 1 : ${sec(mq.cu(1, 20000))}).`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'cuda', kernel: 2, T: 32, tb: 'gpu'},
    view: 'die',
  },
  {
    id: 'k3',
    title: tr('CUDA kernel 3 · tiled wavefront in shared memory', "Noyau CUDA 3 · front d'onde par tuiles en mémoire partagée"),
    text: () => tr(`32 × 32 tiles, one launch per tile diagonal (1 249 launches instead of 39 999). Each thread block sweeps its tile in shared memory with __syncthreads(): the SMs light their shared memory. Measured: ${sec(mq.cu(3, 20000))}, the fastest phase 1.`,
      `Tuiles de 32 × 32, un lancement par diagonale de tuiles (1 249 lancements au lieu de 39 999). Chaque bloc de threads parcourt sa tuile en mémoire partagée avec __syncthreads() : les SM allument leur mémoire partagée. Mesuré : ${sec(mq.cu(3, 20000))}, la phase 1 la plus rapide.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'cuda', kernel: 3, T: 32, tb: 'gpu'},
    view: 'die',
  },
  {
    id: 'host',
    title: tr('Traceback on the host · the whole matrix crosses PCIe', "Remontée sur l'hôte · toute la matrice traverse le PCIe"),
    text: () => tr(`-t host copies the 1.6 GB score matrix to the CPU (${sec(mq.cu(3, 20000, 'host'), 'tx')} measured) before a short walk. With -t gpu a single-thread kernel walks the path in ${sec(mq.cu(3, 20000, 'gpu'), 't2')} and only the LCS string comes back.`,
      `-t host copie la matrice des scores de 1.6 Go vers le CPU (${sec(mq.cu(3, 20000, 'host'), 'tx')} mesurées) avant un court parcours. Avec -t gpu, un noyau à un seul thread parcourt le chemin en ${sec(mq.cu(3, 20000, 'gpu'), 't2')} et seule la chaîne LCS revient.`),
    input: {kind: 'rand', m: 20000, n: 20000},
    cfg: {mode: 'cuda', kernel: 3, T: 32, tb: 'host'},
    view: 'gpu',
  },
];

// one line per scenario, for the console list
const SHORT = {
  subject: tr('The statement’s example on one core, every cell shown', "L'exemple de l'énoncé sur un cœur, toutes les cellules affichées"),
  mpi8: tr('8 computers share the columns of a 20 000 × 20 000 matrix', "8 machines se partagent les colonnes d'une matrice 20 000 × 20 000"),
  fill: tr('Why the ranks start one after another: the pipeline fills', "Pourquoi les rangs démarrent l'un après l'autre : le pipeline se remplit"),
  tiny: tr('Too small for MPI: the messages cost more than the cells', 'Trop petit pour MPI : les messages coûtent plus que les cellules'),
  naive: tr('Big halos without MPI_Test: each rank lags a whole block', 'Gros halos sans MPI_Test : chaque rang a un bloc entier de retard'),
  bigB: tr('One block per rank: no pipeline, slower than one core', "Un bloc par rang : pas de pipeline, plus lent qu'un seul cœur"),
  k1: tr('GPU: one launch per anti-diagonal, scattered memory reads', 'GPU : un lancement par anti-diagonale, lectures mémoire dispersées'),
  k2: tr('Same launches, matrix stored diagonal by diagonal', 'Mêmes lancements, matrice rangée diagonale par diagonale'),
  k3: tr('Tiles in fast shared memory: the fastest version', 'Tuiles en mémoire partagée rapide : la version la plus rapide'),
  host: tr('The whole matrix copied to the CPU for the traceback', 'Toute la matrice copiée vers le CPU pour la remontée'),
};

// ------------------------------------------------------------------ camera views
export async function runApp() {
  await Promise.all(['800 20px Inter', '700 20px Inter', '600 20px Inter', '700 20px "JetBrains Mono"', '400 20px "JetBrains Mono"'].map((f) => document.fonts.load(f))).catch(() => {});
  const app = document.getElementById('app');
  const canvas = h('canvas', {id: 'gl'});
  app.appendChild(canvas);
  const W = createWorld(canvas);
  const L = buildLayout(app);
  const swY = W.rack.swY;
  const nodeY = (r) => W.rack.nodes[r].y;
  const VIEWS = {
    overview: {name: tr('Overview', 'Ensemble'), key: '1', f: () => ({tx: 0.05, ty: 0.92, tz: 0.1, az: 0, el: 15, d: 7.4})},
    cluster: {name: 'Cluster', key: '2', f: () => ({tx: RACK_X + 0.02, ty: 0.68, tz: 0.45, az: 22, el: 9, d: 2.25})},
    switch: {name: 'Switch', key: '3', f: () => ({tx: RACK_X - 0.02, ty: swY - 0.035, tz: 0.5, az: 14, el: 6, d: 0.62})},
    node: {name: tr('Node inside', 'Nœud ouvert'), key: '4', f: () => ({tx: RACK_X, ty: nodeY(Math.max(0, S.open)) + 0.0, tz: 0.6, az: 28, el: 52, d: 0.95})},
    matrix: {name: tr('Matrix', 'Matrice'), key: '5', f: () => ({tx: 0, ty: 0.76, tz: 0.3, az: -16, el: 40, d: 2.55})},
    matrixTop: {name: tr('Matrix top', 'Vue dessus'), key: '6', f: () => ({tx: 0.04, ty: 0.75, tz: 0.27, az: 0, el: 89, d: 3.95})},
    gpu: {name: tr('GPU server', 'Serveur GPU'), key: '7', f: () => ({tx: GPU_X + 0.0, ty: 0.86, tz: 0.0, az: -22, el: 44, d: 1.5})},
    card: {name: 'T4 macro', key: '8', f: () => ({tx: GPU_X + 0.12, ty: 0.815, tz: -0.205, az: -12, el: 60, d: 0.26})},
    die: {name: tr('Die display', 'Écran puce'), key: '9', f: () => ({tx: GPU_X + 0.05, ty: 1.4, tz: -0.34, az: -3, el: 5, d: 1.2})},
  };

  // ------------------------------------------------------------------ state
  const S = {
    power: true,
    running: false,
    speed: 1,
    disp: 0,
    mode: 'mpi',
    p: 8,
    B: 0,
    progress: true,
    kernel: 3,
    T: 32,
    tb: 'gpu',
    input: {kind: 'rand', m: 20000, n: 20000, seed: 42, alpha: 'ACGT'},
    labels: true,
    lidOff: true,
    cardOpen: true,
    open: -1,
    trace: true,
    own: true,
    sel: -1,
    hover: -1,
    scen: 'mpi8',
    arrows: true,
  };
  let sol = null;
  let X = '';
  let Y = '';
  let hash = '';
  let sched = null;
  let tm = null; // display timing
  let busyToken = 0;
  const cache = new Map();

  // ------------------------------------------------------------------ console
  const con = L.left;
  // the power switch stays in the state (switching the machines off is not needed to learn), not in the console
  const power = {set() {}};
  const runBtn = h('button', {class: 'btn primary run', type: 'button'});
  runBtn.addEventListener('click', () => {
    takeOver();
    setRunning(!S.running);
  });
  const runSw = {
    set() {
      const fin = tm && S.disp >= tm.D - 1e-9;
      runBtn.innerHTML = `${S.running ? ICON.pause : ICON.play}<span>${S.running ? tr('Pause', 'Pause') : fin ? tr('Run again', 'Relancer') : S.disp > 0 ? tr('Continue', 'Reprendre') : tr('Run', 'Lancer')}</span>`;
    },
  };
  const stepB = h('button', {class: 'btn', type: 'button', onclick: () => (takeOver(), stepEvent())}, tr('Step ▸', 'Étape ▸'));
  const resetB = h('button', {class: 'btn', type: 'button', onclick: () => (takeOver(), resetRun())}, tr('Reset', 'Réinitialiser'));

  // ---- two ways to use the lab
  const modeSeg = chips({
    options: [
      {label: tr('Guided scenarios', 'Scénarios guidés'), value: 'guided'},
      {label: tr('My own setup', 'Ma configuration'), value: 'own'},
    ],
    value: 'guided',
    cls: 'modes',
    onChange: (v) => setConMode(v),
  });
  const scenBtns = SCEN.map((s, i) =>
    h('button', {class: 'scb', type: 'button', 'data-id': s.id, onclick: () => {
      takeOver();
      loadScenario(s.id, true).then(() => setRunning(true));
    }}, h('span', {class: 'n'}, String(i + 1)), h('span', {class: 'tx'}, h('b', {}, s.title), h('small', {}, SHORT[s.id] || ''))),
  );
  const tourB = h('button', {class: 'btn', type: 'button', onclick: () => startTour()}, tr('▶  Play all of them (auto tour)', '▶  Tous les enchaîner (visite auto)'));
  const guided = h('div', {class: 'pane'}, hint(tr('Each scenario shows one idea. Click one: it loads and runs on its own.', "Chaque scénario illustre une idée. Cliquez sur l'un d'eux : il se charge et se lance tout seul.")), h('div', {class: 'scl'}, ...scenBtns), tourB);

  // ---- 1 · what to compare
  const inTab = chips({
    options: [
      {label: tr('Typed', 'Saisie'), value: 'str'},
      {label: tr('Random', 'Aléatoire'), value: 'rand'},
      {label: tr('Subject', 'Énoncé'), value: 'subject'},
    ],
    value: 'str',
    cls: 'tabs',
    onChange: (v) => showInTab(v),
  });
  const xIn = h('input', {type: 'text', class: 'seq', placeholder: tr('X, e.g. AGGTAB', 'X, p. ex. AGGTAB'), maxlength: '160', spellcheck: 'false', 'aria-label': tr('sequence X', 'séquence X')});
  const yIn = h('input', {type: 'text', class: 'seq', placeholder: tr('Y, e.g. GXTXAYB', 'Y, p. ex. GXTXAYB'), maxlength: '160', spellcheck: 'false', 'aria-label': tr('sequence Y', 'séquence Y')});
  const inErr = h('p', {class: 'err'});
  const applyIn = h('button', {class: 'btn primary', type: 'button'}, ICON.play ? h('span', {html: ICON.play}) : null, h('span', {}, tr('Use my sequences and run', 'Utiliser mes séquences et lancer')));
  applyIn.addEventListener('click', () => {
    const x = xIn.value.replace(/\s+/g, '').toUpperCase();
    const y = yIn.value.replace(/\s+/g, '').toUpperCase();
    inErr.textContent = !x && !y ? tr('Type the two sequences first.', "Saisissez d'abord les deux séquences.") : !x ? tr('Type the sequence X too.', 'Saisissez aussi la séquence X.') : !y ? tr('Type the sequence Y too.', 'Saisissez aussi la séquence Y.') : '';
    if (!x || !y) {
      (x ? yIn : xIn).focus();
      return;
    }
    takeOver();                                  // the auto tour must not load its next scenario over these
    setConMode('own');
    xIn.value = x;
    yIn.value = y;
    S.input = {kind: 'str', X: x, Y: y};
    size.set(null);
    sel.value = 'custom';
    S.running = false;
    rebuild(false).then(() => {
      if (x.length * y.length <= 2500) setView('matrixTop');   // a small matrix: look at it from above
      setRunning(true);
    });
  });
  for (const inp of [xIn, yIn]) inp.addEventListener('keydown', (e) => e.key === 'Enter' && applyIn.click());
  const paneStr = h('div', {class: 'pane'}, hint(tr('X gives the rows of the matrix, Y the columns. Letters only, up to 160 each.', 'X donne les lignes de la matrice, Y les colonnes. Lettres uniquement, 160 au maximum pour chacune.')),
    h('label', {class: 'fl'}, h('span', {}, 'X'), xIn), h('label', {class: 'fl'}, h('span', {}, 'Y'), yIn), inErr, applyIn);
  const SIZES = [
    {label: '64²', value: 64},
    {label: '128²', value: 128},
    {label: '2k²', value: 2000},
    {label: '5k²', value: 5000},
    {label: '10k²', value: 10000},
    {label: '20k²', value: 20000},
  ];
  const size = chips({
    options: SIZES,
    value: 20000,
    onChange: (v) => {
      takeOver();
      setConMode('own');
      S.input = {kind: 'rand', m: v, n: v, seed: seedIn.value ? +seedIn.value : 42, alpha: alpha.value};
      userChange(true);
    },
  });
  const seedIn = h('input', {type: 'number', value: '42', min: '0', class: 'num', 'aria-label': tr('seed', 'graine')});
  seedIn.addEventListener('change', () => {
    if (S.input.kind === 'rand') {
      S.input = {...S.input, seed: Math.max(0, Math.floor(+seedIn.value || 0))};
      userChange(true);
    }
  });
  const alpha = chips({
    options: [
      {label: tr('DNA · ACGT', 'ADN · ACGT'), value: 'ACGT'},
      {label: tr('Protein · 20 letters', 'Protéine · 20 lettres'), value: PROTEIN},
    ],
    value: 'ACGT',
    onChange: (v) => {
      if (S.input.kind === 'rand') {
        S.input = {...S.input, alpha: v};
        userChange(true);
      }
    },
  });
  const paneRand = h('div', {class: 'pane'}, hint(tr('Two random sequences of the chosen length, generated exactly like the C programs (same seed, same LCS, same hash).', 'Deux séquences aléatoires de la longueur choisie, générées exactement comme dans les programmes C (même graine, même LCS, même hash).')),
    h('div', {class: 'lbl'}, h('span', {}, tr('Length m = n', 'Longueur m = n'))), size.el, h('div', {class: 'row2 lbl'}, h('span', {}, tr('Seed', 'Graine')), seedIn), h('div', {class: 'lbl'}, h('span', {}, tr('Letters', 'Lettres'))), alpha.el);
  const subjB = h('button', {class: 'btn primary', type: 'button', onclick: () => {
    takeOver();
    setConMode('own');
    xIn.value = 'GAATTCAGTTA';
    yIn.value = 'GGATCGA';
    S.input = {kind: 'str', X: 'GAATTCAGTTA', Y: 'GGATCGA'};
    sel.value = 'custom';
    S.running = false;
    rebuild(false).then(() => {
      setView('matrixTop');
      setRunning(true);
    });
  }}, h('span', {html: ICON.play}), h('span', {}, tr('Run the subject example', "Lancer l'exemple de l'énoncé")));
  const paneSubj = h('div', {class: 'pane'}, hint(tr('The example of the project statement: X = GAATTCAGTTA, Y = GGATCGA. Its LCS is GATCGA (length 6).', "L'exemple de l'énoncé du projet : X = GAATTCAGTTA, Y = GGATCGA. Sa LCS est GATCGA (longueur 6).")), subjB);
  function showInTab(v) {
    inTab.set(v);
    paneStr.hidden = v !== 'str';
    paneRand.hidden = v !== 'rand';
    paneSubj.hidden = v !== 'subject';
  }

  // ---- 2 · which machine
  const machine = cards({
    options: [
      {label: tr('Sequential · 1 core', 'Séquentiel · 1 cœur'), sub: tr('One processor fills the matrix row by row, then walks back.', 'Un processeur remplit la matrice ligne par ligne, puis remonte.'), value: 'seq'},
      {label: tr('MPI cluster · up to 8 computers', "Cluster MPI · jusqu'à 8 machines"), sub: tr('Each computer owns a strip of columns and passes its last column to the next one.', 'Chaque machine possède une bande de colonnes et transmet sa dernière colonne à la suivante.'), value: 'mpi'},
      {label: tr('CUDA GPU · Tesla T4', 'GPU CUDA · Tesla T4'), sub: tr('Thousands of threads compute one anti-diagonal (or one diagonal of tiles) at a time.', 'Des milliers de threads calculent une anti-diagonale (ou une diagonale de tuiles) à la fois.'), value: 'cuda'},
    ],
    value: S.mode,
    onChange: (v) => {
      takeOver();
      setConMode('own');
      S.mode = v;
      userChange();
    },
  });
  const machCap = h('p', {class: 'cap'});

  // ---- 3 · settings of the chosen machine
  const ranks = chips({
    options: [1, 2, 4, 6, 8].map((p) => ({label: String(p), value: p})),
    value: 8,
    onChange: (v) => {
      takeOver();
      S.p = v;
      userChange();
    },
  });
  const BVALS = [0, 1, 2, 4, 8, 16, 32, 64, 128, 160, 256, 625, 1250, 2500, 5000, 10000, 20000];
  const bSlider = h('input', {type: 'range', min: '0', max: String(BVALS.length - 1), value: '0', class: 'range', 'aria-label': tr('block rows B', 'hauteur de bloc B (lignes)')});
  const bOut = h('small', {class: 'bout'}, '');
  bSlider.addEventListener('input', () => {
    takeOver();
    S.B = BVALS[+bSlider.value];
    userChange();
  });
  const prog = toggle({label: tr('Progress engine', 'Moteur de progression'), sub: tr('MPI_Test while computing: big halos leave on time', 'MPI_Test pendant le calcul : les gros halos partent à temps'), on: true, led: 'blue', onChange: (v) => {
    S.progress = v;
    userChange();
  }});
  const paneMpi = h('div', {class: 'pane'},
    h('div', {class: 'lbl'}, h('span', {}, tr('Computers (MPI ranks) p', 'Machines (rangs MPI) p'))), ranks.el, hint(tr('The n columns are cut into p strips, one per rank.', 'Les n colonnes sont découpées en p bandes, une par rang.')),
    h('div', {class: 'lbl'}, h('span', {}, tr('Block height B (rows)', 'Hauteur B (lignes)')), h('small', {class: 'auto'}, tr('left end = automatic', 'à gauche = automatique'))), bSlider, bOut,
    hint(tr('A rank computes B rows of its strip, sends the last column (the halo) to the next rank, and goes on. Small B: many small messages. Large B: the next ranks wait longer to start.', 'Un rang calcule B lignes de sa bande, envoie la dernière colonne (le halo) au rang suivant, puis continue. B petit : beaucoup de petits messages. B grand : les rangs suivants attendent plus longtemps avant de démarrer.')),
    prog.el);
  const kern = cards({
    options: [
      {label: tr('k1 · anti-diagonals', 'k1 · anti-diagonales'), sub: tr('One launch per anti-diagonal; the matrix row by row in memory (scattered reads).', 'Un lancement par anti-diagonale ; la matrice rangée ligne par ligne en mémoire (lectures dispersées).'), value: 1},
      {label: tr('k2 · diagonal-major', 'k2 · par diagonales'), sub: tr('Same launches; the matrix stored diagonal by diagonal (neighbouring reads).', 'Mêmes lancements ; la matrice rangée diagonale par diagonale (lectures contiguës).'), value: 2},
      {label: tr('k3 · tiles in shared memory', 'k3 · tuiles en mémoire partagée'), sub: tr('T×T tiles; one launch per diagonal of tiles; each tile in fast on-chip memory.', 'Tuiles T×T ; un lancement par diagonale de tuiles ; chaque tuile dans la mémoire rapide de la puce.'), value: 3},
    ],
    value: 3,
    cls: 'small',
    onChange: (v) => {
      takeOver();
      S.kernel = v;
      userChange();
    },
  });
  const tile = chips({
    options: [8, 16, 32, 64].map((t) => ({label: `${t}×${t}`, value: t})),
    value: 32,
    onChange: (v) => {
      takeOver();
      S.T = v;
      userChange();
    },
  });
  const tbSw = toggle({label: tr('Traceback on the GPU', 'Remontée sur le GPU'), sub: tr('off: copy the whole matrix to the CPU first (-t host)', "désactivé : copier d'abord toute la matrice vers le CPU (-t host)"), on: true, led: 'blue', onChange: (v) => {
    S.tb = v ? 'gpu' : 'host';
    userChange();
  }});
  const tileRow = h('div', {}, h('div', {class: 'lbl'}, h('span', {}, tr('Tile size T (k3)', 'Taille de tuile T (k3)'))), tile.el);
  const paneCuda = h('div', {class: 'pane'}, h('div', {class: 'lbl'}, h('span', {}, tr('Kernel', 'Noyau'))), kern.el, tileRow, tbSw.el);
  const paneSeq = h('div', {class: 'pane'}, hint(tr('Nothing to tune: one loop over the rows i, inside it one loop over the columns j. Each cell needs only the cell above, the cell on the left and the one diagonally above-left.', "Rien à régler : une boucle sur les lignes i et, à l'intérieur, une boucle sur les colonnes j. Chaque cellule n'a besoin que de la cellule du dessus, de celle de gauche et de celle en diagonale en haut à gauche.")));

  // ---- 4 · run
  const runRow = h('div', {class: 'row2'}, stepB, resetB);

  // ---- view
  const viewBtns = h('div', {class: 'views'}, ...Object.entries(VIEWS).map(([k, v]) => h('button', {class: 'vb', type: 'button', 'data-v': k, onclick: () => {
    takeOver();
    setView(k);
  }}, h('kbd', {}, v.key), v.name)));
  const tArrows = toggle({label: tr('Explain with arrows', 'Expliquer avec des flèches'), sub: tr('the method, the current cell, the traceback', 'la méthode, la cellule courante, la remontée'), on: true, led: 'blue', onChange: (v) => (S.arrows = v)});
  const tLabels = toggle({label: tr('Labels', 'Étiquettes'), sub: tr('callouts on the machines', 'légendes sur les machines'), on: true, led: 'blue', onChange: (v) => (S.labels = v)});
  const tTrace = toggle({label: tr('Traceback path', 'Chemin de remontée'), sub: tr('pink cells and arrows', 'cellules et flèches roses'), on: true, led: 'blue', onChange: (v) => (S.trace = v)});
  const tOwn = toggle({label: tr('Colour by unit', 'Couleur par unité'), sub: tr('off: colour by the value L[i][j]', 'désactivé : couleur selon la valeur L[i][j]'), on: true, led: 'blue', onChange: (v) => (S.own = v)});
  const tLid = toggle({label: tr('GPU server lid off', 'Capot du serveur GPU retiré'), on: true, led: 'blue', onChange: (v) => (S.lidOff = v)});
  const tCard = toggle({label: tr('T4 heatsink lifted', 'Dissipateur du T4 soulevé'), on: true, led: 'blue', onChange: (v) => (S.cardOpen = v)});
  const tDrawer = toggle({label: tr('Node drawer out', 'Tiroir du nœud sorti'), sub: tr('the selected node slides on its rails', 'le nœud sélectionné glisse sur ses rails'), on: false, led: 'blue', onChange: (v) => (S.open = v ? Math.max(0, S.sel) : -1)});
  const more = h('details', {class: 'more'}, h('summary', {}, tr('Hardware details', 'Détails du matériel')), tLid.el, tCard.el, tDrawer.el);

  const ownBox = h('div', {},
    step(1, tr('What to compare', 'Quoi comparer'), tr('The two sequences X and Y.', 'Les deux séquences X et Y.'), inTab.el, paneStr, paneRand, paneSubj),
    step(2, tr('Which machine', 'Quelle machine'), tr('Who computes the matrix.', 'Qui calcule la matrice.'), machine.el, machCap),
    step(3, tr('Its settings', 'Ses réglages'), '', paneSeq, paneMpi, paneCuda),
  );
  const guidedBox = h('div', {}, section(tr('Scenarios', 'Scénarios'), guided));
  con.append(
    h('section', {class: 'sec modesec'}, modeSeg.el),
    guidedBox,
    ownBox,
    step(4, tr('Run', 'Lancer'), tr('The matrix fills, then the traceback is drawn with arrows. Space · S · R also work.', 'La matrice se remplit, puis la remontée est tracée avec des flèches. Espace · S · R fonctionnent aussi.'), runBtn, runRow),
    section(tr('View', 'Affichage'), viewBtns, tArrows.el, tLabels.el, tTrace.el, tOwn.el, more),
  );
  let conMode = 'guided';
  function setConMode(v) {
    conMode = v;
    modeSeg.set(v);
    guidedBox.hidden = v !== 'guided';
    ownBox.hidden = v !== 'own';
  }
  setConMode('guided');
  showInTab('str');
  for (const t of [tLabels, tLid, tCard, tDrawer, tTrace, tOwn, tArrows, prog, tbSw]) t.el.addEventListener('click', () => takeOver(), true);
  for (const inp of [seedIn, xIn, yIn]) inp.addEventListener('focus', () => takeOver());

  // ------------------------------------------------------------------ telemetry
  const tele = L.right;
  const clockT = h('div', {class: 'big'}, '0');
  const clockP = h('div', {class: 'phase'}, '');
  const pbar = h('div', {class: 'pbar'});
  const badge = h('div', {class: 'badge'});
  const mach = h('div', {class: 'mach'});
  tele.append(section(tr('Machine clock', 'Horloge machine'), mach, clockT, clockP, pbar, badge));
  const kpi = (k) => {
    const v = h('b', {}, '—');
    const s = h('small', {}, '');
    return {el: h('div', {class: 'kpi'}, h('span', {}, k), v, s), v, s};
  };
  const kCells = kpi(tr('Cells computed', 'Matrice remplie'));
  const kLcs = kpi(tr('LCS characters', 'Caractères LCS'));
  const kMsg = kpi(tr('Messages / copies', 'Messages / copies'));
  const kUtil = kpi(tr('Busy (avg units)', 'Occupation moy.'));
  tele.append(section(tr('Readouts', 'Indicateurs'), h('div', {class: 'kpis'}, kCells.el, kLcs.el, kMsg.el, kUtil.el)));
  const gantt = h('canvas', {class: 'gantt'});
  const gLegend = h('div', {class: 'legend'}, h('span', {class: 'lg busy'}, tr('busy', 'occupé')), h('span', {class: 'lg wait'}, tr('waiting', 'en attente')), h('span', {class: 'lg comm'}, tr('communication', 'communication')), h('span', {class: 'lg now'}, tr('now', 'maintenant')));
  const gTitle = h('h3', {}, tr('Units over time', 'Unités au fil du temps'));
  tele.append(h('section', {class: 'sec'}, gTitle, gantt, gLegend));
  const lcsOut = h('div', {class: 'lcs'});
  const lcsHash = h('div', {class: 'hash'});
  tele.append(section(tr('Longest common subsequence', 'Plus longue sous-séquence commune'), lcsOut, lcsHash));
  const cmp = h('div', {class: 'cmp'});
  tele.append(section(tr('Same input on every machine', 'Même entrée sur chaque machine'), cmp));
  const term = h('div', {class: 'term'});
  tele.append(section(tr('Event log', 'Journal des événements'), term));

  // quality + speed
  const qSeg = document.getElementById('quality');
  const qBtns = Object.entries(QUALITY).map(([k, q]) => {
    const b = h('button', {class: 'qb', onclick: () => {
      W.setQuality(q);
      autoQ = false;
      for (const x of qBtns) x.classList.toggle('sel', x === b);
    }}, q.label);
    qSeg.append(b);
    return b;
  });
  qBtns[1].classList.add('sel');
  let autoQ = true;
  const speed = chips({
    options: [0.25, 0.5, 1, 2, 4, 8].map((s) => ({label: s < 1 ? `${s === 0.25 ? '¼' : '½'}×` : `${s}×`, value: s})),
    value: 1,
    onChange: (v) => (S.speed = v),
    cls: 'speed',
  });
  document.getElementById('speed').append(speed.el);

  // scenario select
  const sel = document.getElementById('scenario');
  SCEN.forEach((s, i) => sel.append(h('option', {value: s.id}, `${i + 1}. ${s.title}`)));
  sel.append(h('option', {value: 'custom'}, tr('Custom configuration', 'Configuration personnalisée')));
  sel.addEventListener('change', () => {
    takeOver();
    if (sel.value !== 'custom') loadScenario(sel.value, true);
  });

  // ------------------------------------------------------------------ syncing the controls to the state
  function syncControls() {
    power.set(S.power);
    runSw.set(S.running);
    machine.set(S.mode);
    ranks.set(S.p);
    kern.set(S.kernel);
    tile.set(S.T);
    prog.set(S.progress);
    tbSw.set(S.tb === 'gpu');
    tDrawer.set(S.open >= 0);
    const m = S.input.kind === 'str' ? S.input.X.length : S.input.m;
    const bi = Math.max(0, BVALS.indexOf(S.B));
    bSlider.value = String(bi);
    const B = S.B || autoB(m, S.p);
    const R = Math.ceil(m / B);
    bOut.textContent = tr(`${S.B ? '' : 'auto · '}B = ${B.toLocaleString('en-US')} · ${R.toLocaleString('en-US')} blocks · ${(R + S.p - 1).toLocaleString('en-US')} steps · halo ${(Math.min(B, m) * 4).toLocaleString('en-US')} B ${Math.min(B, m) * 4 > 4096 ? '(rendezvous)' : '(eager)'}`,
      `${S.B ? '' : 'auto · '}B = ${B.toLocaleString('en-US')} · ${R.toLocaleString('en-US')} blocs · ${(R + S.p - 1).toLocaleString('en-US')} étapes · halo de ${(Math.min(B, m) * 4).toLocaleString('en-US')} o ${Math.min(B, m) * 4 > 4096 ? '(rendezvous)' : '(eager)'}`);
    const mpi = S.mode === 'mpi';
    const cu = S.mode === 'cuda';
    // only the settings of the chosen machine are shown
    paneSeq.hidden = S.mode !== 'seq';
    paneMpi.hidden = !mpi;
    paneCuda.hidden = !cu;
    tileRow.hidden = S.kernel !== 3;
    machCap.textContent = S.mode === 'seq' ? tr(`${MEAS.machine} · one core`, `${MEAS.machine} · un cœur`) : mpi ? tr(`${S.p} nodes · one rank each · ${MEAS.mpi || 'Open MPI'}`, `${S.p} nœuds · un rang chacun · ${MEAS.mpi || 'Open MPI'}`) : tr(`${MEAS.gpu} · 40 SMs · Google Colab`, `${MEAS.gpu} · 40 SM · Google Colab`);
    // the input step follows the input actually loaded (a scenario, the tour, a click)
    const key = inputKey(S.input);
    if (key !== shownInput) {
      shownInput = key;
      if (S.input.kind === 'rand') {
        size.set(S.input.m === S.input.n && SIZES.some((s) => s.value === S.input.m) ? S.input.m : null);
        alpha.set(S.input.alpha);
        seedIn.value = String(S.input.seed);
        showInTab('rand');
      } else {
        size.set(null);
        const subj = S.input.X === 'GAATTCAGTTA' && S.input.Y === 'GGATCGA';
        if (!subj) {
          xIn.value = S.input.X;
          yIn.value = S.input.Y;
        }
        showInTab(subj ? 'subject' : 'str');
      }
    }
    document.querySelectorAll('.vb').forEach((b) => b.classList.toggle('sel', b.dataset.v === view));
    document.querySelectorAll('.scb').forEach((b) => b.classList.toggle('sel', sel.value !== 'custom' && b.dataset.id === S.scen));
    app.classList.toggle('poweroff', !S.power);
  }
  let shownInput = '';

  // ------------------------------------------------------------------ solving + scheduling
  const inputKey = (inp) => (inp.kind === 'str' ? `s|${inp.X}|${inp.Y}` : `r|${inp.m}|${inp.n}|${inp.seed}|${inp.alpha}`);
  async function ensureSolution() {
    const key = inputKey(S.input);
    if (cache.has(key)) return cache.get(key);
    const inp = S.input;
    const x = inp.kind === 'str' ? inp.X : genSeq(inp.m, inp.alpha, inp.seed);
    const y = inp.kind === 'str' ? inp.Y : genSeq(inp.n, inp.alpha, seedY(inp.seed));
    const big = x.length * y.length > 400000;
    if (big) {
      L.loading.classList.add('on');
      document.getElementById('loadT').textContent = tr(`Solving the real LCS · ${x.length.toLocaleString('en-US')} × ${y.length.toLocaleString('en-US')}`, `Calcul de la vraie LCS · ${x.length.toLocaleString('en-US')} × ${y.length.toLocaleString('en-US')}`);
      document.getElementById('loadS').textContent = tr(`${((x.length * y.length) / 1e6).toFixed(0)} M cells · phase 1 with checkpoints, then the traceback band by band`, `${((x.length * y.length) / 1e6).toFixed(0)} M cellules · phase 1 avec points de reprise, puis la remontée bande par bande`);
    }
    const s = await solveLCS(x, y, (p) => (document.getElementById('loadBar').style.width = `${(p * 100).toFixed(1)}%`));
    L.loading.classList.remove('on');
    const out = {sol: s, X: x, Y: y, hash: fnv1a(s.lcs)};
    cache.set(key, out);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
    return out;
  }
  const curCfg = () => ({mode: S.mode, p: S.mode === 'seq' ? 1 : S.p, B: S.B, progress: S.progress, kernel: S.kernel, T: S.T, tb: S.tb});

  async function rebuild(keepTime = false) {
    const tok = ++busyToken;
    const r = await ensureSolution();
    if (tok !== busyToken) return;
    const newSol = r.sol !== sol;
    sol = r.sol;
    X = r.X;
    Y = r.Y;
    hash = r.hash;
    if (newSol) W.board.setSolution(sol, X, Y);
    sched = buildSchedule(sol, curCfg());
    prepSched(sched);
    W.board.setSchedule(sched, sol);
    tm = buildTiming(sched);
    if (!keepTime) S.disp = 0;
    S.disp = Math.min(S.disp, tm.D);
    drawGanttBase();
    drawScrub();
    buildCompare();
    term.innerHTML = '';
    lastEv = -1;
    syncControls();
  }

  function prepSched(sc) {
    // sorted completion times (cells done readout), cumulative busy per unit, match times
    sc.doneSorted = Float64Array.from(sc.cellT1).sort();
    for (const u of sc.units) {
      const a = u.iv;
      const n = a.length / 3;
      u.cumBusy = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) u.cumBusy[i + 1] = u.cumBusy[i] + (a[i * 3 + 2] === 0 ? a[i * 3 + 1] - a[i * 3] : 0);
    }
    // characters found over time: the traceback visits cells in order; a match is a diagonal step
    const mt = [];
    const pi = sol.pi;
    const pj = sol.pj;
    // time of step s: interpolate from the trace times of the display cells (exact enough for the readout)
    const T = sc.trT;
    for (let s = 0; s + 1 < pi.length; s++) {
      if (pi[s + 1] === pi[s] - 1 && pj[s + 1] === pj[s] - 1) {
        const gi = Math.min(sc.Gi - 1, Math.floor(((pi[s] - 1) * sc.Gi) / sc.m));
        const gj = Math.min(sc.Gj - 1, Math.floor(((pj[s] - 1) * sc.Gj) / sc.n));
        mt.push(T[gi * sc.Gj + gj]);
      }
    }
    sc.matchT = Float64Array.from(mt).sort();
  }
  const upperF = (a, t) => {
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid] <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const busyUntil = (u, t) => {
    const a = u.iv;
    let lo = 0;
    let hi = a.length / 3;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid * 3] <= t) lo = mid + 1;
      else hi = mid;
    }
    // intervals [0, lo) start before t
    if (lo === 0) return 0;
    const k = lo - 1;
    const part = a[k * 3 + 2] === 0 ? Math.max(0, Math.min(t, a[k * 3 + 1]) - a[k * 3]) : 0;
    return u.cumBusy[k] + part;
  };

  // display time: each phase gets a fixed share of the screen time, whatever its machine duration
  function buildTiming(sc) {
    const WT = {dist: 2.2, p1: 14, p2: 6.5};
    let d = 0;
    const segs = sc.phases.map((p) => {
      const s = {...p, w: WT[p.key] ?? 3, d0: d};
      d += s.w;
      s.d1 = d;
      return s;
    });
    return {segs, D: d};
  }
  const dispToSim = (d) => {
    for (const s of tm.segs) if (d <= s.d1) return s.t0 + ((d - s.d0) / s.w) * (s.t1 - s.t0);
    return sched.total;
  };
  const simToDisp = (t) => {
    for (const s of tm.segs) if (t <= s.t1) return s.d0 + (s.t1 > s.t0 ? ((t - s.t0) / (s.t1 - s.t0)) * s.w : 0);
    return tm.D;
  };
  const segAt = (d) => tm.segs.find((s) => d <= s.d1) || tm.segs[tm.segs.length - 1];

  // ------------------------------------------------------------------ actions
  function userChange(input = false) {
    sel.value = 'custom';
    L.brief.classList.remove('on');              // the scenario card no longer describes what is shown
    S.running = false;
    rebuild(!input).then(() => setRunning(true)); // every change runs at once: nobody has to know about Run
    syncControls();
  }
  function setPower(v) {
    S.power = v;
    if (!v) S.running = false;
    syncControls();
  }
  function setRunning(v) {
    if (v && !S.power) {
      S.power = true;
    }
    if (v && tm && S.disp >= tm.D - 1e-6) S.disp = 0;
    S.running = v;
    syncControls();
    document.getElementById('play').innerHTML = S.running ? ICON.pause : ICON.play;
  }
  function resetRun() {
    S.disp = 0;
    S.running = false;
    lastEv = -1;
    term.innerHTML = '';
    syncControls();
    document.getElementById('play').innerHTML = ICON.play;
  }
  function stepEvent() {
    if (!sched) return;
    S.running = false;
    const t = dispToSim(S.disp);
    const ev = sched.events.find((e) => e.t > t + 1e-12);
    S.disp = ev ? Math.min(tm.D, simToDisp(ev.t) + 1e-4) : tm.D;
    syncControls();
    document.getElementById('play').innerHTML = ICON.play;
  }
  async function loadScenario(id, show) {
    const sc = SCEN.find((s) => s.id === id);
    if (!sc) return;
    S.scen = id;
    sel.value = id;
    S.input = sc.input.kind === 'str' ? {...sc.input} : {kind: 'rand', seed: 42, alpha: 'ACGT', ...sc.input};
    Object.assign(S, {mode: 'mpi', p: 8, B: 0, progress: true, kernel: 3, T: 32, tb: 'gpu'}, sc.cfg);
    S.running = false;
    S.sel = -1;
    S.open = -1;
    await rebuild(false);
    setView(sc.view);
    showBrief(tr(`Scenario ${SCEN.indexOf(sc) + 1} of ${SCEN.length}`, `Scénario ${SCEN.indexOf(sc) + 1} sur ${SCEN.length}`), sc.title, sc.text(), show ? 16 : 10);
    syncControls();
  }
  let briefUntil = 0;
  function showBrief(k, t, p, secs) {
    document.getElementById('briefK').textContent = k;
    document.getElementById('briefT').textContent = t;
    document.getElementById('briefP').textContent = p;
    L.brief.classList.add('on');
    briefUntil = secs ? clock + secs : Infinity;
  }
  L.brief.addEventListener('click', () => L.brief.classList.remove('on'));

  // ------------------------------------------------------------------ camera
  let view = 'overview';
  const cam = {...VIEWS.overview.f()};
  const tgt = {...cam};
  function setView(k) {
    view = k;
    Object.assign(tgt, VIEWS[k].f());
    if (k === 'node' && S.open < 0) S.open = Math.max(0, S.sel);
    syncControls();
  }
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const toNdc = (cx, cy) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, W.camera);
  };
  const pickables = [W.rack.root, W.gpu.ch, W.gpu.disp];
  function pickAt(cx, cy) {
    toNdc(cx, cy);
    const hits = ray.intersectObjects(pickables, true).filter((x) => x.object.visible && !(x.object.material && x.object.material.transparent && x.object.material.opacity === 0));
    const boardK = W.board.pick(ray.ray, W.board.root.position);
    let hit = hits[0] || null;
    if (boardK >= 0) {
      const p = W.board.cellPos(boardK).add(W.board.root.position);
      const dB = p.distanceTo(W.camera.position);
      if (!hit || dB < hit.distance) return {kind: 'cell', k: boardK, point: p};
    }
    if (!hit) {
      const fl = new THREE.Vector3();
      if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), fl)) return {kind: 'floor', point: fl};
      return null;
    }
    // which part?
    let o = hit.object;
    for (const n of W.rack.nodes) {
      let q = o;
      while (q) {
        if (q === n.group) return {kind: 'node', r: n.r, point: hit.point};
        q = q.parent;
      }
    }
    for (let s = 0; s < W.gpu.sms.length; s++) if (W.gpu.sms[s].mesh === o) return {kind: 'sm', s, point: hit.point};
    let q = o;
    while (q) {
      if (q === W.gpu.disp) return {kind: 'display', point: hit.point};
      if (q === W.gpu.ch) return {kind: 'gpuserver', point: hit.point};
      q = q.parent;
    }
    if (hit.point.y > swY - 0.04 + 0 && hit.point.x < RACK_X + 0.3 && hit.point.x > RACK_X - 0.3) return {kind: 'switch', point: hit.point};
    return {kind: 'rack', point: hit.point};
  }

  let drag = null;
  const pointers = new Map();
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    takeOver();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    drag = {x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey, moved: 0};
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    hoverAt = {x: e.clientX, y: e.clientY};
    if (!drag) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (drag.pinch) zoomBy(drag.pinch / dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
      drag.pinch = dist;
      return;
    }
    const dx = e.clientX - (prev?.x ?? e.clientX);
    const dy = e.clientY - (prev?.y ?? e.clientY);
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.pan) {
      const right = new THREE.Vector3().setFromMatrixColumn(W.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(W.camera.matrixWorld, 1);
      const k = (tgt.d * 0.0012 * 900) / Math.max(400, W.size.h);
      tgt.tx -= (right.x * dx - up.x * dy) * k;
      tgt.ty -= (right.y * dx - up.y * dy) * k;
      tgt.tz -= (right.z * dx - up.z * dy) * k;
    } else {
      tgt.az -= dx * 0.32;
      tgt.el = clamp(tgt.el + dy * 0.25, -5, 89);
    }
  });
  const endDrag = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2 && drag) drag.pinch = null;
    if (pointers.size === 0) {
      if (drag && drag.moved < 4) clickAt(e.clientX, e.clientY);
      drag = null;
      canvas.classList.remove('drag');
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => (hoverAt = null));
  function zoomBy(f, cx, cy) {
    const p = pickAt(cx, cy);
    const nd = clamp(tgt.d * f, 0.06, 8.6);
    const real = nd / tgt.d;
    if (p && p.point) {
      // move the target toward the point under the cursor so it stays under the cursor
      const k = 1 - real;
      tgt.tx += (p.point.x - tgt.tx) * k;
      tgt.ty += (p.point.y - tgt.ty) * k;
      tgt.tz += (p.point.z - tgt.tz) * k;
    }
    tgt.d = nd;
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      takeOver();
      zoomBy(Math.exp(e.deltaY * 0.0014), e.clientX, e.clientY);
    },
    {passive: false},
  );
  canvas.addEventListener('dblclick', (e) => {
    const p = pickAt(e.clientX, e.clientY);
    if (!p) return;
    tgt.tx = p.point.x;
    tgt.ty = p.point.y;
    tgt.tz = p.point.z;
    tgt.d = clamp(tgt.d * 0.35, 0.08, 12);
  });
  function clickAt(cx, cy) {
    const p = pickAt(cx, cy);
    if (!p) return;
    if (p.kind === 'node') {
      S.sel = S.sel === p.r && S.mode !== 'cuda' ? -1 : p.r;
      if (S.open >= 0) S.open = Math.max(0, S.sel);
    } else if (p.kind === 'sm') S.sel = S.sel === p.s ? -1 : p.s;
    else if (p.kind !== 'cell') S.sel = -1;
    syncControls();
  }

  // ------------------------------------------------------------------ keys
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    const v = Object.entries(VIEWS).find(([, x]) => x.key === k);
    if (k !== 't') takeOver();
    if (v) setView(v[0]);
    else if (k === ' ') setRunning(!S.running);
    else if (k === 's') stepEvent();
    else if (k === 'r') resetRun();
    else if (k === 'l') {
      S.labels = !S.labels;
      tLabels.set(S.labels);
    } else if (k === 'h') app.classList.toggle('bare');
    else if (k === 'f') toggleFull();
    else if (k === 't') (tour.on ? takeOver : startTour)();
    else if (k === '?') L.help.classList.toggle('on');
    else if (k === 'escape') L.help.classList.remove('on');
    else return;
    e.preventDefault();
  });
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  document.getElementById('full').addEventListener('click', toggleFull);
  document.getElementById('helpBtn').addEventListener('click', () => L.help.classList.toggle('on'));
  document.getElementById('helpClose').addEventListener('click', () => L.help.classList.remove('on'));
  document.getElementById('play').addEventListener('click', () => {
    takeOver();
    setRunning(!S.running);
  });
  document.getElementById('stepBtn').addEventListener('click', () => {
    takeOver();
    stepEvent();
  });
  document.getElementById('resetBtn').addEventListener('click', () => {
    takeOver();
    resetRun();
  });
  document.getElementById('snap').addEventListener('click', () => {
    const url = W.snapshot(3840, 2160);
    const a = h('a', {href: url, download: `lcs-machine-lab-${view}.png`});
    document.body.append(a);
    a.click();
    a.remove();
  });
  for (const b of document.querySelectorAll('.collapse')) b.addEventListener('click', () => document.getElementById(b.dataset.for).classList.toggle('min'));

  // scrubber
  const scrub = document.getElementById('scrub');
  const scrubC = document.getElementById('scrubC');
  const head = document.getElementById('head');
  let scrubbing = false;
  const seekAt = (cx) => {
    const r = scrub.getBoundingClientRect();
    S.disp = clamp(((cx - r.left) / r.width) * tm.D, 0, tm.D);
    lastEv = -1;
    term.innerHTML = '';
  };
  scrub.addEventListener('pointerdown', (e) => {
    takeOver();
    scrubbing = true;
    scrub.setPointerCapture(e.pointerId);
    seekAt(e.clientX);
  });
  scrub.addEventListener('pointermove', (e) => scrubbing && seekAt(e.clientX));
  scrub.addEventListener('pointerup', () => (scrubbing = false));

  // ------------------------------------------------------------------ drawing the 2D panels
  const dprC = () => Math.min(2, devicePixelRatio || 1);
  const ganttBase = document.createElement('canvas');
  function drawGanttBase() {
    const units = sched.units;
    const n = units.length;
    const w = Math.max(200, gantt.clientWidth || 300);
    const rowH = n > 12 ? 4 : 15;
    const labelW = n > 12 ? 44 : 58;
    const hgt = n * rowH + 22;
    const pr = dprC();
    for (const c of [gantt, ganttBase]) {
      c.width = w * pr;
      c.height = hgt * pr;
    }
    gantt.style.height = `${hgt}px`;
    const g = ganttBase.getContext('2d');
    g.setTransform(pr, 0, 0, pr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const x0 = labelW;
    const gw = w - labelW - 4;
    const X = (t) => x0 + (simToDisp(t) / tm.D) * gw;
    // phase backgrounds
    tm.segs.forEach((s, i) => {
      g.fillStyle = i % 2 ? '#f1f3f6' : '#e9ecf0';
      g.fillRect(x0 + (s.d0 / tm.D) * gw, 0, (s.w / tm.D) * gw, n * rowH);
    });
    for (let u = 0; u < n; u++) {
      const un = units[u];
      const y = u * rowH;
      const a = un.iv;
      const col = u >= SM_COUNT && sched.cfg.mode === 'cuda' ? '#4a5260' : unitColor(sched.cfg.mode, u);
      for (let i = 0; i < a.length; i += 3) {
        const xa = X(a[i]);
        const xb = Math.max(xa + 0.6, X(a[i + 1]));
        g.fillStyle = a[i + 2] === 0 ? col : a[i + 2] === 1 ? 'rgba(229,72,77,.75)' : 'rgba(47,128,237,.8)';
        g.fillRect(xa, y + (rowH > 6 ? 2 : 0.5), xb - xa, rowH > 6 ? rowH - 4 : rowH - 1);
      }
      if (rowH > 6 || u % 8 === 0 || u === n - 1) {
        g.fillStyle = '#4a5260';
        g.font = `600 ${rowH > 6 ? 10 : 9}px Inter`;
        g.textBaseline = 'middle';
        g.fillText(un.name.replace(tr('Node 0 · ', 'Nœud 0 · '), ''), 2, y + rowH / 2 + (rowH > 6 ? 0 : 2));
      }
    }
    g.fillStyle = '#6b7380';
    g.font = '600 9.5px Inter';
    tm.segs.forEach((s) => {
      const label = s.key === 'p1' ? 'phase 1' : s.key === 'p2' ? 'phase 2' : tr('setup', 'préparation');
      if ((s.w / tm.D) * gw > g.measureText(label).width + 8) g.fillText(label, x0 + (s.d0 / tm.D) * gw + 3, n * rowH + 12);
    });
    ganttBase.meta = {x0, gw, w, hgt, rowH, n};
    gTitle.textContent = sched.cfg.mode === 'cuda' ? tr('Streaming multiprocessors over time', 'Multiprocesseurs (SM) au fil du temps') : sched.cfg.mode === 'mpi' ? tr('MPI ranks over time', 'Rangs MPI au fil du temps') : tr('The core over time', 'Le cœur au fil du temps');
  }
  function drawGantt(d) {
    const g = gantt.getContext('2d');
    const pr = dprC();
    const {x0, gw, w, hgt, rowH, n} = ganttBase.meta;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, gantt.width, gantt.height);
    g.drawImage(ganttBase, 0, 0);
    g.setTransform(pr, 0, 0, pr, 0, 0);
    const x = x0 + (d / tm.D) * gw;
    g.fillStyle = 'rgba(255,255,255,.62)';
    g.fillRect(x, 0, w - x, n * rowH);
    g.fillStyle = COL.accent;
    g.fillRect(x - 1, 0, 2, n * rowH);
    if (S.sel >= 0 && S.sel < n) {
      g.strokeStyle = '#16191d';
      g.lineWidth = 1;
      g.strokeRect(x0 - 0.5, S.sel * rowH + 0.5, gw + 1, rowH - 1);
    }
    void hgt;
  }
  function drawScrub() {
    const w = scrub.clientWidth || 400;
    const hh = scrub.clientHeight || 34;
    const pr = dprC();
    scrubC.width = w * pr;
    scrubC.height = hh * pr;
    const g = scrubC.getContext('2d');
    g.setTransform(pr, 0, 0, pr, 0, 0);
    const cols = {dist: '#c9d3e2', p1: '#ffe1a8', p2: '#f6c6dd'};
    tm.segs.forEach((s) => {
      const xa = (s.d0 / tm.D) * w;
      const xb = (s.d1 / tm.D) * w;
      g.fillStyle = cols[s.key] || '#ddd';
      g.fillRect(xa + 1, 8, xb - xa - 2, hh - 16);
      g.fillStyle = '#3a404a';
      g.font = '600 10.5px Inter';
      g.textBaseline = 'middle';
      const label = `${s.name}  ·  ${fmtUs(s.t1 - s.t0)}`;
      g.save();
      g.beginPath();
      g.rect(xa + 4, 0, xb - xa - 8, hh);
      g.clip();
      g.fillText(label, xa + 8, hh / 2);
      g.restore();
    });
  }
  function buildCompare() {
    const cfgs = [
      {label: tr('Sequential · 1 core', 'Séquentiel · 1 cœur'), cfg: {mode: 'seq', p: 1}},
      {label: tr(`MPI · ${S.p} ranks`, `MPI · ${S.p} rangs`), cfg: {mode: 'mpi', p: S.p, B: S.B, progress: S.progress}},
      {label: 'CUDA k1', cfg: {mode: 'cuda', kernel: 1, T: S.T, tb: S.tb}},
      {label: 'CUDA k2', cfg: {mode: 'cuda', kernel: 2, T: S.T, tb: S.tb}},
      {label: `CUDA k3 · T ${S.T}`, cfg: {mode: 'cuda', kernel: 3, T: S.T, tb: S.tb}},
    ];
    const rows = cfgs.map((c) => {
      const sc = c.cfg.mode === sched.cfg.mode && JSON.stringify({...curCfg(), ...c.cfg}) === JSON.stringify(curCfg()) ? sched : buildSchedule(sol, {...curCfg(), ...c.cfg});
      return {label: c.label, total: sc.t1 + sc.t2 + sc.tx, cal: sc.calibrated, cur: sc === sched, mode: c.cfg.mode};
    });
    const mx = Math.max(...rows.map((r) => r.total));
    cmp.innerHTML = '';
    for (const r of rows)
      cmp.append(
        h(
          'div',
          {class: `crow${r.cur ? ' cur' : ''}`},
          h('span', {class: 'cl'}, r.label),
          h('div', {class: 'cb'}, h('i', {class: r.mode, style: `width:${Math.max(1.5, (r.total / mx) * 100)}%`})),
          h('b', {}, fmtUs(r.total)),
          h('em', {title: r.cal ? tr('calibrated on a measured run', 'calibré sur une exécution mesurée') : tr('timing model estimate', 'estimation du modèle temporel')}, r.cal ? tr('measured', 'mesuré') : tr('model', 'modèle')),
        ),
      );
  }

  // ------------------------------------------------------------------ callouts + tooltip
  const CALL = [
    {id: 'switch', at: () => W.rack.anchors.switch().add(W.rack.root.position), t: tr('Top-of-rack switch', 'Switch de haut de baie'), s: () => (S.mode === 'mpi' ? tr(`halos rank r → r+1 · ${sched ? msgUpper(sched.msgs, simNow).toLocaleString('en-US') : 0} messages`, `halos rang r → r+1 · ${sched ? msgUpper(sched.msgs, simNow).toLocaleString('en-US') : 0} messages`) : tr('idle', 'inactif')), dx: -150, dy: -54},
    {id: 'node', at: () => W.rack.anchors.node(Math.max(0, S.sel)).add(W.rack.root.position), t: () => tr(`Node ${Math.max(0, S.sel)} · rank ${Math.max(0, S.sel)}`, `Nœud ${Math.max(0, S.sel)} · rang ${Math.max(0, S.sel)}`), s: () => unitText(Math.max(0, S.sel)), dx: -170, dy: 40},
    {id: 'board', at: () => new THREE.Vector3(0.6, 0.75, -0.55).add(W.board.root.position), t: tr('Score matrix L', 'Matrice des scores L'), s: () => (sol ? `${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')} · ${sol.Gi * sol.Gj === sol.m * sol.n ? tr('every cell shown', 'toutes les cellules affichées') : `${sol.Gi}×${sol.Gj} cubes`}` : ''), dx: 40, dy: -70},
    {id: 'card', at: () => W.gpu.anchors.card().add(W.gpu.root.position), t: 'Tesla T4', s: () => 'TU104 · 40 SM · 16 GB GDDR6 · 70 W', dx: 70, dy: 34},
    {id: 'display', at: () => W.gpu.anchors.display().add(W.gpu.root.position), t: tr('Die, magnified ×28', 'Puce, agrandie ×28'), s: () => (S.mode === 'cuda' && sched ? tr(`${smBusy} of 40 SMs busy`, `${smBusy} SM occupés sur 40`) : tr('40 SMs idle', '40 SM inactifs')), dx: 50, dy: -40},
    {id: 'cpu', at: () => W.gpu.anchors.cpu().add(W.gpu.root.position), t: tr('Host CPU', 'CPU hôte'), s: () => (S.mode === 'cuda' ? (S.tb === 'host' ? tr('runs the traceback (-t host)', 'exécute la remontée (-t host)') : tr('launches kernels', 'lance les noyaux')) : tr('idle', 'inactif')), dx: -150, dy: 46},
  ];
  const callEls = CALL.map((c) => {
    const el = h('div', {class: 'call'}, h('b'), h('small'));
    L.callouts.append(el);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', '3.2');
    L.svg.append(line, dot);
    return {c, el, line, dot};
  });
  let smBusy = 0;
  let simNow = 0;
  function unitText(u) {
    if (!sched || !sched.units[u]) return '';
    const un = sched.units[u];
    const st = unitState(un, simNow);
    const tot = sched.total || 1;
    return tr(`${un.sub ? un.sub + ' · ' : ''}${['busy', 'waiting', 'communicating'][st] ?? 'idle'} · busy ${((un.busy / tot) * 100).toFixed(0)}% of the run`,
      `${un.sub ? un.sub + ' · ' : ''}${['en calcul', 'en attente', 'en communication'][st] ?? 'inactif'} · occupé ${((un.busy / tot) * 100).toFixed(0)}% du temps`);
  }
  function freeRect() {
    const bare = app.classList.contains('bare');
    const lp = L.left.getBoundingClientRect();
    const rp = L.right.getBoundingClientRect();
    const tp = L.top.getBoundingClientRect();
    const fp = L.foot.getBoundingClientRect();
    const wide = innerWidth > 900;
    const x0 = !bare && wide && !L.left.classList.contains('min') ? lp.right : 0;
    const x1 = !bare && wide && !L.right.classList.contains('min') ? rp.left : W.size.w;
    const y0 = bare ? 0 : tp.bottom;
    const nr = L.narr.classList.contains('on') && !bare ? L.narr.getBoundingClientRect() : null;
    const y1 = bare ? W.size.h : nr ? Math.min(fp.top, nr.top - 6) : fp.top;
    return {x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2};
  }
  function updateCallouts() {
    const on = S.labels && S.power && !app.classList.contains('bare');
    const cw = W.size.w;
    const ch = W.size.h;
    L.svg.setAttribute('viewBox', `0 0 ${cw} ${ch}`);
    for (const e of callEls) {
      const show = on && (e.c.id !== 'node' || S.mode !== 'cuda') && (e.c.id !== 'card' || true);
      const p = show ? W.project(e.c.at()) : null;
      const fr = freeRect();
      const vis = p && p.ok && p.x > fr.x0 + 10 && p.x < fr.x1 - 10 && p.y > fr.y0 + 10 && p.y < fr.y1 - 10;
      e.el.style.display = vis ? '' : 'none';
      e.line.style.display = vis ? '' : 'none';
      e.dot.style.display = vis ? '' : 'none';
      if (!vis) continue;
      const lx = clamp(p.x + e.c.dx, fr.x0 + 8, fr.x1 - (e.el.offsetWidth || 200) - 8);
      const ly = clamp(p.y + e.c.dy, fr.y0 + 8, fr.y1 - 50);
      e.el.style.transform = `translate(${lx}px, ${ly}px)`;
      e.el.firstChild.textContent = typeof e.c.t === 'function' ? e.c.t() : e.c.t;
      e.el.lastChild.textContent = e.c.s();
      const ax = e.c.dx < 0 ? lx + (e.el.offsetWidth || 160) : lx;
      e.line.setAttribute('d', `M${p.x},${p.y} L${ax},${ly + 14}`);
      e.dot.setAttribute('cx', p.x);
      e.dot.setAttribute('cy', p.y);
    }
  }
  let hoverAt = null;
  let lastPick = 0;
  function updateTip() {
    if (!hoverAt || drag || !sched) {
      L.tip.classList.remove('on');
      S.hover = -1;
      return;
    }
    if (clock - lastPick < 0.06) return;
    lastPick = clock;
    const p = pickAt(hoverAt.x, hoverAt.y);
    S.hover = p && p.kind === 'cell' ? p.k : -1;
    let html = null;
    if (p && p.kind === 'cell') {
      const k = p.k;
      const gi = Math.floor(k / sol.Gj);
      const gj = k % sol.Gj;
      const ia = sol.ra[gi] + 1;
      const ib = sol.ra[gi + 1];
      const ja = sol.ca[gj] + 1;
      const jb = sol.ca[gj + 1];
      const exact = ia === ib && ja === jb;
      const v = sol.vals[k];
      const own = sched.units[sched.owner[k]]?.name ?? '';
      const done = simNow >= sched.cellT1[k];
      const started = simNow >= sched.cellT0[k];
      const onPath = sched.trT[k] >= 0;
      html = `<b>L[${ib.toLocaleString('en-US')}][${jb.toLocaleString('en-US')}] = ${done ? v : '…'}</b>`;
      if (exact) html += `<span>X[${ib}] = ${esc(X[ib - 1])} · Y[${jb}] = ${esc(Y[jb - 1])} → ${X[ib - 1] === Y[jb - 1] ? tr('match: L[i−1][j−1] + 1', 'égalité : L[i−1][j−1] + 1') : 'max(L[i−1][j], L[i][j−1])'}</span>`;
      else html += tr(`<span>cube: rows ${ia.toLocaleString('en-US')}–${ib.toLocaleString('en-US')} × cols ${ja.toLocaleString('en-US')}–${jb.toLocaleString('en-US')} (${((ib - ia + 1) * (jb - ja + 1)).toLocaleString('en-US')} cells)</span>`,
        `<span>cube : lignes ${ia.toLocaleString('en-US')}–${ib.toLocaleString('en-US')} × colonnes ${ja.toLocaleString('en-US')}–${jb.toLocaleString('en-US')} (${((ib - ia + 1) * (jb - ja + 1)).toLocaleString('en-US')} cellules)</span>`);
      html += `<span>${tr('computed by', 'calculée par')} <i style="color:${unitColor(sched.cfg.mode, sched.owner[k])}">■</i> ${own} · ${fmtUs(sched.cellT0[k])} → ${fmtUs(sched.cellT1[k])} ${done ? '✓' : started ? tr('(computing)', '(en calcul)') : tr('(waiting)', '(en attente)')}</span>`;
      if (onPath) html += `<span style="color:${COL.trace}">${tr('on the traceback path · visited at', 'sur le chemin de remontée · visitée à')} ${fmtUs(sched.trT[k])}</span>`;
    } else if (p && p.kind === 'node') {
      html = `<b>${tr(`Node ${p.r} · MPI rank ${p.r}`, `Nœud ${p.r} · rang MPI ${p.r}`)}</b><span>${S.mode === 'mpi' && p.r < S.p ? unitText(p.r) : S.mode === 'seq' && p.r === 0 ? unitText(0) : tr('not part of this run', 'ne participe pas à cette exécution')}</span><span>${tr('click: select · drawer toggle: look inside', "clic : sélectionner · interrupteur « Tiroir du nœud sorti » : voir l'intérieur")}</span>`;
    } else if (p && p.kind === 'sm') {
      const sm = W.gpu.sms[p.s];
      html = `<b>SM ${p.s} · GPC ${sm.g}</b><span>${S.mode === 'cuda' ? unitText(p.s) : tr('idle (CUDA not selected)', 'inactif (CUDA non sélectionné)')}</span><span>${tr('64 FP32 lanes · 64 KB L1/shared · up to 16 resident blocks', "64 voies FP32 · 64 Ko de L1/mémoire partagée · jusqu'à 16 blocs résidents")}</span>`;
    } else if (p && p.kind === 'switch') {
      html = tr(`<b>Top-of-rack switch</b><span>every halo of rank r goes up its patch cable and down to rank r+1</span>`,
        `<b>Switch de haut de baie</b><span>chaque halo du rang r monte par son câble de brassage et redescend vers le rang r+1</span>`);
    } else if (p && p.kind === 'gpuserver') {
      html = tr(`<b>GPU server</b><span>host CPU, DIMMs, fan wall, PSUs and the Tesla T4 on a riser; gold lines: PCIe 3.0 ×16</span>`,
        `<b>Serveur GPU</b><span>CPU hôte, barrettes DIMM, rangée de ventilateurs, alimentations et le Tesla T4 sur une carte riser ; lignes dorées : PCIe 3.0 ×16</span>`);
    } else if (p && p.kind === 'display') {
      html = tr(`<b>TU104 die (magnified)</b><span>6 GPCs × 8 SM slots, 40 enabled · L2 in the middle · 8 GDDR6 controllers</span>`,
        `<b>Puce TU104 (agrandie)</b><span>6 GPC × 8 emplacements de SM, 40 activés · L2 au centre · 8 contrôleurs GDDR6</span>`);
    }
    if (!html) {
      L.tip.classList.remove('on');
      return;
    }
    L.tip.innerHTML = html;
    L.tip.classList.add('on');
    const r = app.getBoundingClientRect();
    L.tip.style.transform = `translate(${clamp(hoverAt.x - r.left + 16, 0, r.width - 330)}px, ${clamp(hoverAt.y - r.top + 18, 0, r.height - 140)}px)`;
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

  // ------------------------------------------------------------------ tour
  const TOUR = [
    {scen: 'mpi8', cams: [[0, 'overview'], [4.5, 'cluster'], [9.5, 'switch'], [13.5, 'matrix'], [19, 'node'], [23.5, 'overview']]},
    {scen: 'k3', cams: [[0, 'gpu'], [4, 'die'], [11, 'matrix'], [17, 'card'], [21, 'gpu']]},
    {scen: 'subject', cams: [[0, 'matrixTop'], [15, 'matrix']]},
  ];
  const tour = {on: false, i: 0, t: 0, loading: false};
  const tourBtn = document.getElementById('tour');
  async function startTour() {
    tour.on = true;
    tour.i = 0;
    await tourStep();
  }
  async function tourStep() {
    const st = TOUR[tour.i % TOUR.length];
    tour.loading = true;
    await loadScenario(st.scen, true);
    tour.loading = false;
    if (!tour.on) return;
    tour.t = 0;
    tour.ci = -1;
    S.speed = 1;
    speed.set(1);
    S.open = -1;
    setRunning(true);
  }
  function tourTick(dt) {
    if (!tour.on || tour.loading) return;
    tour.t += dt;
    const st = TOUR[tour.i % TOUR.length];
    let ci = -1;
    st.cams.forEach(([t], k) => tour.t >= t && (ci = k));
    if (ci !== tour.ci) {
      tour.ci = ci;
      const v = st.cams[ci][1];
      if (v === 'node') S.open = 3;
      else if (S.open >= 0 && v !== 'node') S.open = -1;
      setView(v);
    }
    if (!S.running && S.disp >= tm.D - 1e-6 && tour.t > tm.D + 2.5) {
      tour.i++;
      tourStep();
    }
  }
  function takeOver() {
    if (!tour.on) return;
    tour.on = false;
  }
  tourBtn.addEventListener('click', () => (tour.on ? takeOver() : startTour()));

  // ------------------------------------------------------------------ frame
  let clock = 0;
  let last = performance.now();
  let lastEv = -1;
  let uiAt = 0;
  const perf = {n: 0, sum: 0, checked: false};
  const rackSt = {active: new Array(8).fill(false), state: new Array(8).fill(-1), link: new Float32Array(8)};
  const gpuSt = {smState: new Array(SM_COUNT).fill(-1)};
  function frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    clock += dt;
    if (autoQ && !perf.checked && clock > 2) {
      perf.sum += dt;
      perf.n++;
      if (perf.n >= 90) {
        perf.checked = true;
        if (perf.sum / perf.n > 0.03) {
          W.setQuality(QUALITY.fast);
          qBtns.forEach((b, i) => b.classList.toggle('sel', i === 2));
        }
      }
    }
    tourTick(dt);
    if (sched && S.running && S.power) {
      S.disp += dt * S.speed;
      if (S.disp >= tm.D) {
        S.disp = tm.D;
        S.running = false;
        document.getElementById('play').innerHTML = ICON.play;
        runSw.set();
      }
    }
    if (sched) {
      const started = S.disp > 0;
      const t = started ? dispToSim(S.disp) : -1;
      simNow = Math.max(0, t);
      const tn = started ? t / (sched.total || 1) : -1;
      const mode = sched.cfg.mode;
      const sg = segAt(S.disp);
      const win = sg.w > 0 ? ((sg.t1 - sg.t0) / sg.w) * (1 / 45) * Math.max(1, S.speed) : 0;
      const ust = (u) => unitStateWin(u, t - win, t);
      // units -> machines
      for (let r = 0; r < 8; r++) {
        rackSt.active[r] = mode === 'mpi' ? r < sched.p : mode === 'seq' ? r === 0 : false;
        rackSt.state[r] = rackSt.active[r] && started && sched.units[r] ? ust(sched.units[r]) : -1;
      }
      smBusy = 0;
      for (let s = 0; s < SM_COUNT; s++) {
        gpuSt.smState[s] = mode === 'cuda' && started ? ust(sched.units[s]) : -1;
        if (gpuSt.smState[s] === 0) smBusy++;
      }
      // packets in flight (each shown for at least 0.45 s of screen time)
      const list = [];
      if (started && S.power) {
        const M = sched.msgs;
        const seg = segAt(S.disp);
        const minVis = seg.w > 0 ? ((seg.t1 - seg.t0) / seg.w) * 0.45 : 0;
        const hi = msgUpper(M, t);
        const perLink = new Uint8Array(64);
        let scanned = 0;
        for (let i = hi - 1; i >= 0 && scanned < 6000; i--, scanned++) {
          const dur = Math.max(M.t1[i] - M.t0[i], minVis);
          if (M.t0[i] < t - Math.max(M.maxDur, minVis)) break;
          if (M.t0[i] + dur <= t) continue;
          const lk = M.kind[i] === MSG.H2D || M.kind[i] === MSG.D2H ? 63 : M.from[i] & 31;
          if (perLink[lk] >= 6) continue;
          perLink[lk]++;
          list.push({kind: M.kind[i], from: M.from[i], to: M.to[i], u: clamp((t - M.t0[i]) / dur, 0, 1)});
          if (list.length >= 60) break;
        }
      }
      const link = W.setPackets(list);
      W.rack.update({power: S.power, active: rackSt.active, state: rackSt.state, open: S.open, lidOff: true, dt, T: clock, link});
      const host = mode === 'cuda' && started ? ust(sched.units[SM_COUNT]) : -1;
      W.gpu.update({power: S.power, active: mode === 'cuda', smState: gpuSt.smState, k3: sched.cfg.kernel === 3, hostState: host, lidOff: S.lidOff, cardOpen: S.cardOpen, dt, T: clock});
      W.board.update({tn: S.power ? tn : -1, trace: S.trace, ownColors: S.own, sel: S.sel, hover: S.hover, arrows: S.arrows, focus: S.power ? focusCell(t) : null});
    }
    // free area between the panels
    const fr = freeRect();
    W.setShift(fr.cx - W.size.w / 2, fr.cy - W.size.h / 2);
    // camera
    const k = 1 - Math.exp(-dt / (tour.on ? 0.55 : 0.16));
    cam.az += wrap(tgt.az - cam.az) * k;
    for (const key of ['tx', 'ty', 'tz', 'el', 'd']) cam[key] += (tgt[key] - cam[key]) * k;
    const el = cam.el * D2R;
    const az = cam.az * D2R;
    W.camera.position.set(cam.tx + cam.d * Math.cos(el) * Math.sin(az), cam.ty + cam.d * Math.sin(el), cam.tz + cam.d * Math.cos(el) * Math.cos(az));
    W.camera.lookAt(cam.tx, cam.ty, cam.tz);
    W.camera.updateMatrixWorld();
    W.renderer.toneMappingExposure = S.power ? 1 : 0.55;
    W.composer.render();

    // panels at ~20 Hz
    if (sched && clock - uiAt > 0.05) {
      uiAt = clock;
      updatePanels();
    }
    if (sched) {
      const tt = S.disp > 0 ? dispToSim(S.disp) : -1;
      const ev = sched.eventT || (sched.eventT = Float64Array.from(sched.events, (e) => e.t));
      const n = upperF(ev, tt);
      W.room.update({
        T: clock,
        camY: W.camera.position.y,
        lines: sched.events.slice(Math.max(0, n - 18), n).map((e) => ({kind: e.kind, text: `[${fmtUs(e.t).padStart(9)}] ${e.text}`})),
        header: cmdLine(),
        footer: [
          `machine   ${sched.cfg.mode === 'cuda' ? MEAS.gpu : MEAS.machine}`,
          `${tr('input     ', 'entrée    ')}${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')}`,
          `phase     ${S.disp <= 0 ? tr('ready', 'prêt') : S.disp >= tm.D ? tr('finished', 'terminé') : segAt(S.disp).name}`,
          `${tr('clock     ', 'horloge   ')}${fmtUs(Math.max(0, tt))} / ${fmtUs(sched.total)}`,
          `${tr('cells     ', 'cellules  ')}${kCells.v.textContent}`,
          `LCS       ${S.disp >= tm.D ? tr(`${sol.length} chars · hash ${hash}`, `${sol.length} caractères · hash ${hash}`) : '…'}`,
          sched.calibrated ? tr('calibrated on the measured run', "calibré sur l'exécution mesurée") : tr('timing model estimate', 'estimation du modèle temporel'),
        ],
      });
    }
    updateCallouts();
    updateTip();
    if (clock > briefUntil && !tour.on) L.brief.classList.remove('on');
    tourBtn.classList.toggle('on', tour.on);
    tourBtn.lastChild.textContent = tour.on ? tr('Auto tour · click to take over', 'Visite auto · clic pour arrêter') : tr('Auto tour', 'Visite auto');
    requestAnimationFrame(frame);
  }


  // ------------------------------------------------------------------ explanation: the current cell, the narration, the answer
  const esc2 = (x) => String(x).replace(/[&<>]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
  const exactSmall = () => sol && sol.Gi === sol.m && sol.Gj === sol.n && sol.m * sol.n <= 1600;
  const Lv = (gi, gj) => (gi < 0 || gj < 0 ? 0 : sol.vals[gi * sol.Gj + gj]);
  /** phase 1 on one core: the cell being computed now (small matrices, every cell shown) */
  function focusCell(t) {
    if (!sched || sched.cfg.mode !== 'seq' || S.disp <= 0 || !exactSmall()) return null;
    const N = sol.Gi * sol.Gj;
    let k = -1;
    for (let q = 0; q < N; q++) {
      if (sched.cellT0[q] <= t && t < sched.cellT1[q]) {
        k = q;
        break;
      }
    }
    if (k < 0) return null;
    const gi = Math.floor(k / sol.Gj);
    const gj = k % sol.Gj;
    return {k, gi, gj, match: X[gi] === Y[gj], upWins: Lv(gi - 1, gj) >= Lv(gi, gj - 1), up: Lv(gi - 1, gj), left: Lv(gi, gj - 1), diag: Lv(gi - 1, gj - 1), v: Lv(gi, gj)};
  }
  /** the traceback walk in matrix coordinates: [{i, j, mv: 'd'|'u'|'l', c}] from (m, n) to the border */
  function pathSteps() {
    if (sol.steps) return sol.steps;
    const out = [];
    for (let s = 0; s + 1 < sol.pi.length; s++) {
      const i = sol.pi[s];
      const j = sol.pj[s];
      const i2 = sol.pi[s + 1];
      const j2 = sol.pj[s + 1];
      const mv = i2 === i - 1 && j2 === j - 1 ? 'd' : i2 === i - 1 ? 'u' : 'l';
      out.push({i, j, mv, c: mv === 'd' ? X[i - 1] : ''});
    }
    sol.steps = out;
    return out;
  }
  const ARR = {d: '↖', u: '↑', l: '←'};
  function stepText(st, html) {
    const x = X[st.i - 1];
    const y = Y[st.j - 1];
    const b = (v) => (html ? `<b>${esc2(v)}</b>` : v);
    if (st.mv === 'd') return tr(`L[${st.i}][${st.j}]: X[${st.i}] = ${b(x)} = Y[${st.j}] → keep ${b(x)}, go diagonally ↖`, `L[${st.i}][${st.j}] : X[${st.i}] = ${b(x)} = Y[${st.j}] → on garde ${b(x)}, on va en diagonale ↖`);
    const up = Lv(st.i - 2, st.j - 1);
    const left = Lv(st.i - 1, st.j - 2);
    return st.mv === 'u'
      ? tr(`L[${st.i}][${st.j}]: ${b(x)} ≠ ${b(y)} and the cell above (${up}) ≥ the cell on the left (${left}) → go up ↑`, `L[${st.i}][${st.j}] : ${b(x)} ≠ ${b(y)} et la cellule du dessus (${up}) ≥ celle de gauche (${left}) → on monte ↑`)
      : tr(`L[${st.i}][${st.j}]: ${b(x)} ≠ ${b(y)} and the cell on the left (${left}) > the cell above (${up}) → go left ←`, `L[${st.i}][${st.j}] : ${b(x)} ≠ ${b(y)} et la cellule de gauche (${left}) > celle du dessus (${up}) → on va à gauche ←`);
  }
  const READY = {
    seq: tr('One core will fill the score matrix row by row, then walk back from the last cell to read the LCS.', 'Un cœur va remplir la matrice des scores ligne par ligne, puis remonter depuis la dernière cellule pour lire la LCS.'),
    mpi: tr('The ranks will share the columns of the matrix and pass halos to each other through the switch.', "Les rangs vont se partager les colonnes de la matrice et s'échanger des halos via le switch."),
    cuda: tr('The GPU will compute the matrix one diagonal at a time with thousands of threads, then trace the path back.', 'Le GPU va calculer la matrice une diagonale à la fois avec des milliers de threads, puis remonter le chemin.'),
  };
  let narrHidden = false;
  let wasFin = false;
  let narrKey = '';
  L.narr.addEventListener('click', (e) => {
    const act = e.target.closest?.('[data-act]')?.dataset.act;
    if (!act) return;
    takeOver();
    L.brief.classList.remove('on');
    if (act === 'matrix') setView('matrixTop');
    else if (act === 'replay') {
      const p2 = tm.segs.find((sg) => sg.key === 'p2');
      S.disp = p2 ? p2.d0 + 1e-6 : 0;
      setView('matrixTop');
      setRunning(true);
    } else if (act === 'again') {
      S.disp = 0;
      setRunning(true);
    }
  });
  L.narr.querySelector('#narrX').addEventListener('click', () => {
    narrHidden = true;
    L.narr.classList.remove('on');
  });
  function setNarr(k, t, dHtml, cls = '') {
    const key = `${cls}|${k}|${t}|${dHtml}`;
    if (key === narrKey) return;
    narrKey = key;
    L.narr.className = `narr on ${cls}`;
    document.getElementById('narrK').textContent = k;
    document.getElementById('narrT').innerHTML = t;
    document.getElementById('narrD').innerHTML = dHtml;
  }
  function lastEvent(t) {
    const ev = sched.eventT || (sched.eventT = Float64Array.from(sched.events, (e) => e.t));
    const i = upperF(ev, t) - 1;
    return i >= 0 ? sched.events[i].text : '';
  }
  function updateNarr(t, d) {
    if (!sched || !tm) return;
    const mode = sched.cfg.mode;
    const fin = d >= tm.D - 1e-9;
    if (!fin) narrHidden = false;
    if (narrHidden || app.classList.contains('bare')) {
      L.narr.classList.remove('on');
      return;
    }
    if (!S.power) return setNarr(tr('Power off', 'Hors tension'), tr('Switch the power back on to run.', 'Remettez sous tension pour lancer.'), '');
    if (d <= 0) return setNarr(tr('Ready', 'Prêt'), tr(`Press <b>▶ Run</b> (or Space). ${READY[mode]}`, `Appuyez sur <b>▶ Lancer</b> (ou Espace). ${READY[mode]}`), tr(`${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')} cells · ${esc2(cmdLine())}`, `${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')} cellules · ${esc2(cmdLine())}`));
    if (fin) {
      if (!wasFin) L.brief.classList.remove('on');   // the answer card takes over from the scenario card
      wasFin = true;
      return setNarr(tr('Finished · the answer', 'Terminé · la réponse'), resultHtml(), resultDetail(), 'result');
    }
    wasFin = false;
    const seg = segAt(d);
    const ev = esc2(lastEvent(t));
    const N = sched.doneSorted.length;
    const done = upperF(sched.doneSorted, t);
    if (seg.key === 'dist') {
      return setNarr(tr('Setup', 'Préparation'), mode === 'mpi'
        ? tr('Rank 0 sends X to every rank (<b>MPI_Bcast</b>) and gives each rank its own slice of Y (<b>MPI_Scatterv</b>). No rank will ever hold the whole matrix.', 'Le rang 0 envoie X à tous les rangs (<b>MPI_Bcast</b>) et donne à chaque rang sa propre tranche de Y (<b>MPI_Scatterv</b>). Aucun rang ne détiendra jamais la matrice entière.')
        : tr('X and Y are copied into the GPU memory (<b>cudaMemcpy</b>) and the score matrix L is allocated there.', 'X et Y sont copiées dans la mémoire du GPU (<b>cudaMemcpy</b>) et la matrice des scores L y est allouée.'), ev);
    }
    if (seg.key === 'p1') {
      if (mode === 'seq') {
        const f = focusCell(t);
        if (f) {
          const i = f.gi + 1;
          const j = f.gj + 1;
          const tx = f.match
            ? tr(`X[${i}] = <b>${esc2(X[f.gi])}</b> and Y[${j}] = <b>${esc2(Y[f.gj])}</b> are the <b>same</b> letter → take the diagonal cell + 1: L[${i - 1}][${j - 1}] + 1 = ${f.diag} + 1 = <b>${f.v}</b>`,
              `X[${i}] = <b>${esc2(X[f.gi])}</b> et Y[${j}] = <b>${esc2(Y[f.gj])}</b> sont la <b>même</b> lettre → on prend la cellule diagonale + 1 : L[${i - 1}][${j - 1}] + 1 = ${f.diag} + 1 = <b>${f.v}</b>`)
            : tr(`X[${i}] = <b>${esc2(X[f.gi])}</b> and Y[${j}] = <b>${esc2(Y[f.gj])}</b> are <b>different</b> → take the larger of the cell above (${f.up}) and the cell on the left (${f.left}) = <b>${f.v}</b>`,
              `X[${i}] = <b>${esc2(X[f.gi])}</b> et Y[${j}] = <b>${esc2(Y[f.gj])}</b> sont <b>différentes</b> → on prend le maximum entre la cellule du dessus (${f.up}) et celle de gauche (${f.left}) = <b>${f.v}</b>`);
          return setNarr(tr(`Phase 1 · one core fills L row by row · cell L[${i}][${j}]`, `Phase 1 · un cœur remplit L ligne par ligne · cellule L[${i}][${j}]`), tx, tr('Arrows on the matrix: the cell(s) the value comes from. Blue = the one taken.', "Flèches sur la matrice : la ou les cellules d'où vient la valeur. Bleu = celle qui est retenue."));
        }
        const row = Math.max(1, Math.min(sol.m, Math.round((done / N) * sol.m)));
        return setNarr(tr('Phase 1 · one core fills L row by row', 'Phase 1 · un cœur remplit L ligne par ligne'), tr(`About row <b>${row.toLocaleString('en-US')}</b> of ${sol.m.toLocaleString('en-US')}. Each cell: same letters → the diagonal cell + 1; different letters → the larger of the cell above and the cell on the left.`,
          `Vers la ligne <b>${row.toLocaleString('en-US')}</b> sur ${sol.m.toLocaleString('en-US')}. Pour chaque cellule : lettres égales → la cellule diagonale + 1 ; lettres différentes → le maximum entre la cellule du dessus et celle de gauche.`), ev);
      }
      if (mode === 'mpi') {
        let busy = 0;
        let wait = 0;
        let comm = 0;
        for (let r = 0; r < sched.p; r++) {
          const st = rackSt.state[r];
          if (st === 0) busy++;
          else if (st === 1) wait++;
          else if (st === 2) comm++;
        }
        return setNarr(tr(`Phase 1 · pipelined wavefront on ${sched.p} ranks`, `Phase 1 · front d'onde en pipeline sur ${sched.p} rangs`),
          tr(`<b>${busy}</b> computing · <b>${wait}</b> waiting for a halo · <b>${comm}</b> sending. Each rank owns about ${Math.round(sol.n / sched.p).toLocaleString('en-US')} columns; after each block of ${sched.b.toLocaleString('en-US')} row${sched.b === 1 ? '' : 's'} it sends its last column (the halo) to the next rank and carries on.`,
            `<b>${busy}</b> en calcul · <b>${wait}</b> en attente d'un halo · <b>${comm}</b> en envoi. Chaque rang possède environ ${Math.round(sol.n / sched.p).toLocaleString('en-US')} colonnes ; après chaque bloc de ${sched.b.toLocaleString('en-US')} ligne${sched.b === 1 ? '' : 's'}, il envoie sa dernière colonne (le halo) au rang suivant, puis continue.`), ev);
      }
      return setNarr(sched.cfg.kernel === 3 ? tr(`Phase 1 · GPU · tiles of ${sched.cfg.T}×${sched.cfg.T} in shared memory`, `Phase 1 · GPU · tuiles de ${sched.cfg.T}×${sched.cfg.T} en mémoire partagée`) : tr(`Phase 1 · GPU · kernel ${sched.cfg.kernel}, one launch per anti-diagonal`, `Phase 1 · GPU · noyau ${sched.cfg.kernel}, un lancement par anti-diagonale`),
        sched.cfg.kernel === 3
          ? tr(`<b>${smBusy}</b> of 40 SMs busy. All the tiles of one diagonal run at the same time, one thread block per tile; inside a tile, ${sched.cfg.T} threads sweep its own anti-diagonals in fast shared memory, with __syncthreads() between steps.`,
            `<b>${smBusy}</b> SM occupés sur 40. Toutes les tuiles d'une même diagonale s'exécutent en même temps, un bloc de threads par tuile ; dans une tuile, ${sched.cfg.T} threads en parcourent les anti-diagonales dans la mémoire partagée rapide, avec __syncthreads() entre deux étapes.`)
          : tr(`<b>${smBusy}</b> of 40 SMs busy. The cells of one anti-diagonal (i + j constant) do not depend on each other, so each gets its own GPU thread; the next launch takes the next diagonal.${sched.cfg.kernel === 1 ? ' Here the matrix is stored row by row, so neighbouring threads read far-apart addresses.' : ' Here the matrix is stored diagonal by diagonal, so neighbouring threads read neighbouring addresses.'}`,
            `<b>${smBusy}</b> SM occupés sur 40. Les cellules d'une anti-diagonale (i + j constant) ne dépendent pas les unes des autres : chacune a son propre thread GPU ; le lancement suivant traite la diagonale suivante.${sched.cfg.kernel === 1 ? ' Ici la matrice est rangée ligne par ligne : des threads voisins lisent des adresses éloignées.' : ' Ici la matrice est rangée diagonale par diagonale : des threads voisins lisent des adresses voisines.'}`), ev);
    }
    // phase 2
    const steps = pathSteps();
    const found = upperF(sched.matchT, t);
    const fk = Math.min(sol.length, Math.round((found / Math.max(1, sched.matchT.length)) * sol.length));
    const where = mode === 'mpi' ? tr(' When the walk leaves a rank’s strip, its position is sent to the rank on the left (MPI_Send); at the end the pieces are gathered on rank 0 (MPI_Gatherv).', " Quand le parcours quitte la bande d'un rang, sa position est envoyée au rang de gauche (MPI_Send) ; à la fin, les morceaux sont rassemblés sur le rang 0 (MPI_Gatherv).")
      : mode === 'cuda' ? (sched.cfg.tb === 'gpu' ? tr(' One GPU thread walks the path next to the matrix; only the letters come back to the CPU.', ' Un seul thread GPU parcourt le chemin à côté de la matrice ; seules les lettres reviennent vers le CPU.') : tr(' The whole matrix is first copied to the CPU over PCIe, then the CPU walks the path.', " La matrice entière est d'abord copiée vers le CPU via PCIe, puis le CPU parcourt le chemin.")) : '';
    if (exactSmall() && steps.length) {
      let sIdx = 0;                                // the last cell the walk has reached
      for (let q = 0; q < steps.length; q++) if (sched.trT[(steps[q].i - 1) * sol.Gj + (steps[q].j - 1)] <= t) sIdx = q;
      const st = steps[sIdx];
      const sofar = sol.lcs.slice(sol.lcs.length - fk);
      return setNarr(tr(`Phase 2 · the traceback · step ${sIdx + 1} of ${steps.length}`, `Phase 2 · la remontée · étape ${sIdx + 1} sur ${steps.length}`), stepText(st, true),
        `${tr('Letters kept so far (found from the end):', "Lettres gardées jusqu'ici (trouvées depuis la fin) :")} <b class="pk">${esc2(sofar.split('').reverse().join(' ') || '—')}</b>${where ? ' ·' + where : ''}`);
    }
    return setNarr(tr('Phase 2 · the traceback', 'Phase 2 · la remontée'), tr(`Walking back from L[${sol.m.toLocaleString('en-US')}][${sol.n.toLocaleString('en-US')}] toward the top-left corner: diagonal on equal letters (keep the letter), otherwise toward the larger of above and left. <b>${fk.toLocaleString('en-US')}</b> of ${sol.length.toLocaleString('en-US')} letters found.${where}`,
      `Remontée depuis L[${sol.m.toLocaleString('en-US')}][${sol.n.toLocaleString('en-US')}] vers le coin en haut à gauche : en diagonale sur des lettres égales (on garde la lettre), sinon vers la plus grande valeur entre le dessus et la gauche. <b>${fk.toLocaleString('en-US')}</b> lettres trouvées sur ${sol.length.toLocaleString('en-US')}.${where}`), ev);
  }
  function resultHtml() {
    const lcs = sol.lcs.length > 60 ? `${sol.lcs.slice(0, 60)}…` : sol.lcs;
    return tr(`LCS = <b class="pk">${esc2(lcs) || '(empty)'}</b> · length <b>${sol.length.toLocaleString('en-US')}</b> · hash <code>${hash}</code>, the same as <code>${sched.cfg.mode === 'seq' ? './bin/lcs_seq' : sched.cfg.mode === 'mpi' ? 'lcs_mpi' : 'lcs_cuda'}</code>`,
      `LCS = <b class="pk">${esc2(lcs) || '(vide)'}</b> · longueur <b>${sol.length.toLocaleString('en-US')}</b> · hash <code>${hash}</code>, identique à celui de <code>${sched.cfg.mode === 'seq' ? './bin/lcs_seq' : sched.cfg.mode === 'mpi' ? 'lcs_mpi' : 'lcs_cuda'}</code>`);
  }
  function resultDetail() {
    const steps = pathSteps();
    const nd = steps.filter((s) => s.mv === 'd').length;
    const nu = steps.filter((s) => s.mv === 'u').length;
    const rules = `<div class="rules"><span><i class="ra d">↖</i> ${tr('same letters: keep it, go diagonally', 'lettres égales : on la garde, on va en diagonale')}</span><span><i class="ra u">↑</i> ${tr('different, above ≥ left: go up', 'différentes, dessus ≥ gauche : on monte')}</span><span><i class="ra l">←</i> ${tr('otherwise: go left', 'sinon : on va à gauche')}</span></div>`;
    const acts = `<div class="ract"><button type="button" data-act="matrix">${tr('Show the path on the matrix', 'Montrer le chemin sur la matrice')}</button><button type="button" data-act="replay">${tr('Replay the traceback', 'Rejouer la remontée')}</button><button type="button" data-act="again">${tr('Run everything again', 'Tout relancer')}</button></div>`;
    if (exactSmall() && steps.length <= 48) {
      const chips = steps.map((s) => `<span class="st ${s.mv}" title="${esc2(stepText(s, false))}">L[${s.i}][${s.j}] ${ARR[s.mv]}${s.mv === 'd' ? ` <b>${esc2(s.c)}</b>` : ''}</span>`).join('');
      const back = steps.filter((s) => s.mv === 'd').map((s) => s.c);
      return `${rules}<div class="steps">${chips}</div><div class="rd">${tr(`How it was read: start at L[${sol.m}][${sol.n}] = ${sol.length} and follow the arrows on the matrix. The letters come out from the end, <b>${esc2(back.join(' '))}</b>; read forwards they give <b class="pk">${esc2(sol.lcs)}</b>.`,
        `Comment elle a été lue : on part de L[${sol.m}][${sol.n}] = ${sol.length} et on suit les flèches sur la matrice. Les lettres sortent depuis la fin, <b>${esc2(back.join(' '))}</b> ; lues dans l'ordre, elles donnent <b class="pk">${esc2(sol.lcs)}</b>.`)}</div>${acts}`;
    }
    return `${rules}<div class="rd">${tr(`How it was read: from L[${sol.m.toLocaleString('en-US')}][${sol.n.toLocaleString('en-US')}] the walk took <b>${steps.length.toLocaleString('en-US')}</b> steps: <b>${nd.toLocaleString('en-US')}</b> diagonal (one letter each), ${nu.toLocaleString('en-US')} up, ${(steps.length - nd - nu).toLocaleString('en-US')} left. The letters come out from the end, so they are read backwards. The pink path and its arrows on the matrix show the walk.`,
      `Comment elle a été lue : depuis L[${sol.m.toLocaleString('en-US')}][${sol.n.toLocaleString('en-US')}], le parcours a fait <b>${steps.length.toLocaleString('en-US')}</b> pas : <b>${nd.toLocaleString('en-US')}</b> en diagonale (une lettre chacun), ${nu.toLocaleString('en-US')} vers le haut, ${(steps.length - nd - nu).toLocaleString('en-US')} vers la gauche. Les lettres sortent depuis la fin : on les lit donc à l'envers. Le chemin rose et ses flèches sur la matrice montrent le parcours.`)}</div>${acts}`;
  }

  function updatePanels() {
    const d = S.disp;
    const started = d > 0;
    const t = started ? dispToSim(d) : 0;
    L.narr.style.left = L.left.classList.contains('min') || innerWidth <= 900 ? '' : '';
    L.narr.classList.toggle('wl', L.left.classList.contains('min'));
    L.narr.classList.toggle('wr', L.right.classList.contains('min'));
    updateNarr(started ? t : -1, d);
    const seg = segAt(d);
    clockT.textContent = fmtUs(t);
    document.getElementById('tclock2').textContent = `${fmtUs(t)} / ${fmtUs(sched.total)}`;
    const rate = seg.w > 0 ? (seg.t1 - seg.t0) / seg.w : 0;
    document.getElementById('dil').textContent = tr(`1 s on screen = ${fmtUs(rate * S.speed)} of machine time`, `1 s à l'écran = ${fmtUs(rate * S.speed)} de temps machine`);
    clockP.textContent = !S.power ? tr('power off', 'hors tension') : !started ? tr('ready · press Run', 'prêt · appuyez sur Lancer') : d >= tm.D ? tr('finished', 'terminé') : seg.name;
    pbar.style.setProperty('--p', `${(d / tm.D) * 100}%`);
    mach.textContent = sched.cfg.mode === 'cuda' ? `${MEAS.gpu} · ${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')}` : `${MEAS.machine} · ${sched.cfg.mode === 'mpi' ? tr(`${sched.p} ranks · B = ${sched.b.toLocaleString('en-US')}`, `${sched.p} rangs · B = ${sched.b.toLocaleString('en-US')}`) : tr('1 core', '1 cœur')} · ${sol.m.toLocaleString('en-US')} × ${sol.n.toLocaleString('en-US')}`;
    badge.className = `badge ${sched.calibrated ? 'cal' : 'est'}`;
    badge.textContent = sched.calibrated ? tr(`✓ calibrated on the measured run (total ${fmtUs(sched.meas.total)})`, `✓ calibré sur l'exécution mesurée (total ${fmtUs(sched.meas.total)})`) : tr('≈ timing model (no measured run of this exact configuration)', '≈ modèle temporel (aucune exécution mesurée pour cette configuration exacte)');
    const N = sched.doneSorted.length;
    const done = started ? upperF(sched.doneSorted, t) : 0;
    kCells.v.textContent = `${((done / N) * 100).toFixed(1)}%`;
    kCells.s.textContent = tr(`${Math.round((done / N) * sol.m * sol.n).toLocaleString('en-US')} of ${(sol.m * sol.n).toLocaleString('en-US')}`, `${Math.round((done / N) * sol.m * sol.n).toLocaleString('en-US')} sur ${(sol.m * sol.n).toLocaleString('en-US')}`);
    const found = started ? upperF(sched.matchT, t) : 0;
    const fk = Math.min(sol.length, Math.round((found / Math.max(1, sched.matchT.length)) * sol.length));
    kLcs.v.textContent = fk.toLocaleString('en-US');
    kLcs.s.textContent = tr(`of ${sol.length.toLocaleString('en-US')} · read backwards`, `sur ${sol.length.toLocaleString('en-US')} · lus à l'envers`);
    const nm = started ? msgUpper(sched.msgs, t) : 0;
    kMsg.v.textContent = nm.toLocaleString('en-US');
    kMsg.s.textContent = sched.cfg.mode === 'cuda' ? tr('PCIe copies', 'copies PCIe') : sched.cfg.mode === 'seq' ? tr('none: one process', 'aucun : un seul processus') : tr(`of ${sched.msgs.t0.length.toLocaleString('en-US')} MPI messages`, `sur ${sched.msgs.t0.length.toLocaleString('en-US')} messages MPI`);
    let busy = 0;
    const nu = sched.cfg.mode === 'cuda' ? SM_COUNT : sched.units.length;
    for (let u = 0; u < nu; u++) busy += busyUntil(sched.units[u], t);
    kUtil.v.textContent = started && t > 0 ? `${((busy / (nu * t)) * 100).toFixed(0)}%` : '—';
    kUtil.s.textContent = sched.cfg.mode === 'cuda' ? tr(`${smBusy} / 40 SMs busy now`, `${smBusy} / 40 SM occupés`) : tr(`${rackSt.state.filter((s) => s === 0).length} / ${sched.p} busy now`, `${rackSt.state.filter((s) => s === 0).length} / ${sched.p} occupés`);
    drawGantt(d);
    head.style.left = `${(d / tm.D) * 100}%`;
    // LCS readout: found from the end
    const suf = sol.lcs.slice(sol.lcs.length - fk);
    const shown = suf.length > 90 ? '…' + suf.slice(suf.length - 90) : suf;
    lcsOut.textContent = '';
    lcsOut.append(h('span', {class: 'dim'}, fk < sol.length ? '·'.repeat(Math.min(24, sol.length - fk)) : ''), h('span', {}, shown || ' '));
    const finished = d >= tm.D - 1e-9;
    lcsHash.innerHTML = finished
      ? `<code>${esc(resultLine(sched, sol.length, hash))}</code><span class="ok">FNV-1a ${hash} · ${tr('same hash as the C programs', 'même hash que les programmes C')}${sched.meas ? (sched.meas.hash === hash ? tr(' (measured run: ✓ identical)', ' (exécution mesurée : ✓ identique)') : '') : ''}</span>`
      : `<span class="muted">${tr(`length ${sol.length.toLocaleString('en-US')} · hash shown when the run ends`, `longueur ${sol.length.toLocaleString('en-US')} · hash affiché à la fin de l'exécution`)}</span>`;
    // log
    const ei = upperF(sched.events.map ? sched.eventT || (sched.eventT = Float64Array.from(sched.events, (e) => e.t)) : [], t) - 1;
    if (ei !== lastEv && started) {
      lastEv = ei;
      term.innerHTML = '';
      const from = Math.max(0, ei - 7);
      for (let i = from; i <= ei; i++) {
        const e = sched.events[i];
        term.append(h('div', {class: `ln ${e.kind}`}, h('span', {class: 'ts'}, fmtUs(e.t).padStart(9)), ' ', e.text));
      }
      term.scrollTop = term.scrollHeight;
    } else if (!started && term.childElementCount === 0) {
      term.append(h('div', {class: 'ln note'}, '$ ', sched.cfg.mode === 'seq' ? `./bin/lcs_seq ${argStr()}` : sched.cfg.mode === 'mpi' ? `mpirun -np ${sched.p} ./bin/lcs_mpi ${argStr()}${sched.cfg.B ? ` -b ${sched.cfg.B}` : ''}` : `./bin/lcs_cuda ${argStr()} -k ${sched.cfg.kernel}${sched.cfg.kernel === 3 ? ` -b ${sched.cfg.T}` : ''} -t ${sched.cfg.tb}`));
      if (sched.cfg.mode === 'mpi' && !sched.cfg.progress) term.prepend(h('div', {class: 'ln note'}, '$ export LCS_NO_PROGRESS=1'));
    }
  }
  const cmdLine = () => (!sched ? '' : sched.cfg.mode === 'seq' ? `./bin/lcs_seq ${argStr()}` : sched.cfg.mode === 'mpi' ? `mpirun -np ${sched.p} ./bin/lcs_mpi ${argStr()}${sched.cfg.B ? ` -b ${sched.cfg.B}` : ''}` : `./bin/lcs_cuda ${argStr()} -k ${sched.cfg.kernel}${sched.cfg.kernel === 3 ? ` -b ${sched.cfg.T}` : ''} -t ${sched.cfg.tb}`);
  const argStr = () => (S.input.kind === 'str' ? `-X ${S.input.X} -Y ${S.input.Y}` : `-m ${S.input.m} -n ${S.input.n}${S.input.seed !== 42 ? ` -s ${S.input.seed}` : ''}${S.input.alpha !== 'ACGT' ? ` -a ${S.input.alpha}` : ''}`);

  // ------------------------------------------------------------------ boot
  const fit = () => {
    W.resize(innerWidth, innerHeight);
    if (sched) {
      drawGanttBase();
      drawScrub();
    }
  };
  addEventListener('resize', fit);
  if (innerWidth <= 900) {
    L.left.classList.add('min');
    L.right.classList.add('min');
  }
  fit();
  const q = new URLSearchParams(location.search);
  (async () => {
    await loadScenario(q.get('scenario') || 'mpi8', false);
    if (q.has('view')) setView(q.get('view'));
    if (q.has('t')) S.disp = clamp(+q.get('t'), 0, tm.D);
    if (q.has('quality') && QUALITY[q.get('quality')]) {
      W.setQuality(QUALITY[q.get('quality')]);
      autoQ = false;
    }
    if (q.has('sel')) S.sel = +q.get('sel');
    if (q.has('open')) S.open = +q.get('open');
    Object.assign(cam, tgt);
    await W.renderer.compileAsync(W.scene, W.camera).catch(() => {});
    requestAnimationFrame(frame);
    if (!q.has('notour') && !q.has('scenario')) startTour();
    window.LAB = {S, W, get sched() {
      return sched;
    }, setView, loadScenario, startTour, takeOver, tm: () => tm, dbg: () => ({t: dispToSim(S.disp), sm: gpuSt.smState.slice(0, 8), us: unitState(sched.units[0], dispToSim(S.disp))})};
  })();
}
