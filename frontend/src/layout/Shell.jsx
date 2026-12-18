import HelpChat from '../components/HelpChat';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import QuietLink from '../components/quietLink';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ALL_PAGES, MY_PAGES, navAccess, navFor } from '../nav';
import { Avatar, Icon, LanguageIcon, PageSkeleton, SchoolPill } from '../components/ui';
import { useSchools, useScope } from './scope';
import { useLiveStatus } from '../live';
import Bell from './Bell';
import Shortcuts from '../components/shortcuts';
import Suggest from '../components/Suggest';
import MessageIcon from '../components/MessageIcon';
import { useParentSending } from '../parentSend';
import { PageTitleCtx } from './pageTitle';

const PHONE = 900;
const isPhone = () => window.innerWidth <= PHONE;
const readMini = () => { try { return localStorage.getItem('musabe-side-mini') === '1'; } catch { return false; } };

export default function Shell() {
  const { me, user } = useAuth();
  const { pathname } = useLocation();
  const contentRef = useRef(null);
  usePinnedLayout(contentRef, pathname);
  const [open, setOpen] = useState(false);     // phone drawer
  const [mini, setMini] = useState(readMini);  // desktop icon rail
  const [suggest, setSuggest] = useState(false);
  const [pageTitle, setPageTitle] = useState(null); // { title } from the page's PageHead
  // Pointer over the menu or its round button: the button opens up and says what it will do.
  const [sideHover, setSideHover] = useState(false);
  const sw = user.preferences?.lang === 'sw'; // Settings > Language
  const toggleLabel = mini ? (sw ? 'Fungua menyu' : 'Open menu') : (sw ? 'Funga menyu' : 'Close menu');
  const schools = useSchools();
  const [scope, setScope] = useScope();
  const oneSchool = pathname.startsWith('/school-year');   // a calendar belongs to one school, so "All schools" is not offered there

  // Close the drawer when a page is picked (see the menu links' onClick), the screen grows, or Esc is pressed.
  useEffect(() => {
    const onResize = () => { if (!isPhone()) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey); };
  }, []);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; }, [open]);

  const mainRef = useRef(null);
  const slide = useSlidePage(mainRef, mini);
  // Closed panel: the page name shows in a bubble next to the icon under the pointer.
  const [tip, setTip] = useState(null);
  const tipAt = (el) => {
    const t = mini && !isPhone() && el.closest?.('[data-tip]');
    if (!t) { setTip(null); return; }
    const r = t.getBoundingClientRect();
    setTip((o) => (o && o.text === t.dataset.tip && o.y === r.top + r.height / 2 ? o : { text: t.dataset.tip, y: r.top + r.height / 2 }));
  };
  const toggle = () => {
    setTip(null);
    if (isPhone()) { setOpen((o) => !o); return; }
    slide.start(mini ? 'opening' : 'closing');
    setMini((m) => { try { localStorage.setItem('musabe-side-mini', m ? '' : '1'); } catch { /* ignore */ } return !m; });
  };

  // The page we are on: the longest sidebar path that matches (e.g. /students/new is "Add student", /students/12 is "Students").
  const matches = (p) => (p.path === '/' ? pathname === '/' : pathname === p.path || pathname.startsWith(`${p.path}/`));
  const current = [...MY_PAGES, ...ALL_PAGES.filter((p) => navAccess(me.pages, p, me.role))].filter(matches).sort((a, b) => b.path.length - a.path.length)[0];
  const activeKey = current?.key;
  const allScope = user.scope === 'all';

  return (
    <PageTitleCtx.Provider value={setPageTitle}>
    <div className={`app${open ? ' open' : ''}${mini ? ' mini' : ''}${slide.phase ? ` side-${slide.phase}` : ''}${sideHover ? ' side-hover' : ''}`}>
      <div className="scrim" onClick={() => setOpen(false)} />
      <button type="button" className="sidetoggle" onClick={toggle} aria-label={toggleLabel} aria-expanded={!mini}
        onPointerEnter={() => setSideHover(true)} onPointerLeave={() => setSideHover(false)}><Icon name="chev" /><span>{toggleLabel}</span></button>
      <aside className="side" aria-label="Main menu" onPointerOver={(e) => tipAt(e.target)} onPointerEnter={() => setSideHover(true)} onPointerLeave={() => { setTip(null); setSideHover(false); }}>
        <div className="brand">
          <img className="logo" src="/musabe-logo.png" alt="Musabe Schools" />
          <div><b>Musabe Schools</b><span>{user.school ? user.school.shortName : 'Administration'}</span></div>
          <button className="close" onClick={() => setOpen(false)} aria-label="Close menu"><Icon name="x" /></button>
        </div>
        <QuietLink to="/profile" className={({ isActive }) => `who${isActive ? ' on' : ''}`} title="My profile" onClick={() => setOpen(false)}>
          <Avatar name={user.fullName} size="sm" />
          <div><b>{user.fullName}</b><span>{user.roleLabel}</span></div>
          <Icon name="chev" />
        </QuietLink>
        <RoleSwitch onDone={() => setOpen(false)} />
        <nav className="sidenav">
        <Menu pages={me.pages} role={user.role} activeKey={activeKey} onPick={() => setOpen(false)} />
        </nav>
        <div className="sidefoot">
          <button type="button" data-tip="Toa maoni · Suggest" onClick={() => { setOpen(false); setSuggest(true); }}><MessageIcon size={20} /><span>Toa maoni</span></button>
          <QuietLink to="/settings" data-tip="Settings" onClick={() => setOpen(false)} className={({ isActive }) => `nav${isActive ? ' on' : ''}`}><Icon name="gear" /><span>Settings</span></QuietLink>
        </div>
      </aside>
      <div className="main" ref={mainRef}>
        <header className="top">
          <button className="menu" onClick={toggle} aria-label="Open or close menu" aria-expanded={isPhone() ? open : !mini}><Icon name="menu" /></button>
          <span className="crumb">{pageTitle?.title || current?.label || 'Musabe Schools'}</span>
          <LiveDot />
          <div className="right">
            {allScope ? (
              <>
                <div className="seg" role="group" aria-label="School">
                  {!oneSchool && <button className={scope === '' ? 'on' : ''} onClick={() => setScope('')}>All schools</button>}
                  {schools.map((s) => <button key={s.id} className={scope === String(s.id) ? 'on' : ''} onClick={() => setScope(String(s.id))}>{s.shortName}</button>)}
                </div>
                <select className="scope-sel" aria-label="School" value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="" disabled={oneSchool}>{oneSchool ? 'Choose a school' : 'All schools'}</option>
                  {schools.map((s) => <option key={s.id} value={s.id}>{s.shortName}</option>)}
                </select>
              </>
            ) : (
              <SchoolPill code={user.school?.code} name={user.school?.shortName} />
            )}
            <MessageStatus />
            <Bell />
            <UserMenu onSuggest={() => setSuggest(true)} />
          </div>
        </header>
        <main className="content" ref={contentRef}>
          {/* A page that is still downloading shows its skeleton here; the menu and top bar stay. */}
          <Suspense key={pathname.split('/')[1] || 'home'} fallback={<PageSkeleton kpis />}><Outlet /></Suspense>
        </main>
        <HelpChat />
        <Shortcuts />
      </div>
      {tip && <div className="sidetip" style={{ top: tip.y }} role="tooltip">{tip.text}</div>}
      {suggest && <Suggest screen={current ? `${current.label} · ${pathname}` : pathname} onClose={() => setSuggest(false)} />}
    </div>
    </PageTitleCtx.Provider>
  );
}

