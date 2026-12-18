/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageTitleCtx } from '../layout/pageTitle';

const P = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', building: 'M4 21V6l8-3 8 3v15M9 21v-5h6v5M8 9h1M15 9h1M8 13h1M15 13h1',
  key: 'M14.5 4a5.5 5.5 0 1 1-4.9 8H3v4h3v3h3v-3h1.6', users: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  cart: 'M3 3h2l2.4 12h11l2-8H6M9 20h.01M18 20h.01', receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6M9 16h3',
  hand: 'M20 12V8a2 2 0 0 0-4 0M16 8V5a2 2 0 0 0-4 0v1M12 6a2 2 0 0 0-4 0v6M8 10a2 2 0 0 0-4 0v3a8 8 0 0 0 16 0v-1',
  down: 'M12 3v13M6 11l6 6 6-6M4 21h16', up: 'M12 21V8M6 13l6-6 6 6M4 3h16', inbox: 'M3 13h5l1 3h6l1-3h5M5 5h14l2 8v6H3v-6z',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', alert: 'M12 3l10 18H2zM12 10v4M12 17v.5', tag: 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6', flag: 'M5 21V4h11l-2 4 2 4H5', grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', book: 'M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7z',
  heart: 'M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z', file: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', gear: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  menu: 'M3 6h18M3 12h18M3 18h18', swap: 'M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7', x: 'M6 6l12 12M18 6L6 18', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12zM8 11h.01M12 11h.01M16 11h.01',
  send: 'M21.5 2.5L10.5 13.5M21.5 2.5l-7 19-4-8-8-4z', // a paper plane: messages (2026-12-18)
  plus: 'M12 5v14M5 12h14', check: 'M5 12l5 5L20 7', lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  eyeoff: 'M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 7.6C3.9 9.3 2 12 2 12s4 7 10 7c1.5 0 2.9-.4 4.1-1M9.9 10a3 3 0 0 0 4.1 4.1',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  logout: 'M9 21H5V3h4M16 17l5-5-5-5M21 12H9', user: 'M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  phone: 'M7 2h10v20H7zM11 18h2', monitor: 'M3 4h18v12H3zM8 20h8M12 16v4', mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z', auto: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18', text: 'M4 7V5h12v2M10 5v14M8 19h4M14 13v-1h7v1M17.5 12v7M16 19h3',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', chev: 'M9 6l6 6-6 6',
  excel: 'M4 3h11l5 5v13H4zM14 3v6h6M8 12l5 6M13 12l-5 6', upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  scan: 'M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M8 8v8M11 8v8M14 8v8M17 8v8', camera: 'M4 7h3l2-3h6l2 3h3v12H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0', volume: 'M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3', edit: 'M4 20h4L19 9l-4-4L4 16z',
};
export const Icon = ({ name, size }) => (
  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true" style={size ? { width: size, height: size } : undefined}><path d={P[name] || ''} /></svg>
);

