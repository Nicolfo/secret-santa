// Italian for Italian browsers, English for everybody else; the IT/EN switch in the header overrides it.
import { STRINGS } from './strings.js';

const STORAGE_KEY = 'secret-santa-lang';

function initialLang() {
  // /it/ and /en/ are the addresses search engines index for each language.
  const asked = location.pathname.split('/')[1];
  if (Object.hasOwn(STRINGS, asked)) return asked;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved in STRINGS) return saved;
  } catch {
    // Storage blocked (private window): fall back to the browser language.
  }
  const preferred = (navigator.languages?.[0] ?? navigator.language ?? '').toLowerCase();
  return preferred.startsWith('it') ? 'it' : 'en';
}

let lang = initialLang();
document.documentElement.lang = lang;

export const getLang = () => lang;

export function setLang(next) {
  if (!(next in STRINGS)) return;
  lang = next;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not saved: the choice lasts until the page is closed.
  }
  // On /it/ or /en/ the address would win over the choice at the next reload: move to the address of the
  // chosen language, keeping the invite link.
  if (Object.hasOwn(STRINGS, location.pathname.split('/')[1])) history.replaceState(null, '', `/${lang}/${location.hash}`);
}

export function t(key, params = {}) {
  const text = STRINGS[lang][key] ?? STRINGS.it[key] ?? key;
  return typeof text === 'function' ? text(params) : text;
}

// Fills the static markup of index.html: data-i18n sets the text, data-i18n-label the aria-label.
export function translate(root) {
  if (root === document) {
    document.title = t('meta.title');
    document.querySelector('meta[name=description]')?.setAttribute('content', t('meta.description'));
  }
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.dataset.i18nLabel));
}