// The menu: groups that open and close, so a long list stays readable. The first two groups and the group of the page
// on screen start open; what the person opens or closes is remembered on this device.
function Menu({ pages, role, activeKey, onPick }) {
  const key = `musabe-menu-${role}`;
  const [choice, setChoice] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } });
  const groups = navFor(role).map((g) => ({ ...g, items: g.items.filter((i) => navAccess(pages, i, role)) })).filter((g) => g.items.length);
  const named = groups.filter((g) => g.group);
  const isOpen = (g) => !g.group || (choice[g.id] ?? (named.indexOf(g) < 2 || g.items.some((i) => i.key === activeKey)));
  const flip = (g) => setChoice((c) => { const n = { ...c, [g.id]: !isOpen(g) }; try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  return groups.map((g) => (
    <div className={`navg${isOpen(g) ? '' : ' shut'}`} key={g.id}>
      {g.group && <h4><button type="button" aria-expanded={isOpen(g)} onClick={() => flip(g)}><span>{g.group}</span><Icon name="chev" /></button></h4>}
      <div className="navl"><div>
        {g.items.map((i) => (
          <QuietLink key={i.key} to={i.path} end={i.path === '/'} data-tip={i.label} onClick={onPick} className={`nav${i.key === activeKey ? ' on' : ''}${i.sub ? ' subnav' : ''}`}>
            <Icon name={i.icon} /><span>{i.label}</span>
            {navAccess(pages, i, role) === 'v' && <span className="vo">view</span>}
          </QuietLink>
        ))}
      </div></div>
    </div>
  ));
}

// One person, many roles (2026-11-20): "Working as" chooses which of my roles this device uses now.
// The sidebar, pages, buttons and "To do" follow it. Only shown to people with more than one role.
function RoleSwitch({ onDone }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!user.roles || user.roles.length < 2) return null;
  const change = async (role) => {
    if (role === user.role) return;
    setBusy(true);
    // A fresh start of the app: every page, list and cache is loaded again for the new role.
    try { await api.post('/me/role', { role }); onDone?.(); window.location.assign('/'); } catch { setBusy(false); }
  };
  return (
    <label className="roleswitch">
      <span>Working as</span>
      <select value={user.role} disabled={busy} onChange={(e) => change(e.target.value)} aria-label="Working as">
        {user.roles.map((r) => <option key={r.role} value={r.role}>{r.label}{r.school ? ` · ${r.school}` : ''}</option>)}
      </select>
    </label>
  );
}

