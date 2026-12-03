// The overlay: the control console (numbered steps, option cards, switches, sliders), the
// telemetry panel (clock, readouts, per-unit Gantt chart, comparison, terminal log), the timeline and the
// callouts. Components here only build DOM and report changes; app.js owns the state.
import {LANG, setLang, tr} from './lang.js';

export const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};

export const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor"/></svg>',
  step: '<svg viewBox="0 0 24 24"><path d="M6 5v14l9-7zM16 5h3v14h-3z" fill="currentColor"/></svg>',
  reset: '<svg viewBox="0 0 24 24"><path d="M12 5a7 7 0 1 1-6.6 4.7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 4v6h6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  help: '<svg viewBox="0 0 24 24"><path d="M9.2 9a3 3 0 1 1 4.3 2.7c-.9.5-1.5 1.1-1.5 2.3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="18" r="1.4" fill="currentColor"/></svg>',
  panel: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zM10 5v14" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
};

/** Physical toggle switch: lever + LED. */
export function toggle({label, sub = '', on = false, onChange, led = 'amber', big = false}) {
  const lever = h('button', {class: `lever${on ? ' on' : ''}${big ? ' big' : ''}`, 'aria-pressed': on ? 'true' : 'false', 'aria-label': label}, h('i'));
  const ledEl = h('span', {class: `led ${led}${on ? ' lit' : ''}`});
  const subEl = h('small', {}, sub);
  const el = h('div', {class: 'sw'}, lever, h('div', {class: 'swl'}, h('b', {}, label), subEl), ledEl);
  const api = {
    el,
    get on() {
      return lever.classList.contains('on');
    },
    set(v, silent = true) {
      lever.classList.toggle('on', !!v);
      lever.setAttribute('aria-pressed', v ? 'true' : 'false');
      ledEl.classList.toggle('lit', !!v);
      if (!silent) onChange?.(!!v);
    },
    sub(t) {
      subEl.textContent = t;
    },
    disable(d) {
      el.classList.toggle('disabled', !!d);
    },
  };
  lever.addEventListener('click', () => api.set(!api.on, false));
  return api;
}

/** Rotary selector: a knob whose pointer sits on one of the option marks around it. */
export function rotary({label, options, value, onChange, sub = ''}) {
  const n = options.length;
  const span = Math.min(270, 60 * (n - 1));
  const ang = (i) => (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1));
  const knob = h('button', {class: 'knob', 'aria-label': label}, h('i'));
  const marks = options.map((o, i) => {
    const a = (ang(i) - 90) * (Math.PI / 180);
    const m = h('button', {class: 'mark', style: `left:${50 + Math.cos(a) * 46}%;top:${50 + Math.sin(a) * 46}%`}, o.label);
    m.addEventListener('click', () => api.set(o.value, false));
    return m;
  });
  const dial = h('div', {class: 'dial'}, knob, ...marks);
  const subEl = h('small', {}, sub);
  const el = h('div', {class: 'rot'}, dial, h('div', {class: 'rotl'}, h('b', {}, label), subEl));
  let cur = value;
  const api = {
    el,
    get value() {
      return cur;
    },
    set(v, silent = true) {
      const i = Math.max(0, options.findIndex((o) => o.value === v));
      cur = options[i].value;
      knob.style.setProperty('--a', `${ang(i)}deg`);
      marks.forEach((m, k) => m.classList.toggle('sel', k === i));
      if (!silent) onChange?.(cur);
    },
    sub(t) {
      subEl.textContent = t;
    },
    disable(d) {
      el.classList.toggle('disabled', !!d);
    },
  };
  knob.addEventListener('click', () => {
    const i = options.findIndex((o) => o.value === cur);
    api.set(options[(i + 1) % n].value, false);
  });
  api.set(value);
  return api;
}

