// expmod tab: how a^y mod n is computed, step by step.
//  left  = course Exercise 1d, recursive divide and conquer Expmod(a, y, n)
//  right = left-to-right square-and-multiply, as in src/common/bn.h mont_exp_m
// Pure logic (modpow, dcTrace, smTrace) is exported for testing.
import {tr} from './lang.js';

export const PRESETS = [
  {a: 726n, y: 71n, n: 1073n, label: '726^71 mod 1073', note: tr('HELLO, block 1 → 436', 'HELLO, bloc 1 → 436')},
  {a: 436n, y: 1079n, n: 1073n, label: '436^1079 mod 1073', note: tr('decrypt → 726', 'déchiffrement → 726')},
  {a: 10n, y: 7n, n: 5141n, label: '10^7 mod 5141', note: tr('Bob, block 010 → 755', 'Bob, bloc 010 → 755')},
  {a: 755n, y: 4279n, n: 5141n, label: '755^4279 mod 5141', note: 'Alice → 010'},
];

const MAX_BITS = 4096;

export function modpow(a, y, n) {
  let r = 1n % n, b = ((a % n) + n) % n, e = y;
  while (e > 0n) { if (e & 1n) r = (r * b) % n; b = (b * b) % n; e >>= 1n; }
  return r;
}

// Recursive Expmod, unrolled. Returns {down, up, result, sq, mul}.
// down[i] = {b, y, even}: the call Expmod(b, y, n) (b already reduced mod n).
// up[j]   = {b, y, even, sub, prod, r}: value returned by that call, from the deepest one back up.
export function dcTrace(a, y, n) {
  const down = [];
  let b = a % n, e = y;
  while (e > 1n) { down.push({b, y: e, even: (e & 1n) === 0n, next: (b * b) % n, sq: b * b}); b = (b * b) % n; e >>= 1n; }
  down.push({b, y: e, base: true});
  const up = [];
  let r = e === 0n ? 1n % n : b;
  up.push({b, y: e, base: true, r});
  let mul = 0;
  for (let i = down.length - 2; i >= 0; i--) {
    const d = down[i];
    if (d.even) up.push({b: d.b, y: d.y, even: true, sub: r, r});
    else { const prod = d.b * r; mul++; r = prod % n; up.push({b: d.b, y: d.y, even: false, sub: up[up.length - 1].r, prod, r}); }
  }
  return {down, up, result: r, sq: down.length - 1, mul};
}

// Left-to-right square-and-multiply exactly like mont_exp_m: r = 1; for each bit: r = r², if bit: r = r·a.
export function smTrace(a, y, n) {
  const bits = y.toString(2);
  const x = a % n, rows = [];
  let r = 1n % n, sq = 0, mul = 0;
  if (y === 0n) return {bits: '0', rows: [], result: r, sq, mul};
  for (let i = 0; i < bits.length; i++) {
    const before = r, s = (r * r) % n; sq++;
    let after = s;
    if (bits[i] === '1') { after = (s * x) % n; mul++; }
    rows.push({i, bit: bits[i], before, s, r: after, pos: bits.length - 1 - i});
    r = after;
  }
  return {bits, rows, result: r, sq, mul};
}

export function parseBig(v) {
  const t = String(v).trim().replace(/[\s_]/g, '');
  if (!/^(0x[0-9a-f]+|\d+)$/i.test(t)) return null;
  return BigInt(t);
}

