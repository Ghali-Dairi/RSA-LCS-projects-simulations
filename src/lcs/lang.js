// Interface language (English / French), decided once when the page loads:
// ?lang=en|fr in the URL first, then the last choice saved in this browser, then the browser language.
// Changing the language reloads the page, so every text only has to be picked with tr() when it is built.
const KEY = 'lcs-lab-lang';
const valid = (v) => (v === 'en' || v === 'fr' ? v : null);

function detect() {
  try {
    const q = valid(new URLSearchParams(location.search).get('lang'));
    if (q) return q;
  } catch {}
  try {
    const s = valid(localStorage.getItem(KEY));
    if (s) return s;
  } catch {}
  try {
    const nav = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    if (/^fr/i.test(nav)) return 'fr';
  } catch {}
  return 'en';
}

export const LANG = detect();

/** The English or the French version of a text, for the current language. */
export const tr = (en, fr) => (LANG === 'fr' ? fr : en);

/** Remember the language and reload the page with ?lang= set (the other URL parameters are kept). */
export function setLang(l) {
  const v = valid(l) || 'en';
  try {
    localStorage.setItem(KEY, v);
  } catch {}
  try {
    const u = new URL(location.href);
    u.searchParams.set('lang', v);
    location.href = u.href;
  } catch {
    location.reload();
  }
}

try {
  document.documentElement.lang = LANG;
} catch {}