/** Segmented chips. */
export function chips({options, value, onChange, cls = ''}) {
  const btns = options.map((o) => {
    const b = h('button', {class: 'chip', title: o.title || ''}, o.label);
    b.addEventListener('click', () => api.set(o.value, false));
    return b;
  });
  const el = h('div', {class: `chips ${cls}`}, ...btns);
  let cur = value;
  const api = {
    el,
    get value() {
      return cur;
    },
    set(v, silent = true) {
      cur = v;
      btns.forEach((b, k) => b.classList.toggle('sel', options[k].value === v));
      if (!silent) onChange?.(v);
    },
    disable(d) {
      el.classList.toggle('disabled', !!d);
    },
  };
  api.set(value);
  return api;
}

/** Option cards: a title and one line of explanation per option (clearer than a knob). */
export function cards({options, value, onChange, cls = ''}) {
  const btns = options.map((o) => {
    const b = h('button', {class: 'card', type: 'button'}, h('b', {}, o.label), o.sub ? h('small', {}, o.sub) : null);
    b.addEventListener('click', () => api.set(o.value, false));
    return b;
  });
  const el = h('div', {class: `cards ${cls}`}, ...btns);
  let cur = value;
  const api = {
    el,
    get value() {
      return cur;
    },
    set(v, silent = true) {
      cur = v;
      btns.forEach((b, k) => b.classList.toggle('sel', options[k].value === v));
      if (!silent) onChange?.(v);
    },
    sub() {},
    disable(d) {
      el.classList.toggle('disabled', !!d);
    },
  };
  api.set(value);
  return api;
}

export const section = (title, ...kids) => h('section', {class: 'sec'}, h('h3', {}, title), ...kids);
/** A numbered step of the console: number, title, one line saying what it is for. */
export const step = (n, title, hint, ...kids) =>
  h('section', {class: 'sec step'}, h('h3', {}, h('i', {class: 'num'}, String(n)), title), hint ? h('p', {class: 'hint'}, hint) : null, ...kids);
export const hint = (text) => h('p', {class: 'hint'}, text);