const CSS = `
.em-root { height: 100%; display: flex; flex-direction: column; gap: 6px; font: 11.5px/1.35 Inter, system-ui, sans-serif; color: var(--ink, #141821); min-height: 0; }
.em-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 6px; flex: none; }
.em-pre { display: flex; gap: 3px; flex-wrap: wrap; }
.em-pre button, .em-ctl button { border: 1px solid var(--line, rgba(20,24,33,.09)); background: #fff; border-radius: 8px; height: 24px; padding: 0 7px; font-size: 11px; white-space: nowrap; color: var(--ink2, #4b5363); }
.em-pre button b { font: 600 11px 'JetBrains Mono', monospace; color: var(--ink, #141821); }
.em-pre button i { font-style: normal; color: var(--ink3, #8a92a0); margin-left: 4px; font-size: 10px; }
.em-pre button.em-on { background: #141821; border-color: #141821; color: #c3c9d4; }
.em-pre button.em-on b { color: #fff; } .em-pre button.em-on i { color: #c3c9d4; }
.em-in { display: flex; gap: 4px; align-items: center; color: var(--ink3, #8a92a0); font-size: 11px; }
.em-in input { width: 58px; height: 24px; border: 1px solid var(--line, rgba(20,24,33,.09)); border-radius: 7px; padding: 0 6px; font: 11px 'JetBrains Mono', monospace; background: #fff; color: var(--ink, #141821); }
.em-in input.em-bad { border-color: var(--red, #d93a2b); }
.em-in .em-go { height: 24px; border-radius: 7px; border: 1px solid var(--line, rgba(20,24,33,.09)); background: #fff; padding: 0 8px; font-size: 11px; }
.em-ctl { display: flex; gap: 3px; align-items: center; margin-left: auto; }
.em-ctl button.em-play { background: var(--acc, #ff6a1a); border-color: var(--acc, #ff6a1a); color: #fff; font-weight: 700; min-width: 58px; }
.em-ctl .em-pos { font: 11px 'JetBrains Mono', monospace; color: var(--ink3, #8a92a0); min-width: 54px; text-align: right; }
.em-res { font: 600 11.5px 'JetBrains Mono', monospace; padding: 2px 8px; border-radius: 7px; background: var(--panel2, rgba(246,247,249,.9)); border: 1px solid var(--line, rgba(20,24,33,.09)); white-space: nowrap; }
.em-res.em-ok { color: var(--ok, #17c27a); border-color: rgba(23,194,122,.35); background: rgba(23,194,122,.07); }
.em-res.em-err { color: var(--red, #d93a2b); }
.em-msg { color: var(--red, #d93a2b); font-size: 11px; }
.em-views { flex: 1; min-height: 0; display: flex; gap: 8px; }
.em-view { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; border: 1px solid var(--line, rgba(20,24,33,.09)); border-radius: 10px; background: var(--panel2, rgba(246,247,249,.9)); min-height: 0; }
.em-hd { display: flex; align-items: baseline; gap: 8px; padding: 4px 9px; border-bottom: 1px solid var(--line, rgba(20,24,33,.09)); flex: none; }
.em-hd b { font-size: 10.5px; text-transform: uppercase; letter-spacing: .07em; color: var(--ink2, #4b5363); white-space: nowrap; }
.em-hd span { color: var(--ink3, #8a92a0); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.em-hd code, .em-foot code, .em-row code { font-family: 'JetBrains Mono', monospace; }
.em-list { flex: 1; min-height: 40px; overflow: auto; padding: 3px 0; scrollbar-width: thin; }
.em-row { display: flex; gap: 8px; align-items: baseline; padding: 1px 9px; border-left: 3px solid transparent; white-space: nowrap; font-size: 11px; }
.em-row .em-k { font: 10.5px 'JetBrains Mono', monospace; color: var(--ink3, #8a92a0); min-width: 22px; text-align: right; flex: none; }
.em-row .em-t { font-family: 'JetBrains Mono', monospace; color: var(--ink, #141821); }
.em-row .em-c { color: var(--ink3, #8a92a0); font-size: 10.5px; }
.em-row .em-v { font: 700 11px 'JetBrains Mono', monospace; color: var(--blue, #2f7bff); margin-left: auto; padding-left: 10px; }
.em-row.em-sep { color: var(--ink3, #8a92a0); font-size: 10px; text-transform: uppercase; letter-spacing: .07em; padding-top: 3px; }
.em-row.em-cur { background: rgba(255,106,26,.10); border-left-color: var(--acc, #ff6a1a); }
.em-row.em-cur .em-v { color: var(--acc, #ff6a1a); }
.em-row.em-fut { opacity: .32; }
.em-tag { display: inline-block; font: 700 9.5px Inter, system-ui, sans-serif; padding: 0 5px; border-radius: 5px; text-transform: uppercase; letter-spacing: .04em; }
.em-tag.em-ev { background: rgba(47,123,255,.12); color: var(--blue, #2f7bff); }
.em-tag.em-od { background: rgba(227,160,8,.16); color: #9a6c00; }
.em-tag.em-ba { background: rgba(23,194,122,.14); color: #0d8a55; }
.em-bits { font: 11px 'JetBrains Mono', monospace; letter-spacing: .05em; }
.em-bits span { padding: 0 1px; border-radius: 3px; }
.em-bits span.em-bc { background: var(--acc, #ff6a1a); color: #fff; }
.em-bits span.em-bf { color: var(--ink3, #8a92a0); }
.em-foot { flex: none; padding: 3px 9px; border-top: 1px solid var(--line, rgba(20,24,33,.09)); color: var(--ink2, #4b5363); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.em-foot b { font-family: 'JetBrains Mono', monospace; color: var(--ink, #141821); }
@media (max-width: 900px) { .em-views { flex-direction: column; } .em-view { min-height: 120px; } .em-ctl { margin-left: 0; } }
`;

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'em-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
// shorten huge numbers so rows stay on one line
const f = (v) => { const s = v.toString(); return s.length > 34 ? `${s.slice(0, 14)}…${s.slice(-14)} (${s.length} ${tr('digits', 'chiffres')})` : s; };

