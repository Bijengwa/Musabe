// English / Kiswahili for the whole staff website (2026-12-17).
//
// How it works: the pages are written in English. When a person picks Kiswahili (Settings > Language), the words on
// the screen are swapped for their Kiswahili from one word list (./sw.js) as soon as React draws them. Nothing on the
// pages has to change, so a new page is covered as soon as its words are added to the list.
// Only whole phrases are swapped, so names, numbers and what people typed are never touched.
// Paper documents (receipts, requisitions, vouchers, LPOs...) keep the words of the school's paper forms.
//
// In code that builds text (a toast, a confirm box, a document title), t('Saved') gives the word in the chosen language.
// The Kiswahili list is loaded only when someone picks Kiswahili, so English users download nothing extra.
let SW = {};
let PATTERNS = [];
const lower = new Map();
let loading = null;
const loadSw = () => (loading ||= import('./sw').then((m) => {
  SW = m.default;
  PATTERNS = m.PATTERNS;
  for (const k of Object.keys(SW)) lower.set(k.toLowerCase(), SW[k]);
}));

export const LANGS = [
  { key: 'en', label: 'English' },
  { key: 'sw', label: 'Kiswahili' },
];

let lang = 'en';
let observer = null;

// Never touch these: what people type, code, and the school's paper forms.
const SKIP = 'script,style,textarea,code,pre,[contenteditable="true"],[translate="no"],[data-no-t],.print-root,.paper,.rq-sheet,.bk,.guide-book';
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'data-tip'];

const fit = (from, to) => (from[0] && from[0] === from[0].toUpperCase() && to[0] ? to[0].toUpperCase() + to.slice(1) : to);

// One phrase: exact, then without the end mark (":" "." "…" "?"), then any case, then the number patterns.
function lookup(core) {
  if (SW[core] !== undefined) return SW[core];
  const m = core.match(/^(.*?)(\s*[:.…?!*]+)$/);
  if (m && m[1]) { const r = lookup(m[1]); if (r !== undefined) return r + m[2]; }
  const l = lower.get(core.toLowerCase());
  if (l !== undefined) return fit(core, l);
  for (const [re, fn] of PATTERNS) {
    const x = core.match(re);
    const r = x && (typeof fn === 'function' ? fn(...x.slice(1)) : fn);
    if (r) return r;
  }
  return undefined;
}

// Keep the spaces around the words as they were ("Save " stays "Hifadhi ").
function swap(text) {
  if (!text || !/[A-Za-z]/.test(text)) return undefined;
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const core = m[2].replace(/\s+/g, ' ');
  if (!core) return undefined;
  const r = lookup(core);
  return r === undefined ? undefined : m[1] + r + m[3];
}

export function t(en) {
  if (lang !== 'sw' || typeof en !== 'string') return en;
  const r = swap(en);
  return r === undefined ? en : r;
}

export const getLang = () => lang;

// ---- Swapping what is on the screen ----
const shown = new WeakMap();   // text node -> { en, sw } we last wrote
const attrsShown = new WeakMap(); // element -> { attr: { en, sw } }

const skipped = (el) => !el || !!el.closest?.(SKIP);

function doText(node) {
  const now = node.nodeValue;
  const seen = shown.get(node);
  if (seen && now === seen.sw) return; // our own change
  const en = now;
  const sw = swap(en);
  if (sw === undefined || sw === en) { shown.delete(node); return; }
  if (skipped(node.parentElement)) return;
  shown.set(node, { en, sw });
  node.nodeValue = sw;
}

function doAttrs(el) {
  if (skipped(el)) return;
  let rec = attrsShown.get(el);
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v == null) continue;
    if (rec?.[a] && rec[a].sw === v) continue;
    const sw = swap(v);
    if (sw === undefined || sw === v) continue;
    rec = rec || {};
    rec[a] = { en: v, sw };
    attrsShown.set(el, rec);
    el.setAttribute(a, sw);
  }
}

function walk(root) {
  if (root.nodeType === 3) { doText(root); return; }
  if (root.nodeType !== 1) return;
  if (skipped(root)) return;
  doAttrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n = w.nextNode();
  while (n) {
    if (n.nodeType === 3) doText(n); else doAttrs(n);
    n = w.nextNode();
  }
}

// Put the English back (switching to English without reloading).
function restore(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = w.currentNode;
  while (n) {
    if (n.nodeType === 3) {
      const s = shown.get(n);
      if (s && n.nodeValue === s.sw) n.nodeValue = s.en;
      shown.delete(n);
    } else {
      const rec = attrsShown.get(n);
      if (rec) for (const a of Object.keys(rec)) if (n.getAttribute(a) === rec[a].sw) n.setAttribute(a, rec[a].en);
      attrsShown.delete(n);
    }
    n = w.nextNode();
  }
}

function start() {
  if (observer || typeof MutationObserver === 'undefined') return;
  // Runs before the browser paints, so English never flashes.
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else for (const n of m.addedNodes) walk(n);
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  walk(document.body);
  const ti = document.querySelector('title');
  if (ti) walk(ti);
}

function stop() {
  observer?.disconnect();
  observer = null;
  restore(document.documentElement);
}

// The browser's own boxes (window.confirm / alert) get the same words.
const nativeConfirm = window.confirm.bind(window);
const nativeAlert = window.alert.bind(window);
window.confirm = (msg) => nativeConfirm(t(msg));
window.alert = (msg) => nativeAlert(t(msg));

export function setLang(next) {
  const l = next === 'sw' ? 'sw' : 'en';
  if (l === lang && (l === 'en' || loading)) return;
  lang = l;
  document.documentElement.lang = l;
  if (l === 'sw') loadSw().then(() => { if (lang === 'sw') start(); });
  else stop();
  window.dispatchEvent(new CustomEvent('musabe:lang', { detail: l }));
}

// Dates and numbers in the person's language (e.g. "17 Des 2026").
export const locale = () => (lang === 'sw' ? 'sw-TZ' : 'en-GB');
