// My guide book (2026-12-08; personal, searchable, with comments 2026-12-17): how to do the work of a role, step by step.
// Words: backend/src/help/guide.js, written to the reader by backend/src/help/book.js (their name, the badge at the top
// right, the real menu path of every page). The help chat uses the same words.
// - Search: the box at the top (press / to jump to it) keeps only the parts and steps with the words, and marks them.
// - Comment: under every part, the reader tells the Super Admin what is wrong or not clear. The Super Admin is told in
//   Notifications and sees every comment in the Comments tab here (mark seen / resolved).
// - Download: an A4 PDF of the book of this role, with the reader's name and role on the cover.
// The Head Master, the School Admin and the head office can open the book of another role, to print it for their staff.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { Icon, PageHead, Skeleton, Tabs, fmtWhen, useToast } from '../components/ui';
import './guide.css';

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const fold = (s) => String(s || '').replace(/\*\*/g, '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MAX = 1000;

// Text with **button names** in bold and the searched words marked.
function Rich({ text, re }) {
  return String(text).split('**').map((part, i) => {
    const bits = re ? part.split(re) : [part];
    const inner = bits.map((b, j) => (j % 2 ? <mark key={j}>{b}</mark> : <Fragment key={j}>{b}</Fragment>));
    return i % 2 ? <b key={i}>{inner}</b> : <Fragment key={i}>{inner}</Fragment>;
  });
}

// An error that stays until it is closed.
function ErrorBar({ error, onClose }) {
  if (!error) return null;
  return (
    <div className="err gd-err" role="alert">
      <span>{error}</span>
      <button type="button" className="gd-x" onClick={onClose} aria-label="Close"><Icon name="x" size={14} /></button>
    </div>
  );
}

export default function Guide() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const role = params.get('role') || '';
  const view = params.get('view') === 'comments' && user.role === 'super' ? 'comments' : 'book';
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState(null);

  const load = useCallback(() => api.get(`/help/guide${role ? `?role=${encodeURIComponent(role)}` : ''}`)
    .then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [role]);
  useEffect(() => { load(); }, [load]);
  useLive(['guide'], load);
  const loadCounts = useCallback(() => { if (user.role === 'super') api.get('/help/guide/comments?status=open').then((x) => setCounts(x.counts)).catch(() => {}); }, [user.role]);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  useLive(['guide'], loadCounts);

  const setView = (v) => setParams(v === 'comments' ? { view: 'comments' } : (role ? { role } : {}));

  return (
    <div className="guide">
      <div className="no-print">
        <PageHead title={d && !d.mine ? `Guide book: ${d.roleLabel}` : 'My guide book'}>
          {view === 'book' && d && <Actions d={d} role={role} user={user} setParams={setParams} />}
        </PageHead>
        {user.role === 'super' && (
          <Tabs label="Guide book" value={view} onChange={setView}
            tabs={[['book', 'Guide book'], ['comments', 'Comments', counts ? counts.open || null : null]]} />
        )}
      </div>
      <ErrorBar error={error} onClose={() => setError('')} />
      {view === 'comments' ? <AllComments onChanged={loadCounts} />
        : !d || (role && d.role !== role) ? (!error && <BookSkeleton />)
          : <Book d={d} onSent={load} />}
    </div>
  );
}