export function mountExpmod(el) {
  injectStyle();
  el.classList.add('em-root');
  el.innerHTML = `
  <div class="em-bar">
    <div class="em-pre"></div>
    <form class="em-in"><code>a</code><input name="a" spellcheck="false"><code>y</code><input name="y" spellcheck="false"><code>n</code><input name="n" spellcheck="false"><button class="em-go" type="submit">${tr('Go', 'Calculer')}</button><span class="em-msg"></span></form>
    <div class="em-ctl"><button data-a="reset" title="${tr('Reset', 'Réinitialiser')}">⟲ ${tr('Reset', 'Réinitialiser')}</button><button data-a="prev" title="${tr('Step back', 'Étape précédente')}">◀</button><button data-a="play" class="em-play">▶ ${tr('Play', 'Lecture')}</button><button data-a="next" title="${tr('Step forward', 'Étape suivante')}">▶</button><span class="em-pos"></span></div>
    <span class="em-res"></span>
  </div>
  <div class="em-views">
    <div class="em-view"><div class="em-hd"><b>${tr('Divide and conquer (course Expmod)', 'Diviser pour régner (Expmod du cours)')}</b><span>${tr('y even: (a²)^(y/2) · y odd: a·(a²)^((y−1)/2) · y = 1: a', 'y pair : (a²)^(y/2) · y impair : a·(a²)^((y−1)/2) · y = 1 : a')}</span></div><div class="em-list em-dc"></div><div class="em-foot em-dcf"></div></div>
    <div class="em-view"><div class="em-hd"><b>${tr('Square-and-multiply (what bn.h does)', 'Carré et multiplication (ce que fait bn.h)')}</b><span class="em-bits"></span></div><div class="em-list em-sm"></div><div class="em-foot em-smf"></div></div>
  </div>`;
  const q = (s) => el.querySelector(s);
  const form = q('.em-in'), msg = q('.em-msg'), pos = q('.em-pos'), res = q('.em-res'), playBtn = q('.em-play');
  const dcList = q('.em-dc'), smList = q('.em-sm');

  let cur = null, step = 0, total = 1, timer = null, dcRows = [], smRows = [];

  const preBox = q('.em-pre');
  PRESETS.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<b>${esc(p.label)}</b><i>(${esc(p.note)})</i>`;
    b.onclick = () => load(p);
    b.dataset.i = i;
    preBox.appendChild(b);
  });

  function stop() { if (timer) clearInterval(timer); timer = null; playBtn.textContent = tr('▶ Play', '▶ Lecture'); }
  function play() {
    if (step >= total - 1) step = 0;
    playBtn.textContent = '❚❚ Pause';
    timer = setInterval(() => { if (step >= total - 1) { stop(); return; } step++; paint(); }, 500);
    paint();
  }

  function load(p) {
    stop();
    let a, y, n;
    try { a = BigInt(p.a); y = BigInt(p.y); n = BigInt(p.n); } catch { msg.textContent = tr('not an integer', 'valeur non entière'); return false; }
    if (n < 2n) { msg.textContent = tr('n must be ≥ 2', 'n doit être ≥ 2'); return false; }
    if (a < 0n || y < 0n) { msg.textContent = tr('a, y must be ≥ 0', 'a et y doivent être ≥ 0'); return false; }
    if (y.toString(2).length > MAX_BITS) { msg.textContent = tr(`y over ${MAX_BITS} bits`, `y dépasse ${MAX_BITS} bits`); return false; }
    msg.textContent = '';
    form.a.value = a; form.y.value = y; form.n.value = n;
    [...form.querySelectorAll('input')].forEach((i) => i.classList.remove('em-bad'));
    preBox.querySelectorAll('button').forEach((b) => {
      const pr = PRESETS[b.dataset.i];
      b.classList.toggle('em-on', pr.a === a && pr.y === y && pr.n === n);
    });
    const dc = dcTrace(a, y, n), sm = smTrace(a, y, n), ref = modpow(a, y, n);
    cur = {a, y, n, dc, sm, ref, label: p.label};
    build();
    step = 0;
    total = Math.max(dcRows.length, smRows.length, 1);
    paint();
    return true;
  }

  function row(k, text, val, comment) {
    return `<div class="em-row"><span class="em-k">${k}</span><span class="em-t">${text}</span>${comment ? `<span class="em-c">${comment}</span>` : ''}${val != null ? `<span class="em-v">${val}</span>` : ''}</div>`;
  }

  function build() {
    const {n, dc, sm, a, y, ref} = cur;
    const N = f(n);
    // divide and conquer: calls going down, then values coming back up
    let h = `<div class="em-row em-sep">${tr('calls ↓', 'appels ↓')}</div>`;
    dc.down.forEach((d, i) => {
      const call = `Expmod(${f(d.b)}, ${f(d.y)}, ${N})`;
      if (d.base) {
        h += row(i, `${call}`, null, `<span class="em-tag em-ba">${d.y === 0n ? 'y = 0' : 'y = 1'}</span> → ${tr('return', 'renvoie')} ${d.y === 0n ? '1' : 'a'}`);
      } else {
        const half = d.even ? `${f(d.y)}/2 = ${f(d.y >> 1n)}` : `(${f(d.y)}−1)/2 = ${f(d.y >> 1n)}`;
        const tag = d.even ? `<span class="em-tag em-ev">${tr('even', 'pair')}</span>` : `<span class="em-tag em-od">${tr('odd', 'impair')}</span>`;
        const next = `Expmod(${f(d.next)}, ${f(d.y >> 1n)}, n)`;
        h += row(i, `${call}`, null, `${tag} ${half} → ${d.even ? '' : `${f(d.b)} · `}${next} &nbsp; a² = ${f(d.sq)} ≡ ${f(d.next)}`);
      }
    });
    h += `<div class="em-row em-sep">${tr('values ↑', 'valeurs ↑')}</div>`;
    dc.up.forEach((u, j) => {
      const k = dc.down.length + j;
      if (u.base) h += row(k, `Expmod(${f(u.b)}, ${f(u.y)}, n)`, f(u.r), tr('base case', 'cas de base'));
      else if (u.even) h += row(k, `Expmod(${f(u.b)}, ${f(u.y)}, n)`, f(u.r), tr(`<span class="em-tag em-ev">even</span> = value below, no multiplication`, `<span class="em-tag em-ev">pair</span> = valeur du dessous, sans multiplication`));
      else h += row(k, `Expmod(${f(u.b)}, ${f(u.y)}, n)`, f(u.r), `<span class="em-tag em-od">${tr('odd', 'impair')}</span> ${f(u.b)} · ${f(u.sub)} = ${f(u.prod)} mod ${N}`);
    });
    dcList.innerHTML = h;
    dcRows = [...dcList.querySelectorAll('.em-row:not(.em-sep)')];
    q('.em-dcf').innerHTML = tr(`<b>${dc.down.length}</b> calls · <b>${dc.sq}</b> squarings (a² passed down) + <b>${dc.mul}</b> multiplications (odd y, coming up) → result <b>${f(dc.result)}</b>`,
      `<b>${dc.down.length}</b> appels · <b>${dc.sq}</b> carrés (a² transmis à la descente) + <b>${dc.mul}</b> multiplications (y impair, à la remontée) → résultat <b>${f(dc.result)}</b>`);

    // square and multiply
    q('.em-bits').innerHTML = `y = ${f(y)} = <span class="em-bw">${sm.bits.length > 80 ? '' : [...sm.bits].map((c) => `<span>${c}</span>`).join('')}</span>${sm.bits.length > 80 ? tr(`${sm.bits.length}-bit`, `nombre de ${sm.bits.length} bits`) : '₂'}`;
    let s = `<div class="em-row em-sep"><span class="em-k">bit</span><span>${tr('operation (r starts at 1, a = ', 'opération (r part de 1, a = ')}${f(a % n)})</span><span class="em-v" style="color:inherit">r mod n</span></div>`;
    sm.rows.forEach((r) => {
      const op = r.bit === '1'
        ? `<span class="em-tag em-od">${tr('square + multiply', 'carré + multiplication')}</span> <code>${f(r.before)}² ≡ ${f(r.s)}, · ${f(a % n)} ≡ ${f(r.r)}</code>`
        : `<span class="em-tag em-ev">${tr('square', 'carré')}</span> <code>${f(r.before)}² ≡ ${f(r.s)}</code>`;
      s += `<div class="em-row"><span class="em-k">${r.bit}</span><span class="em-t">${op}</span><span class="em-c">bit ${r.pos}</span><span class="em-v">${f(r.r)}</span></div>`;
    });
    if (!sm.rows.length) s += row('–', tr('y = 0, no bits: r = 1', 'y = 0, aucun bit : r = 1'), f(sm.result));
    smList.innerHTML = s;
    smRows = [...smList.querySelectorAll('.em-row:not(.em-sep)')];
    const k = sm.bits.length;
    q('.em-smf').innerHTML = tr(`<b>${sm.sq}</b> squarings + <b>${sm.mul}</b> multiplications (k = ${k} bits, popcount = ${sm.mul}) → Θ(k) multiplications of k-bit numbers → Θ(k³)`,
      `<b>${sm.sq}</b> carrés + <b>${sm.mul}</b> multiplications (k = ${k} bits, popcount = ${sm.mul}) → Θ(k) multiplications de nombres de k bits → Θ(k³)`);

    const ok = dc.result === ref && sm.result === ref;
    res.className = 'em-res ' + (ok ? 'em-ok' : 'em-err');
    res.dataset.final = `= ${f(ref)} ${ok ? '✓ modpow' : tr('✗ mismatch', '✗ résultats différents')}`;
  }

  function mark(rows, i) {
    rows.forEach((r, j) => { r.classList.toggle('em-cur', j === i); r.classList.toggle('em-fut', j > i); });
    const r = rows[i];
    if (r) { const L = r.parentElement; const top = r.offsetTop - L.offsetTop; if (top < L.scrollTop || top + r.offsetHeight > L.scrollTop + L.clientHeight) L.scrollTop = top - L.clientHeight / 2; }
  }

  function paint() {
    if (!cur) return;
    const map = (len) => (total <= 1 ? len - 1 : Math.round((step * (len - 1)) / (total - 1)));
    mark(dcRows, map(dcRows.length));
    const si = map(smRows.length);
    mark(smRows, si);
    const bitSpans = el.querySelectorAll('.em-bw > span');
    bitSpans.forEach((b, j) => { b.className = j === si ? 'em-bc' : j > si ? 'em-bf' : ''; });
    pos.textContent = `${step + 1} / ${total}`;
    const done = step >= total - 1;
    res.textContent = done ? res.dataset.final : '= …';
    res.classList.toggle('em-ok', done && res.dataset.final.includes('✓'));
  }

  q('.em-ctl').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !cur) return;
    const a = b.dataset.a;
    if (a === 'play') { if (timer) stop(); else play(); return; }
    stop();
    if (a === 'prev') step = Math.max(0, step - 1);
    if (a === 'next') step = Math.min(total - 1, step + 1);
    if (a === 'reset') step = 0;
    paint();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = {a: parseBig(form.a.value), y: parseBig(form.y.value), n: parseBig(form.n.value)};
    let bad = false;
    for (const k of ['a', 'y', 'n']) { const badK = v[k] === null || (k === 'n' && v.n < 2n); form[k].classList.toggle('em-bad', badK); bad = bad || badK; }
    if (bad) { msg.textContent = v.n !== null && v.n < 2n ? tr('n must be ≥ 2', 'n doit être ≥ 2') : tr('integers only', 'entiers uniquement'); return; }
    load({...v, label: 'custom'});
  });

  load(PRESETS[0]);

  return {
    set(preset) {
      if (!preset || preset.a == null || preset.y == null || preset.n == null) return;
      load(preset);
    },
  };
}