// The language icon (owner's picture, 2026-12-18): a globe with two speech bubbles, "A" top left and the
// Chinese sign for writing bottom right. Used wherever the app shows a language choice. The mask cuts the globe
// away behind the bubbles; its id comes from useId so many copies on one page do not clash.
export function LanguageIcon({ size }) {
  const id = useId();
  const style = size ? { width: size, height: size } : undefined;
  return (
    <svg className="ic ic-lang" viewBox="-0.6 0.4 25.2 25.2" width={size || 24} height={size || 24} style={style} fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <defs>
        <mask id={id}>
          <rect x="-2" y="-1" width="28" height="28" fill="white" stroke="none" />
          <rect x="0.2" y="1.2" width="12.6" height="10.6" rx="2.5" fill="black" stroke="none" />
          <rect x="11.2" y="12.2" width="12.6" height="10.6" rx="2.5" fill="black" stroke="none" />
        </mask>
      </defs>
      <g mask={`url(#${id})`}>
        <circle cx="13" cy="12" r="9.2" />
        <path d="M13 2.8c-2.6 2.6-3.8 5.8-3.8 9.2s1.2 6.6 3.8 9.2c2.6-2.6 3.8-5.8 3.8-9.2S15.6 5.4 13 2.8ZM3.8 12h18.4" />
      </g>
      <path d="M3 2h7a2 2 0 0 1 2 2v4.8a2 2 0 0 1-2 2H6.6L3.5 13.2v-2.4H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" />
      <path strokeWidth="1.45" d="M4.7 8.7 6.5 4.3l1.8 4.4M5.3 7.3h2.4" />
      <path d="M14 13h7a2 2 0 0 1 2 2v4.8a2 2 0 0 1-2 2h-.5v2.4l-3.1-2.4H14a2 2 0 0 1-2-2V15a2 2 0 0 1 2-2Z" />
      <path strokeWidth="1.45" d="M17.5 14.1v.7M15.4 15.6h4.2M16.2 15.6c.5 1.8 1.6 3 3.4 3.6M18.8 15.6c-.5 1.8-1.6 3-3.4 3.6" />
    </svg>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function Modal({ title, onClose, children, footer, wide }) {
  const box = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const prev = document.activeElement;
    const el = box.current;
    // Move focus into the dialog (unless a field already grabbed it with autoFocus).
    if (el && !el.contains(document.activeElement)) (el.querySelector('input,select,textarea') || el.querySelector(FOCUSABLE) || el).focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const k = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !el) return;
      const f = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = overflow;
      if (prev && prev.focus && document.contains(prev)) prev.focus();
    };
  }, []);
  return (
    <div className="mwrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="mh"><h2>{title}</h2><button className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

// Button that shows a spinner and blocks double-clicks while `busy`.
export function Btn({ busy, children, className = '', disabled, ...rest }) {
  return <button {...rest} className={`btn ${className}${busy ? ' busy' : ''}`} disabled={disabled || busy} aria-busy={busy || undefined}>{busy && <span className="btn-spin" aria-hidden="true" />}{children}</button>;
}

// Replaces window.confirm: `const confirm = useConfirm(); if (await confirm({ title, body, danger })) ...`
const ConfirmCtx = createContext(() => Promise.resolve(true));
export function ConfirmProvider({ children }) {
  const [q, setQ] = useState(null);
  const ask = useCallback((o) => new Promise((resolve) => setQ({ ...(typeof o === 'string' ? { body: o } : o), resolve })), []);
  const done = (v) => { q.resolve(v); setQ(null); };
  return <ConfirmCtx.Provider value={ask}>{children}{q && createPortal(  // on <body>, so it is never hidden behind a dialog that asked for it
    <Modal title={q.title || 'Are you sure?'} onClose={() => done(false)} footer={<>
      <button className="btn" onClick={() => done(false)}>{q.cancel || 'Cancel'}</button>
      <button className={`btn ${q.danger ? 'danger-bg' : 'p'}`} autoFocus onClick={() => done(true)}>{q.ok || 'Confirm'}</button></>}>
      <p>{q.body}</p>
    </Modal>, document.body)}</ConfirmCtx.Provider>;
}
export const useConfirm = () => useContext(ConfirmCtx);

// toast('Saved') · toast.error('...') · toast.success('...') · toast('Removed', { action: { label: 'Undo', onClick } })
let toastId = 0;
const ToastCtx = createContext(Object.assign(() => {}, { error() {}, success() {} }));
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const dismiss = useCallback((i) => setList((l) => l.filter((x) => x.id !== i)), []);
  const show = useMemo(() => {
    const f = (message, o = {}) => {
      const n = ++toastId;
      const type = o.type || 'info';
      const ms = type === 'error' ? 10000 : o.action ? 7000 : 3200;
      setList((l) => [...l.slice(-3), { id: n, message, type, action: o.action }]);
      setTimeout(() => dismiss(n), ms);
    };
    return Object.assign(f, { error: (m, o) => f(m, { ...o, type: 'error' }), success: (m, o) => f(m, { ...o, type: 'success' }) });
  }, [dismiss]);
  return (
    <ToastCtx.Provider value={show}>{children}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {list.map((t) => (
          <div key={t.id} className={`toast t-${t.type}`} role={t.type === 'error' ? 'alert' : 'status'}>
            <span className="tmsg">{t.message}</span>
            {t.action && <button className="tact" onClick={() => { t.action.onClick(); dismiss(t.id); }}>{t.action.label}</button>}
            <button className="tx" onClick={() => dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// The page's title goes up to the top bar (layout/pageTitle.js); the heading here shows only on phones and on paper.
export function PageHead({ title, sub, children }) {
  const setTitle = useContext(PageTitleCtx);
  useEffect(() => {
    if (!setTitle) return undefined;
    const mine = { title };
    setTitle(mine);
    return () => setTitle((t) => (t === mine ? null : t));
  }, [setTitle, title]);
  return (
    <div className={`ph1${sub || children ? '' : ' bare'}`}><div className="t"><h1 className="pagetitle">{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="acts">{children}</div>}</div>
  );
}
export const Panel = ({ title, sub, right, flush, children }) => (
  <section className="panel">
    {title && <div className="hd"><h2>{title}</h2>{sub && <span className="sub">{sub}</span>}{right && <div className="r">{right}</div>}</div>}
    <div className={`bd${flush ? ' flush' : ''}`}>{children}</div>
  </section>
);
export const Kpi = ({ label, value, sub, tone }) => (
  <div className={`kpi ${tone || ''}`}><span className="l">{label}</span><span className="v">{value}</span>{sub && <span className="s">{sub}</span>}</div>
);
export const SchoolPill = ({ code, name }) =>
  code ? <span className={`sp sp-${['pre', 'boys', 'girls'].includes(code) ? code : 'other'}`}>{name}</span> : <span className="pill">Administration</span>;
// Round badge with the person's initials (titles like Mr./Dr. are skipped).
export function initials(name = '') {
  const w = name.replace(/^(mr|mrs|ms|miss|dr|prof|rev|sr|fr)\.?\s+/i, '').trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase() || '?';
}
export const Avatar = ({ name, size = 'md' }) => <span className={`avatar ${size}`} aria-hidden="true">{initials(name)}</span>;

// ---- Phone numbers: Tanzanian mobile, exactly 10 digits, starting with 06 or 07 ----
// Keeps only digits, turns +255 / 255 into 0, and stops at 10 digits.
export function cleanPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('255')) d = `0${d.slice(3)}`;
  return d.slice(0, 10);
}
// "0754123456" -> "0754 123 456" (also groups a number that is still being typed)
export const fmtPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7, 10)].filter(Boolean).join(' ');
};
// What is wrong with a number, in plain words ('' when it is fine or empty).
export function phoneProblem(d) {
  if (!d) return '';
  if (d[0] !== '0') return 'Start with 0, e.g. 0754 123 456.';
  if (d.length > 1 && d[1] !== '6' && d[1] !== '7') return 'Tanzanian mobile numbers start with 06 or 07.';
  if (d.length < 10) return `${10 - d.length} more digit${10 - d.length > 1 ? 's' : ''} needed (10 in total).`;
  return '';
}
// Phone box: type or paste any way; it keeps 10 digits and shows them as 0754 123 456.
export function PhoneInput({ id, value, onChange, autoFocus }) {
  const problem = phoneProblem(value);
  return (
    <>
      <input id={id} type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="0754 123 456"
        value={fmtPhone(value)} onChange={(e) => onChange(cleanPhone(e.target.value))} autoFocus={autoFocus}
        aria-invalid={!!problem} className={problem ? 'bad' : ''} />
      {problem && <span className="fieldhint">{problem}</span>}
    </>
  );
}

// "Download Excel" button. `href` is an /api/... .xlsx address; the browser downloads it with the sign-in cookie.
export const ExcelButton = ({ href, label = 'Excel' }) => (
  <a className="btn xl" href={href} download title="Download as Excel"><Icon name="excel" /> {label}</a>
);

// Money in Tanzanian shillings: 36000 -> "36,000"
export const tsh = (n) => Number(n).toLocaleString('en-GB');

// Friendly empty state that also teaches the screen.
//   <Empty icon="users" title="No suppliers yet" steps={['Press New supplier', 'Add price lists', 'Record what we owe']} action={<button className="btn p">New supplier</button>}>
//     Short sentence on what this list is for.</Empty>
// Plain text still works: a bare string gets an icon and a title made from its first sentence, and "no match" texts
// get a search icon. Very short texts (e.g. "None waiting.") stay small for tight panels.
// A bare "Loading…" renders a skeleton table instead of a word.
function autoEmpty(text) {
  const t = text.trim();
  if (/(match|found|no .* match)/i.test(t) || /^nothing found/i.test(t)) return { icon: 'search', title: t.replace(/\.$/, ''), body: 'Try a different word, or clear the search and filters.' };
  if (/^choose /i.test(t)) return { icon: 'list', title: t.split(/(?<=\.)\s/)[0].replace(/\.$/, ''), body: t.split(/(?<=\.)\s/).slice(1).join(' ') };
  const parts = t.split(/(?<=[.!?])\s+/);
  return { icon: 'inbox', title: parts[0].replace(/\.$/, ''), body: parts.slice(1).join(' ') };
}
export function Empty({ children, icon, title, steps, action }) {
  if (children === 'Loading…') return <SkeletonTable rows={5} columns={4} />;
  let ic = icon, ti = title, body = children;
  if (!icon && !title && !steps && !action) {
    if (typeof children !== 'string' || children.length < 30) return <div className="empty">{children}</div>;
    ({ icon: ic, title: ti, body } = autoEmpty(children));
  }
  return (
    <div className="empty rich">
      {ic && <span className="empty-ic" aria-hidden="true"><Icon name={ic} size={26} /></span>}
      {ti && <strong className="empty-t">{ti}</strong>}
      {body && <div className="empty-b">{body}</div>}
      {steps && <ol className="empty-steps">{steps.map((x, i) => <li key={i}><span>{i + 1}</span>{x}</li>)}</ol>}
      {action && <div className="empty-a">{action}</div>}
    </div>
  );
}

export function Spinner({ size = 'md', label = 'Loading' }) {
  return <span className={`spinner spinner-${size}`} role="status" aria-label={label}><span /></span>;
}

export function Skeleton({ width, height, circle, className = '', style }) {
  return <span aria-hidden="true" className={`skeleton${circle ? ' circle' : ''} ${className}`} style={{ width, height, ...style }} />;
}

export function SkeletonKpis({ count = 4 }) {
  return <div className="kpis skeleton-kpis" aria-label="Loading summary">{Array.from({ length: count }, (_, i) => (
    <div className="kpi" key={i}><Skeleton width="48%" height={10} /><Skeleton width="38%" height={28} /><Skeleton width="72%" height={10} /></div>
  ))}</div>;
}

export function SkeletonTable({ rows = 6, columns = 5 }) {
  return <div className="skeleton-table" style={{ '--skeleton-cols': columns }} role="status" aria-label="Loading data">
    <div className="skeleton-table-head">{Array.from({ length: columns }, (_, i) => <Skeleton key={i} width={`${58 + (i % 3) * 15}%`} height={10} />)}</div>
    {Array.from({ length: rows }, (_, r) => <div className="skeleton-table-row" key={r}>{Array.from({ length: columns }, (_, c) => <Skeleton key={c} width={`${52 + ((r + c) % 4) * 11}%`} height={12} />)}</div>)}
  </div>;
}

export function PageSkeleton({ table = true, kpis = false }) {
  return <div className="page-skeleton" role="status" aria-live="polite" aria-label="Loading page">
    <div className="ph1"><div className="t"><Skeleton width="220px" height={28} /><div className="skeleton-sub"><Skeleton width="min(520px, 78%)" height={12} /></div></div></div>
    {kpis && <SkeletonKpis />}
    <Panel title=""><SkeletonTable rows={table ? 7 : 4} /></Panel>
  </div>;
}

// Loading inside a panel or a list: grey shimmering rows in place of the data (no spinners, no "Loading…").
export function Loading({ rows = 5, columns = 4 }) {
  return <SkeletonTable rows={rows} columns={columns} />;
}

// Loading a whole detail page (one student, one requisition ...): a back link stays, the rest is skeleton.
export function DetailSkeleton() {
  return <div className="page-skeleton" role="status" aria-live="polite" aria-label="Loading">
    <div className="ph1"><div className="t"><Skeleton width="280px" height={28} /><div className="skeleton-sub row"><Skeleton width="90px" height={22} /><Skeleton width="70px" height={22} /><Skeleton width="110px" height={22} /></div></div></div>
    <div className="grid2">
      <Panel title=""><div className="stack">{Array.from({ length: 6 }, (_, i) => <div key={i} className="row" style={{ justifyContent: 'space-between' }}><Skeleton width="30%" height={12} /><Skeleton width={`${40 + (i % 3) * 12}%`} height={12} /></div>)}</div></Panel>
      <Panel title=""><SkeletonTable rows={5} columns={2} /></Panel>
    </div>
  </div>;
}

// The whole app while the session is checked (first load / reload): menu, top bar and a page, all in skeleton.
export function AppSkeleton() {
  return (
    <div className="app app-skeleton" role="status" aria-live="polite" aria-label="Loading Musabe Schools System">
      <aside className="side" aria-hidden="true">
        <div className="skel-brand"><img className="skel-logo" src="/musabe-logo.png" alt="" /><div className="stack" style={{ gap: 6, flex: 1 }}><Skeleton width="70%" height={13} className="on-side" /><Skeleton width="45%" height={10} className="on-side" /></div></div>
        <div className="skel-user"><Skeleton width={34} height={34} circle className="on-side" /><div className="stack" style={{ gap: 6, flex: 1 }}><Skeleton width="60%" height={12} className="on-side" /><Skeleton width="40%" height={10} className="on-side" /></div></div>
        <div className="sidenav">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
            <div key={i} className="skel-nav">{i === 2 || i === 6 ? <Skeleton width="34%" height={9} className="on-side" /> : <><Skeleton width={18} height={18} className="on-side" /><Skeleton width={`${45 + (i % 4) * 10}%`} height={12} className="on-side" /></>}</div>
          ))}
        </div>
      </aside>
      <div className="main">
        <header className="top" aria-hidden="true"><Skeleton width={36} height={36} /><Skeleton width={130} height={16} /><div className="right"><Skeleton width={110} height={24} /><Skeleton width={34} height={34} circle /><Skeleton width={34} height={34} circle /></div></header>
        <main className="content"><PageSkeleton kpis /></main>
      </div>
    </div>
  );
}