function Actions({ d, role, user, setParams }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/help/guide.pdf${role ? `?role=${encodeURIComponent(role)}` : ''}`, { credentials: 'include' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The download did not work. Try again.');
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'Musabe guide book.pdf';
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast.success('Guide book downloaded');
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="gd-actions">
      {d.roles.length > 0 && (
        <label className="guide-pick">Role
          <select value={d.role} onChange={(e) => setParams(e.target.value === user.role ? {} : { role: e.target.value })}>
            {d.roles.map((r) => <option key={r.key} value={r.key}>{r.label}{r.key === user.role ? ' (mine)' : ''}</option>)}
          </select>
        </label>)}
      <button className="btn" onClick={() => window.print()} title="Print this book"><Icon name="file" /> Print</button>
      <button className="btn p" onClick={download} disabled={busy} aria-busy={busy}>
        <Icon name="down" /> {busy ? 'Preparing the PDF…' : 'Download PDF'}
      </button>
    </div>
  );
}

function BookSkeleton() {
  return (
    <div className="gd-layout" aria-busy="true" aria-label="Loading the guide book">
      <div className="guide-book">
        <Skeleton width="30%" height={12} /><Skeleton width="45%" height={30} style={{ marginTop: 10 }} /><Skeleton width="80%" height={16} style={{ marginTop: 12 }} />
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ marginTop: 28 }}>
            <Skeleton width="35%" height={18} />
            {[0, 1, 2].map((j) => <Skeleton key={j} width={`${90 - j * 12}%`} height={13} style={{ marginTop: 10 }} />)}
          </div>))}
      </div>
    </div>
  );
}

// ---------- The book ----------
function Book({ d, onSent }) {
  const { hash } = useLocation();
  const [q, setQ] = useState('');
  const [drawer, setDrawer] = useState(false);
  const input = useRef(null);
  const words = useMemo(() => fold(q).split(/\s+/).filter(Boolean), [q]);
  const re = useMemo(() => (words.length ? new RegExp(`(${words.map(esc).join('|')})`, 'gi') : null), [words]);
  const has = (s) => { const f = fold(s); return words.some((w) => f.includes(w)); };
  const all = (list) => { const f = fold(list.join(' ')); return words.every((w) => f.includes(w)); };

  // "/" jumps to the search box; Esc in it clears it.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault(); input.current?.focus(); input.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Open at a part (#guide-p-fees), e.g. from a notification.
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (el) { el.scrollIntoView({ block: 'start' }); el.classList.add('gd-flash'); setTimeout(() => el.classList.remove('gd-flash'), 1600); }
  }, [hash, d.role]);

  // What is shown: every part, or the parts with all the words (and in them, the steps with the words).
  const pick = (p) => {
    if (!words.length) return { ...p, hidden: 0 };
    if (!all([p.title, p.what, p.where, ...p.steps, ...p.tips])) return null;
    if (all([p.title, p.what, p.where])) return { ...p, hidden: 0 };
    const steps = p.steps.filter(has); const tips = p.tips.filter(has);
    return { ...p, steps: steps.length || tips.length ? steps : p.steps, tips, hidden: p.steps.length - (steps.length || tips.length ? steps.length : p.steps.length) };
  };
  const work = words.length ? { daily: d.daily.filter(has), weekly: d.weekly.filter(has) } : d;
  const showWork = !words.length || work.daily.length + work.weekly.length > 0;
  const starts = d.groups.reduce((acc, g, i) => [...acc, i ? acc[i - 1] + d.groups[i - 1].pages.length : 1], []);
  const total = d.groups.reduce((t, g) => t + g.pages.length, 0);
  const groups = d.groups.map((g, gi) => ({ ...g, pages: g.pages.map((p, i) => ({ ...p, n: starts[gi] + i })).map(pick).filter(Boolean) })).filter((g) => g.pages.length);
  const always = pick({ ...d.always, n: total + 1 });
  const found = groups.reduce((t, g) => t + g.pages.length, 0) + (always ? 1 : 0) + (showWork && words.length ? 1 : 0);
  const mine = (key) => d.comments.filter((c) => c.section === key);

  // The parts, for the Contents beside the book (and the drawer on a phone): only what the search left.
  const parts = [
    ...(showWork ? [{ id: 'guide-work', label: 'Your work' }] : []),
    ...groups.map((g) => ({ id: `guide-${slug(g.group)}`, label: g.group, pages: g.pages.map((p) => ({ id: `guide-p-${p.key}`, label: p.title, n: p.n })) })),
    ...(always ? [{ id: 'guide-account', label: 'My account', pages: [{ id: 'guide-p-always', label: always.title, n: always.n }] }] : []),
  ];
  const toc = (
    <nav className="guide-toc" aria-label="Contents (printed)">
      <h2>Contents{words.length > 0 && <span className="gd-count"> · {found} found</span>}</h2>
      <ol>
        {showWork && <li><a href="#guide-work">Your work</a></li>}
        {groups.map((g) => <li key={g.group}><a href={`#guide-${slug(g.group)}`}>{g.group}</a>: {g.pages.map((p, i) => <Fragment key={p.key}>{i > 0 && ', '}<a className="gd-sub" href={`#guide-p-${p.key}`}>{p.title}</a></Fragment>)}</li>)}
        {always && <li><a href="#guide-account">My account</a></li>}
      </ol>
    </nav>
  );

  return (
    <>
      <div className="gd-bar no-print" role="search">
        <button type="button" className="btn gd-tocbtn" onClick={() => setDrawer(true)} aria-expanded={drawer}><Icon name="list" /> Contents</button>
        <label className="gd-search">
          <Icon name="search" />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your guide book, e.g. receipt, password, approve"
            onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } }} aria-label="Search the guide book" />
          {q ? <button type="button" className="gd-x" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="Clear the search"><Icon name="x" size={14} /></button>
            : <kbd title="Press / to search">/</kbd>}
        </label>
        <span className="gd-found" aria-live="polite">{words.length ? (found ? `${found} ${found === 1 ? 'part' : 'parts'} found` : 'Nothing found') : ''}</span>
      </div>

      <div className="gd-layout">
        <aside className="gd-side no-print" aria-label="Contents"><Contents parts={parts} found={words.length ? found : null} /></aside>
        <article className="guide-book">
          {!words.length && (
            <header className="guide-cover">
              <div className="guide-kicker">Musabe Schools · Guide book</div>
              <h1>{d.roleLabel}</h1>
              {d.reader && <p className="gd-owner">For <b>{d.reader.name}</b> · {d.reader.school}</p>}
              <p className="guide-intro">{d.hello} {d.intro}</p>
              <p className="gd-howto"><Rich text={d.howTo} /></p>
              <p className="guide-date">{d.scope === 'all' ? 'Head office' : 'In one school'} · {today()}</p>
            </header>)}

          <div className="gd-toc-in">{toc}</div>

          {found === 0 && (
            <div className="gd-none">
              <Icon name="search" />
              <h2>Nothing found for “{q.trim()}”</h2>
              <p>Try fewer words, or another word: for example <button type="button" className="linkish" onClick={() => setQ('password')}>password</button>, <button type="button" className="linkish" onClick={() => setQ('approve')}>approve</button> or <button type="button" className="linkish" onClick={() => setQ('Excel')}>Excel</button>.</p>
              <p className="muted">Still not there? Clear the search, press <b>Comment</b> under the part closest to it and tell the Super Admin what is missing.</p>
              <button type="button" className="btn" onClick={() => setQ('')}>Clear the search</button>
            </div>)}

          {showWork && (
            <section id="guide-work" className="guide-section">
              <h2>Your work</h2>
              <div className="guide-cols">
                {work.daily.length > 0 && (
                  <div>
                    <h3>Every day</h3>
                    <ul className="guide-ticks">{work.daily.map((x) => <li key={x}><Rich text={x} re={re} /></li>)}</ul>
                  </div>)}
                {work.weekly.length > 0 && (
                  <div>
                    <h3>Every week, month or term</h3>
                    <ul className="guide-ticks">{work.weekly.map((x) => <li key={x}><Rich text={x} re={re} /></li>)}</ul>
                  </div>)}
              </div>
              {d.mine && <CommentArea section="work" title="Your work" list={mine('work')} onSent={onSent} />}
            </section>)}

          {groups.map((g) => (
            <section key={g.group} id={`guide-${slug(g.group)}`} className="guide-section">
              <h2>{g.group}</h2>
              {g.pages.map((p) => <PageEntry key={p.key} p={p} re={re} canComment={d.mine} list={mine(p.key)} onSent={onSent} />)}
            </section>))}

          {always && (
            <section id="guide-account" className="guide-section">
              <h2>My account</h2>
              <PageEntry p={always} re={re} canComment={d.mine} list={mine('always')} onSent={onSent} />
            </section>)}

          <footer className="guide-foot">Stuck? Ask the School Admin, or the office that does that work. Never share your password or PIN.</footer>
        </article>
      </div>
      {drawer && (
        <div className="gd-drawer no-print" role="dialog" aria-modal="true" aria-label="Contents" onKeyDown={(e) => { if (e.key === 'Escape') setDrawer(false); }}>
          <button type="button" className="gd-scrim" aria-label="Close the contents" onClick={() => setDrawer(false)} />
          <div className="gd-sheet">
            <div className="gd-sheet-h"><b>Contents</b><button type="button" className="gd-x" onClick={() => setDrawer(false)} aria-label="Close"><Icon name="x" size={16} /></button></div>
            <Contents parts={parts} found={words.length ? found : null} onPick={() => setDrawer(false)} autoFocus />
          </div>
        </div>)}
    </>
  );
}