function MessageStatus() {
  const sending = useParentSending();
  return (
    <span className={`msg-status${sending ? ' on' : ''}`} role="status" aria-live="polite"
      title={sending ? 'Sending messages to parents…' : 'Messages to parents (animates when sending)'}>
      <MessageIcon active={sending} size={22} />
      {sending && <em>Sending</em>}
    </span>
  );
}

// Top-right: the person's initials. Profile, settings, this role's guide, and help.
// Sign out and Light/Dark are only on the Settings page.
function UserMenu({ onSuggest }) {
  const { user } = useAuth();
  const sending = useParentSending();
  const sw = user.preferences?.lang === 'sw';
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const shut = () => setOpen(false);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div className="umenu" ref={box}>
      <button className="ubtn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="My account">
        <Avatar name={user.fullName} size="sm" />
      </button>
      {open && (
        <div className="udrop" role="menu" aria-label="My account">
          <div className="uhead">
            <Avatar name={user.fullName} />
            <div>
              <b>{user.fullName}</b>
              <span className="urole">{user.roleLabel}</span>
              <span className="uuname">@{user.username}</span>
            </div>
          </div>
          <div className="ugroup">
            <QuietLink role="menuitem" className="uitem" to="/profile" onClick={shut}><Icon name="user" /><span>My profile</span></QuietLink>
            <QuietLink role="menuitem" className="uitem" to="/settings" onClick={shut}><Icon name="gear" /><span>Settings</span></QuietLink>
            <QuietLink role="menuitem" className="uitem" to="/settings#language" onClick={shut}><LanguageIcon /><span>Language</span><em className="uval" data-no-t>{sw ? 'Kiswahili' : 'English'}</em></QuietLink>
            <QuietLink role="menuitem" className="uitem" to="/guide" onClick={shut}><Icon name="book" /><span>My guide book</span></QuietLink>
          </div>
          <div className="udiv" role="separator" />
          <div className="ugroup">
            <button type="button" role="menuitem" className="uitem" onClick={() => { shut(); onSuggest(); }}>
              <MessageIcon active={sending} size={22} /><span>Toa maoni</span>
            </button>
            <button type="button" role="menuitem" className="uitem" onClick={() => { shut(); window.dispatchEvent(new Event('musabe:open-help')); }}>
              <Icon name="chat" /><span>Help</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Small dot next to the page name: green = live, orange = reconnecting.
function LiveDot() {
  const s = useLiveStatus();
  if (s === 'off') return null;
  const live = s === 'live';
  return (
    <span className={`livedot${live ? ' on' : ''}`} title={live ? 'Live: changes show here at once' : 'Reconnecting… changes will show when the connection is back'}>
      <i />{live ? 'Live' : 'Reconnecting…'}
    </span>
  );
}

// Opening or closing the desktop menu. The page column takes its new width at once (one layout, see index.css), then
// the page is moved back to where it was on screen and glides to its new place with a transform, which the graphics
// card does without laying anything out again. Pressing again in the middle starts from where the page is now.
const EASE = 'cubic-bezier(.32, .72, 0, 1)';
function useSlidePage(ref, mini) {
  const from = useRef(null);
  const anim = useRef(null);
  const timer = useRef(0);
  const [phase, setPhase] = useState('');
  useLayoutEffect(() => {
    const el = ref.current;
    const before = from.current;
    from.current = null;
    if (!el || before == null) return;
    anim.current?.cancel();
    const shift = before - el.getBoundingClientRect().left;
    if (!shift || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    anim.current = el.animate([{ transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' }], { duration: 320, easing: EASE });
  }, [ref, mini]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const start = (p) => {
    if (ref.current) from.current = ref.current.getBoundingClientRect().left; // where the page is now, mid-glide included
    setPhase(p);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPhase(''), 330); // the menu's width change ends at 320ms (index.css)
  };
  return { phase, start };
}

// Page layout: the page (.content) is the one thing that scrolls. Cards and headings scroll away; the filter bar stays at
// the top, and the main table (the last block on the page) fills the rest of the screen and scrolls inside itself,
// so its header row stays under the filter bar. Nothing here knows about any one page: it looks at what the page drew.
// (A sticky header cannot work inside a box that scrolls sideways unless that box also scrolls up and down, so the
// table box gets a real height here.)
function usePinnedLayout(ref, route) {
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return undefined;
    let raf = 0;
    // Only what changed is written: taking the pins off and putting them back made the browser lay out the big table
    // twice each time, which showed as a stutter when the menu opened or closed (2026-12-17).
    const unpin = (e) => { e.classList.remove('pinbar', 'pinpanel'); e.style.top = ''; e.style.maxHeight = ''; };
    const set = (e, cls, top, maxH) => {
      if (!e.classList.contains(cls)) e.classList.add(cls);
      if (e.style.top !== top) e.style.top = top;
      if (maxH !== undefined && e.style.maxHeight !== maxH) e.style.maxHeight = maxH;
    };
    const run = () => {
      raf = 0;
      let root = c;
      // A page wrapped in one plain <div>: look inside it.
      while (root.children.length === 1 && root.firstElementChild.tagName === 'DIV' && !/\b(panel|filters|kpis|ph1)\b/.test(root.firstElementChild.className)) root = root.firstElementChild;
      const kids = [...root.children].filter((k) => k.tagName !== 'P'); // a short note under the table does not count
      const last = kids[kids.length - 1];
      const keep = new Set();
      if (last && last.classList.contains('panel')) {
        let top = 0;
        kids.slice(0, -1).filter((k) => k.classList.contains('filters')).forEach((k) => {
          set(k, 'pinbar', `calc(${top}px - var(--cpt))`); keep.add(k); top += k.offsetHeight;
        });
        if (last.querySelector(':scope > .bd > .tw, :scope > .tw')) {
          set(last, 'pinpanel', `calc(${top}px - var(--cpt))`, `${Math.max(240, c.clientHeight - top - 20)}px`); keep.add(last);
        }
      }
      c.querySelectorAll('.pinbar, .pinpanel').forEach((e) => { if (!keep.has(e)) unpin(e); });
    };
    // While the menu slides, the page only changes width; wait until it has stopped, then check once.
    let wait = 0;
    const soon = () => {
      if (c.closest('.side-opening, .side-closing')) { clearTimeout(wait); wait = setTimeout(soon, 120); return; }
      if (!raf) raf = requestAnimationFrame(run);
    };
    const mo = new MutationObserver(soon);
    mo.observe(c, { childList: true, subtree: true });
    const ro = new ResizeObserver(soon);
    ro.observe(c);
    window.addEventListener('resize', soon);
    run();
    return () => { mo.disconnect(); ro.disconnect(); window.removeEventListener('resize', soon); if (raf) cancelAnimationFrame(raf); clearTimeout(wait); };
  }, [ref, route]);
}