export function buildLayout(app) {
  const top = h(
    'header',
    {class: 'top'},
    h('div', {class: 'brand'}, h('span', {class: 'logo'}), h('div', {}, h('b', {}, 'LCS Machine Lab', h('span', {class: 'sig', title: tr('made by DAG', 'réalisé par DAG')}, 'by DAG')), h('small', {}, tr('Longest Common Subsequence · MPI cluster & CUDA GPU · live simulator', 'Plus longue sous-séquence commune · cluster MPI & GPU CUDA')))),
    h('div', {class: 'scen'}, h('label', {for: 'scenario'}, tr('Scenario', 'Scénario')), h('select', {id: 'scenario'})),
    h(
      'div',
      {class: 'tr'},
      h('button', {class: 'tour', id: 'tour'}, h('i'), h('span', {}, tr('Auto tour', 'Visite auto'))),
      h('div', {class: 'seg', id: 'quality'}),
      h('button', {class: 'ib', id: 'snap', title: tr('Save a 3840 × 2160 snapshot', 'Enregistrer une capture 3840 × 2160'), html: ICON.camera}),
      h('button', {class: 'ib', id: 'full', title: tr('Full screen (F)', 'Plein écran (F)'), html: ICON.full}),
      h('button', {class: 'ib', id: 'helpBtn', title: tr('Controls (?)', 'Commandes (?)'), html: ICON.help}),
      // language: EN | FR (the page reloads in the other language)
      h('div', {class: 'lang', role: 'group', 'aria-label': tr('Language', 'Langue')},
        ...[['en', 'English'], ['fr', 'Français']].map(([l, name]) => h('button', {
          class: `lb${l === LANG ? ' sel' : ''}`,
          type: 'button',
          lang: l,
          title: name,
          'aria-pressed': l === LANG ? 'true' : 'false',
          onclick: () => l !== LANG && setLang(l),
        }, l.toUpperCase()))),
    ),
  );
  const left = h('aside', {class: 'panel left', id: 'console'}, h('div', {class: 'ph'}, h('span', {}, tr('Control console', 'Console de commande')), h('button', {class: 'ib sm collapse', 'data-for': 'console', html: ICON.panel})));
  const right = h('aside', {class: 'panel right', id: 'tele'}, h('div', {class: 'ph'}, h('span', {}, tr('Telemetry', 'Télémétrie')), h('button', {class: 'ib sm collapse', 'data-for': 'tele', html: ICON.panel})));
  const foot = h(
    'footer',
    {class: 'timeline'},
    h('div', {class: 'tbtns'}, h('button', {class: 'tb play', id: 'play', html: ICON.play, title: tr('Run / halt (Space)', 'Lancer / arrêter (Espace)')}), h('button', {class: 'tb', id: 'stepBtn', html: ICON.step, title: tr('Next event (S)', 'Événement suivant (S)')}), h('button', {class: 'tb', id: 'resetBtn', html: ICON.reset, title: tr('Reset (R)', 'Réinitialiser (R)')})),
    h('div', {class: 'scrub', id: 'scrub'}, h('canvas', {id: 'scrubC'}), h('div', {class: 'head', id: 'head'})),
    h('div', {class: 'tinfo'}, h('b', {id: 'tclock2'}, '0'), h('small', {id: 'dil'}, '')),
    h('div', {id: 'speed'}),
  );
  const brief = h('div', {class: 'brief', id: 'brief'}, h('small', {id: 'briefK'}), h('b', {id: 'briefT'}), h('p', {id: 'briefP'}));
  // the narration: what is happening now, in plain words; at the end, how the answer was read
  const narr = h('div', {class: 'narr', id: 'narr'}, h('div', {class: 'nk', id: 'narrK'}), h('div', {class: 'nt', id: 'narrT'}), h('div', {class: 'nd', id: 'narrD'}),
    h('button', {class: 'nx', id: 'narrX', title: tr('Hide (it comes back at the next run)', 'Masquer (réapparaît à la prochaine exécution)')}, '×'));
  const tip = h('div', {class: 'tip', id: 'tip'});
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.id = 'leaders';
  const callouts = h('div', {id: 'callouts'});
  const loading = h('div', {class: 'loading', id: 'loading'}, h('div', {class: 'lbox'}, h('b', {id: 'loadT'}, tr('Solving', 'Résolution')), h('div', {class: 'bar'}, h('i', {id: 'loadBar'})), h('small', {id: 'loadS'}, '')));
  const help = h(
    'div',
    {class: 'modal', id: 'help'},
    h(
      'div',
      {class: 'mbox'},
      h('h2', {}, tr('Learn the basics', 'Les notions de base')),
      h(
        'div',
        {class: 'basics'},
        ...[
          ['LCS', tr('The longest common subsequence of X and Y: the longest string whose letters appear in both, in the same order, not necessarily next to each other. GAATTCAGTTA and GGATCGA share GATCGA.',
            'La plus longue sous-séquence commune de X et Y : la plus longue chaîne dont les lettres apparaissent dans les deux, dans le même ordre, mais pas forcément côte à côte. GAATTCAGTTA et GGATCGA ont en commun GATCGA.')],
          [tr('The score matrix L', 'La matrice des scores L'), tr('L[i][j] is the length of the LCS of the first i letters of X and the first j letters of Y. Same letters: L[i][j] = L[i−1][j−1] + 1 (diagonal). Different: the larger of the cell above and the cell on the left. L[m][n] is the answer\u2019s length.',
            'L[i][j] est la longueur de la LCS des i premières lettres de X et des j premières lettres de Y. Lettres égales : L[i][j] = L[i−1][j−1] + 1 (diagonale). Lettres différentes : le maximum entre la cellule du dessus et celle de gauche. L[m][n] est la longueur de la réponse.')],
          [tr('Phase 2, the traceback', 'Phase 2, la remontée (traceback)'), tr('Start at L[m][n] and walk back: diagonally on equal letters (keep the letter), otherwise up or left toward the larger value. The kept letters, read backwards, are the LCS.',
            "On part de L[m][n] et on remonte : en diagonale si les lettres sont égales (on garde la lettre), sinon vers le haut ou vers la gauche, du côté de la plus grande valeur. Les lettres gardées, lues à l'envers, forment la LCS.")],
          [tr('Why it can run in parallel', 'Pourquoi on peut paralléliser'), tr('A cell only needs its neighbours above and on the left. All the cells of one anti-diagonal (i + j constant) are independent: they can be computed at the same time.',
            "Une cellule ne dépend que de ses voisines du dessus et de gauche. Toutes les cellules d'une même anti-diagonale (i + j constant) sont indépendantes : on peut les calculer en même temps.")],
          [tr('MPI cluster', 'Cluster MPI'), tr('Separate computers (ranks) that only share data by sending messages. Each rank owns a strip of columns; after a block of B rows it sends its last column (the halo) to the next rank, so the ranks work as a pipeline.',
            "Des machines séparées (les rangs) qui ne partagent leurs données qu'en s'envoyant des messages. Chaque rang possède une bande de colonnes ; après chaque bloc de B lignes, il envoie sa dernière colonne (le halo) au rang suivant : les rangs travaillent en pipeline.")],
          [tr('CUDA GPU', 'GPU CUDA'), tr('Thousands of small threads in 40 streaming multiprocessors. One kernel launch computes one anti-diagonal (k1, k2), or tiles of T×T cells in fast shared memory (k3).',
            'Des milliers de petits threads répartis sur 40 multiprocesseurs (SM). Un lancement de noyau calcule une anti-diagonale (k1, k2), ou des tuiles de T×T cellules dans la mémoire partagée rapide (k3).')],
        ].map(([k, v]) => h('div', {class: 'b'}, h('b', {}, k), h('span', {}, v))),
      ),
      h('h2', {class: 'learn'}, tr('Controls', 'Commandes')),
      h(
        'div',
        {class: 'keys'},
        ...[
          [tr('Drag', 'Glisser'), tr('orbit the camera', 'faire tourner la caméra')],
          [tr('Right-drag / Shift-drag', 'Clic droit / Maj + glisser'), tr('pan', 'déplacer la vue')],
          [tr('Wheel / pinch', 'Molette / pincement'), tr('zoom toward the cursor', 'zoomer vers le curseur')],
          [tr('Double-click', 'Double-clic'), tr('fly to the part under the cursor', "aller à l'élément sous le curseur")],
          [tr('Click a node / SM', 'Clic sur un nœud / SM'), tr('select it (the matrix shows only its cells)', 'le sélectionner (la matrice ne montre que ses cellules)')],
          [tr('Hover a cell', "Survol d'une cellule"), tr('L[i][j], who computed it and when', "L[i][j], qui l'a calculée et quand")],
          [tr('Space', 'Espace'), tr('run / halt', 'lancer / arrêter')],
          ['S', tr('step to the next event', "passer à l'événement suivant")],
          ['R', tr('reset the run', "réinitialiser l'exécution")],
          ['1 – 9', tr('camera views', 'vues de la caméra')],
          ['L', tr('labels on / off', 'afficher / masquer les étiquettes')],
          ['H', tr('hide the panels', 'masquer les panneaux')],
          ['F', tr('full screen', 'plein écran')],
          ['T', tr('auto tour', 'visite automatique')],
        ].map(([k, v]) => h('div', {class: 'k'}, h('kbd', {}, k), h('span', {}, v))),
      ),
      h('p', {class: 'mnote'}, tr('Every number comes from the real LCS of the chosen input (same generator and hash as the C programs) and from a timing model of the MPI and CUDA programs, calibrated on their measured runs.',
        "Chaque nombre provient de la vraie LCS de l'entrée choisie (même générateur et même hash que les programmes C) et d'un modèle temporel des programmes MPI et CUDA, calibré sur leurs exécutions mesurées.")),
      h('p', {class: 'mnote sigline'}, 'LCS Machine Lab · by DAG'),
      h('button', {class: 'btn', id: 'helpClose'}, tr('Close', 'Fermer')),
    ),
  );
  app.append(svg, callouts, top, left, right, foot, brief, narr, tip, loading, help);
  return {top, left, right, foot, brief, narr, tip, svg, callouts, loading, help};
}