// The Contents beside the book: every part, the one being read is marked (it follows the scrolling). A click scrolls to it.
function Contents({ parts, found, onPick, autoFocus }) {
  const [active, setActive] = useState('');
  const first = useRef(null);
  const ids = useMemo(() => parts.flatMap((p) => [p.id, ...(p.pages || []).map((x) => x.id)]), [parts]);
  useEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);
  useEffect(() => {
    const box = document.querySelector('.content') || window;
    let raf = 0;
    const run = () => {
      raf = 0;
      const top = (box === window ? 0 : box.getBoundingClientRect().top) + 120;
      let cur = ids[0] || '';
      for (const id of ids) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= top) cur = id; }
      const end = box === window ? false : box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
      setActive(end && ids.length ? ids[ids.length - 1] : cur);
    };
    const soon = () => { if (!raf) raf = requestAnimationFrame(run); };
    run();
    box.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    return () => { box.removeEventListener('scroll', soon); window.removeEventListener('resize', soon); if (raf) cancelAnimationFrame(raf); };
  }, [ids]);
  // Keep the marked line in view inside a long Contents list.
  useEffect(() => { document.querySelector(`.gd-nav a[data-id="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const go = (e, id) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    onPick?.();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    window.history.replaceState(null, '', `#${id}`);
  };
  const inPart = (p) => p.id === active || (p.pages || []).some((x) => x.id === active);
  return (
    <nav className="gd-nav" aria-label="Contents">
      {found != null && <p className="gd-nav-found">{found ? `${found} found` : 'Nothing found'}</p>}
      <ol>
        {parts.map((p, i) => (
          <li key={p.id} className={inPart(p) ? 'in' : ''}>
            <a ref={i === 0 ? first : undefined} href={`#${p.id}`} data-id={p.id} className={`gd-nav-g${p.id === active ? ' on' : ''}`} aria-current={p.id === active ? 'location' : undefined} onClick={(e) => go(e, p.id)}>{p.label}</a>
            {p.pages?.length > 0 && p.id !== 'guide-account' && (
              <ol>
                {p.pages.map((x) => (
                  <li key={x.id}><a href={`#${x.id}`} data-id={x.id} className={x.id === active ? 'on' : ''} aria-current={x.id === active ? 'location' : undefined} onClick={(e) => go(e, x.id)}>
                    <span className="gd-nav-n">{x.n}</span>{x.label}</a></li>))}
              </ol>)}
          </li>))}
      </ol>
    </nav>
  );
}

function PageEntry({ p, re, canComment, list, onSent }) {
  return (
    <div className="guide-page" id={`guide-p-${p.key}`}>
      <h3><span className="guide-n">{p.n}</span> <span><Rich text={p.title} re={re} /></span>{p.viewOnly && <span className="pill sm info">You can only look</span>}</h3>
      <p className="guide-what"><Rich text={p.what} re={re} /></p>
      {p.where && <p className="gd-where"><Icon name="menu" size={14} /> <span><Rich text={p.where} re={re} /></span></p>}
      <ol className="guide-steps">{p.steps.map((s) => <li key={s}><Rich text={s} re={re} /></li>)}</ol>
      {p.hidden > 0 && <p className="gd-more">{p.hidden} more {p.hidden === 1 ? 'step' : 'steps'} in this part. Clear the search to see them.</p>}
      {p.tips?.length > 0 && <ul className="guide-tips">{p.tips.map((t) => <li key={t}><Rich text={t} re={re} /></li>)}</ul>}
      {canComment && <CommentArea section={p.key} title={p.title} list={list} onSent={onSent} />}
    </div>
  );
}

const MY_STATUS = { open: ['Sent', ''], seen: ['Seen by the Super Admin', 'info'], resolved: ['Resolved', 'ok'] };

// The Comment button, the box to write in (in place, under the part) and the reader's own comments on this part.
function CommentArea({ section, title, list, onSent }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef(null);
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  const send = async (e) => {
    e.preventDefault();
    if (text.trim().length < 3) { setError('Write what is wrong or not clear (at least 3 letters).'); return; }
    setBusy(true); setError('');
    try {
      await api.post('/help/guide/comments', { section, text: text.trim() });
      setText(''); setOpen(false);
      toast.success('Sent to the Super Admin. Thank you.');
      onSent?.();
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="gd-comments no-print">
      {list.length > 0 && (
        <ul className="gd-mine" aria-label={`Your comments on ${title}`}>
          {list.map((c) => (
            <li key={c.id}>
              <span className="gd-mine-t">{c.body}</span>
              <span className="gd-mine-m">{fmtWhen(c.at)} · <span className={`pill sm ${MY_STATUS[c.status][1]}`}>{MY_STATUS[c.status][0]}</span></span>
            </li>))}
        </ul>)}
      {!open ? (
        <button type="button" className="gd-cbtn" onClick={() => setOpen(true)} aria-expanded="false">
          <Icon name="chat" size={14} /> Comment{list.length > 0 ? ' again' : ''}
        </button>
      ) : (
        <form className="gd-cform" onSubmit={send}>
          <label htmlFor={`gc-${section}`} className="gd-clabel">What is wrong or not clear in “{title}”? The Super Admin will read it.</label>
          <textarea id={`gc-${section}`} ref={box} rows={3} maxLength={MAX} value={text} onChange={(e) => setText(e.target.value)}
            placeholder="For example: step 2 says “Save”, but the button is called “Sign and send”."
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); }} />
          <ErrorBar error={error} onClose={() => setError('')} />
          <div className="gd-crow">
            <span className="muted small">{text.length}/{MAX}</span>
            <button type="button" className="btn" onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
            <button type="submit" className="btn p" disabled={busy || text.trim().length < 3}>{busy ? 'Sending…' : 'Send comment'}</button>
          </div>
        </form>
      )}
    </div>
  );
}

