// Personal look of the app: Light / Dark / System, text size, motion and language.
// Saved on the server (follows the person to every device) and copied here so the
// sign-in page and the first paint already use it (see the small script in index.html).
import { setLang } from './i18n';
import './motion.css';

const KEY = 'musabe-prefs';
const dark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export function readPrefs() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

function paint({ theme = 'system', textSize = 'normal', motion = 'normal', lang = 'en' }) {
  const isDark = theme === 'dark' || (theme === 'system' && dark());
  const root = document.documentElement;
  root.dataset.theme = isDark ? 'dark' : 'light';
  root.dataset.text = textSize;
  root.dataset.motion = motion;
  setLang(lang);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#08120d' : '#0c3a29');
}

export function applyPrefs(p = {}) {
  const clean = { theme: p.theme || 'system', textSize: p.textSize || 'normal', motion: p.motion || 'normal', lang: (p.lang || readPrefs().lang) === 'sw' ? 'sw' : 'en' };
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* private mode */ }
  paint(clean);
}

// When "System" is chosen, follow the phone or computer when it switches between day and night.
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => paint(readPrefs()));

// Before sign-in (the sign-in page): the language picked on this device.
export function setLocalLang(lang) { applyPrefs({ ...readPrefs(), lang }); }

// Show the saved look on the first paint, before anyone signs in.
applyPrefs(readPrefs());
