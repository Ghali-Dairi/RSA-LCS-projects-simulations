// lang.js -- interface language (English / French). Decided once at load: ?lang=en|fr, then the saved choice,
// then the browser language. Changing it reloads the page, so every string is simply built with tr(en, fr).
const KEY = 'rsa-lab-lang';
const norm = (v) => (v === 'fr' || v === 'en' ? v : null);

function pickLang() {
  let v = null;
  try { v = norm(new URLSearchParams(location.search).get('lang')); } catch (e) { /* no URL */ }
  if (!v) { try { v = norm(localStorage.getItem(KEY)); } catch (e) { /* storage blocked */ } }
  if (!v) {
    const nav = typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages[0]) || navigator.language || '' : '';
    v = /^fr/i.test(nav) ? 'fr' : 'en';
  }
  return v;
}

export const LANG = pickLang();
export const tr = (en, fr) => (LANG === 'fr' ? fr : en);

export function setLang(l) {
  const v = norm(l);
  if (!v) return;
  try { localStorage.setItem(KEY, v); } catch (e) { /* storage blocked */ }
  const u = new URL(location.href);
  u.searchParams.set('lang', v);
  location.href = u.toString();
}

try { document.documentElement.lang = LANG; } catch (e) { /* no document */ }