// ---------- Every comment (Super Admin) ----------
const FILTERS = [['open', 'Open'], ['seen', 'Seen'], ['resolved', 'Resolved'], ['', 'All']];
function AllComments({ onChanged }) {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const toast = useToast();
  const [status, setStatus] = useState(() => (hash.startsWith('#gc-') ? '' : 'open'));
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/help/guide/comments${status ? `?status=${status}` : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [status]);
  useEffect(() => { load(); }, [load]);
  useLive(['guide'], load);
  useEffect(() => {
    if (!d || !hash.startsWith('#gc-')) return;
    const el = document.getElementById(hash.slice(1));
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('gd-flash'); setTimeout(() => el.classList.remove('gd-flash'), 1600); }
  }, [d, hash]);

  const mark = async (c, next) => {
    try {
      await api.post(`/help/guide/comments/${c.id}/status`, { status: next });
      toast.success(next === 'open' ? 'Opened again' : next === 'seen' ? 'Marked as seen' : 'Marked as resolved');
      load(); onChanged?.();
    } catch (e) { setError(e.message); }
  };
  const total = d ? Object.values(d.counts).reduce((a, b) => a + b, 0) : 0;
  const countOf = (k) => (d ? (k ? d.counts[k] : total) : null);

  return (
    <section className="gd-all" aria-label="Guide book comments">
      <div className="filters">
        <div className="seg" role="group" aria-label="Comments to show">
          {FILTERS.map(([k, t]) => (
            <button key={k || 'all'} type="button" className={status === k ? 'on' : ''} aria-pressed={status === k} onClick={() => setStatus(k)}>
              {t}{countOf(k) != null && <em className="gd-segn">{countOf(k)}</em>}
            </button>))}
        </div>
        <span className="muted small">Click a comment to open that part of the guide book.</span>
      </div>
      <ErrorBar error={error} onClose={() => setError('')} />
      {!d ? (
        <ul className="gd-list" aria-busy="true">{[0, 1, 2, 3].map((i) => <li key={i} className="gd-item"><Skeleton width="40%" height={14} /><Skeleton width="85%" height={13} style={{ marginTop: 10 }} /><Skeleton width="25%" height={12} style={{ marginTop: 8 }} /></li>)}</ul>
      ) : d.items.length === 0 ? (
        <div className="gd-none"><Icon name="chat" /><h2>{status === 'open' ? 'No open comments' : 'No comments here'}</h2><p className="muted">When someone comments on their guide book, it shows here and in your Notifications.</p></div>
      ) : (
        <ul className="gd-list">
          {d.items.map((c) => {
            const go = () => navigate(`/guide?role=${encodeURIComponent(c.role)}#guide-p-${c.section}`);
            return (
              <li key={c.id} id={`gc-${c.id}`} className={`gd-item s-${c.status}`} role="link" tabIndex={0} onClick={go}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) go(); }} aria-label={`${c.by}, ${c.roleLabel}, on ${c.sectionTitle}`}>
                <div className="gd-item-h">
                  <b>{c.by}</b><span className="muted">{c.roleLabel}{c.school ? ` · ${c.school}` : ''}</span>
                  <span className={`pill sm ${c.status === 'resolved' ? 'ok' : c.status === 'seen' ? 'info' : 'warn'}`}>{c.statusLabel}</span>
                </div>
                <div className="gd-item-part">On <b>{c.sectionTitle}</b></div>
                <p className="gd-item-t">{c.body}</p>
                <div className="gd-item-f">
                  <span className="muted small">{fmtWhen(c.at)}{c.statusBy && c.status !== 'open' ? ` · ${c.statusLabel.toLowerCase()} by ${c.statusBy}` : ''}</span>
                  <span className="gd-item-b" onClick={(e) => e.stopPropagation()} role="presentation">
                    {c.status === 'open' && <button type="button" className="btn sm" onClick={() => mark(c, 'seen')}>Mark as seen</button>}
                    {c.status !== 'resolved' && <button type="button" className="btn sm p" onClick={() => mark(c, 'resolved')}><Icon name="check" size={14} /> Resolved</button>}
                    {c.status !== 'open' && <button type="button" className="btn sm" onClick={() => mark(c, 'open')}>Open again</button>}
                  </span>
                </div>
              </li>);
          })}
        </ul>
      )}
    </section>
  );
}