export const ErrorNote = ({ error }) => (error ? <p className="err" role="alert">{error}</p> : null);

export function CopyBox({ label, value }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast('Copied'); } catch { toast('Select the text and copy it'); }
  };
  return (
    <div className="copybox"><span className="l">{label}</span><div className="row"><code>{value}</code>
      <button className="btn sm" onClick={copy} type="button"><Icon name="copy" /> Copy</button></div></div>
  );
}

export function fmtWhen(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} ${time}`;
}

// Accessible tabs for record details: <Tabs tabs={[['info','Personal'],['fees','Fees']]} value={tab} onChange={setTab} />
// Arrow keys / Home / End move between tabs. Put the matching content in <div role="tabpanel">.
export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  const move = (e, i) => {
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    const k = tabs[(n + tabs.length) % tabs.length][0];
    onChange(k);
    e.currentTarget.parentElement.querySelector(`[data-tab="${k}"]`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([k, t, count], i) => (
        <button key={k} type="button" role="tab" data-tab={k} id={`tab-${k}`} aria-selected={value === k} tabIndex={value === k ? 0 : -1}
          className={value === k ? 'on' : ''} onClick={() => onChange(k)} onKeyDown={(e) => move(e, i)}>
          {t}{count != null && <em>{count}</em>}
        </button>
      ))}
    </div>
  );
}

// Progress header for multi-step forms: <Stepper steps={['Child','Guardians','Class','Review']} current={1} />
export function Stepper({ steps, current }) {
  return (
    <ol className="stepper" aria-label="Progress">
      {steps.map((t, i) => (
        <li key={t} className={i < current ? 'done' : i === current ? 'now' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="dot">{i < current ? <Icon name="check" size={13} /> : i + 1}</span><span className="lbl">{t}</span>
        </li>
      ))}
    </ol>
  );
}
