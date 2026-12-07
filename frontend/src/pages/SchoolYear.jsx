// School calendar: Yearly, Monthly, Daily and Vertical timeline of ONE school, all reading the same feed.
// A calendar belongs to one school. School staff see their own; administration chooses one school at a time.
// The Head Master writes it (by hand or from Excel) and the Assistant Director approves it; the Assistant Director
// also writes events shared by several schools (each school keeps its own copy). The Super Admin creates and reopens years.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { ErrorNote, Icon, Loading, Modal, useConfirm, useToast } from '../components/ui';
import { HolidayModal, ImportTerms } from './Calendar';
import { TermsView } from '../components/CalendarViews';
import ApprovalBar from '../components/CalendarApproval';
import { approvalText } from '../components/approvalText';
import { AUDIENCE, GROUPS, MONTHS, NO_FILTER, STATUS, PRINT_KINDS, applyFilters, useComments, useFeed } from '../components/calendar/model';
import { DayView, MonthView, TimelineView, YearView } from '../components/calendar/views';
import { EventDetails, EventForm } from '../components/calendar/events';
import { AddEvents } from '../components/calendar/AddEvents';
import { Comments } from '../components/calendar/Comments';
import { PrintSheet } from '../components/calendar/print';
import '../components/calendar/calendar.css';

const VIEWS = [['year', 'Yearly', 'grid'], ['month', 'Monthly', 'file'], ['day', 'Daily', 'clock'], ['timeline', 'Vertical Timeline', 'list']];
const over = (node) => createPortal(node, document.body);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });

// The year to show first: the open school year, else the one being prepared (next year from November).
const guessYear = () => Number(today().slice(0, 4)) + (Number(today().slice(5, 7)) >= 11 ? 1 : 0);

export default function SchoolYear() {
  const { user } = useAuth();
  const [scope, setScope] = useScope();
  const schools = useSchools();
  // Administration chooses ONE school (the same choice as the bar at the top of the app); nothing is chosen for them.
  const school = user.scope === 'all' ? Number(scope) || null : user.school?.id;
  const [year, setYear] = useState(() => Number(new URLSearchParams(window.location.search).get('year')) || null);
  const [years, setYears] = useState(null);   // GET /years of the school: status, and the Super Admin's actions
  const asked = school || schools[0]?.id;     // the year actions are the same for every school
  const loadYears = useCallback(() => {
    if (!asked) return undefined;
    return api.get(`/years?school=${asked}`).then((r) => setYears({ ...r, of: asked })).catch(() => setYears({ years: [], of: asked }));
  }, [asked]);
  useEffect(() => { loadYears(); }, [loadYears]);
  useLive(['year'], loadYears);
  if (!years) return <Loading rows={6} columns={4} />;
  const mine = school && years.of === school ? years : { ...years, years: [], open: null, canReopen: false };
  const shownYear = year || mine.open?.year || guessYear();
  if (!school) return <ChooseSchool schools={schools} onChoose={(id) => setScope(String(id))} years={years} reloadYears={loadYears} />;
  return <Calendar key={school} user={user} school={school} schools={schools} setScope={setScope} year={shownYear} setYear={setYear} years={mine} reloadYears={loadYears} />;
}

function Header({ name, children }) {
  return (
    <header className="cal-header">
      <img src="/musabe-logo.png" alt="Musabe Schools" />
      <div className="cal-brand"><b>Musabe Schools</b><span>{name}</span></div>
      <div className="cal-title-block">
        <h1>School Calendar</h1>
        <p>Academic events, examinations, activities and key dates</p>
      </div>
      {children && <div className="cal-pick">{children}</div>}
    </header>
  );
}

function CreateYear({ years, onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const create = async () => {
    const y = years.suggest.year;
    if (!(await confirm({ title: `Create the school year ${y}?`, body: 'The year is made for every school. A school whose current year is still open gets it as planned.', ok: `Create ${y}` }))) return;
    try { await api.post('/years', { year: y }); toast.success(`The year ${y} was created`); onDone(y); } catch (e) { toast.error(e.message); }
  };
  return <button type="button" className="btn" onClick={create}>Create year {years.suggest.year}</button>;
}

function ChooseSchool({ schools, onChoose, years, reloadYears }) {
  return (
    <div className="cal">
      <Header name="No school chosen" />
      <div className="cal-card cal-choose">
        <h2>Which school&apos;s calendar?</h2>
        <p>Each school has its own calendar. Choose one.</p>
        <div>{schools.filter((s) => s.active !== false).map((s) => <button key={s.id} type="button" className="btn" onClick={() => onChoose(s.id)}><Icon name="building" />{s.name}</button>)}</div>
        {years.canCreate && <p><CreateYear years={years} onDone={reloadYears} /></p>}
      </div>
    </div>
  );
}

function Calendar({ user, school, schools, setScope, year, setYear, years, reloadYears }) {
  const { feed, error, reload } = useFeed(year, school, user.id);
  const toast = useToast();
  const [view, setView] = useState('year');
  const [date, setDate] = useState(() => today());
  const [filters, setFilters] = useState(NO_FILTER);
  const [showFilters, setShowFilters] = useState(false);
  // Everything that writes or opens something has a page of its own under /school-year:
  // add (the table), event (one new event), view/<key>, edit/<key>, terms-excel.
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [, , sub = '', rawKey = ''] = pathname.split('/');
  const goTo = useCallback((to) => navigate(to ? `/school-year/${to}?year=${year}` : '/school-year'), [navigate, year]);
  const pageOf = (kind, key) => `${kind}/${encodeURIComponent(key)}`;
  useEffect(() => { if (sub) document.querySelector('.content')?.scrollTo(0, 0); }, [sub]);
  const [program, setProgram] = useState(null);
  const [panel, setPanel] = useState(null);         // 'terms' | 'export' | 'reopen'
  const [job, setJob] = useState(null);             // what is being printed
  const comments = useComments(year, school, !!(feed?.canWrite || feed?.canApprove));
  const top = useRef(null);
  const menu = useRef(null);

  // The day and month shown stay inside the chosen year.
  const day = date.startsWith(`${year}-`) ? date : today().startsWith(`${year}-`) ? today() : `${year}-01-01`;
  const month = Number(day.slice(5, 7)) - 1;
  const items = useMemo(() => (feed ? applyFilters(feed.items, filters, feed.today) : []), [feed, filters]);
  const opened = rawKey && feed?.items.find((e) => e.key === decodeURIComponent(rawKey));

  useEffect(() => {
    if (!job) return undefined;
    const done = () => setJob(null);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 150);   // the sheet and its logo must be on the page first
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [job]);
  // The "more" menu closes when something else is touched.
  useEffect(() => {
    const shut = (e) => { if (menu.current?.open && (e.key === 'Escape' || (e.type === 'pointerdown' && !menu.current.contains(e.target)))) menu.current.open = false; };
    document.addEventListener('pointerdown', shut);
    document.addEventListener('keydown', shut);
    return () => { document.removeEventListener('pointerdown', shut); document.removeEventListener('keydown', shut); };
  }, []);
  const pick = (fn) => () => { if (menu.current) menu.current.open = false; fn(); };

  const show = useCallback((v) => { setView(v); setPanel(null); top.current?.scrollIntoView({ block: 'start' }); }, []);
  const onEvent = useCallback((e) => goTo(pageOf('view', e.key)), [goTo]);
  const onDay = useCallback((d) => { setDate(d); show('day'); }, [show]);
  const onMonth = useCallback((m) => { setDate(`${year}-${String(m + 1).padStart(2, '0')}-01`); show('month'); }, [year, show]);
  const toToday = () => { const t = today(); if (!t.startsWith(`${year}-`)) setYear(Number(t.slice(0, 4))); setDate(t); };
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const filtering = Object.values(filters).some(Boolean);

  const own = feed?.schools[0];
  const name = own?.name || schools.find((s) => s.id === school)?.name || '';
  const writes = !!feed?.canWrite;
  const canAdd = writes || !!feed?.canShare;
  const openComments = (comments.list || []).filter((c) => !c.doneAt).length;
  const yearList = [...new Set([...(feed?.years || []), year, guessYear(), guessYear() + 1])].sort();
  const status = years.years?.find((y) => y.year === year)?.status;

  const national = async () => {
    try {
      const r = await api.post('/calendar/events/national', { schoolId: school, year });
      toast.success(r.added ? `${r.added} public holidays added` : 'The public holidays are already there');
      if (!r.movingKnown) toast('Eid, Maulid and Easter move every year. Add them when the government announces them.');
      reload();
    } catch (e) { toast.error(e.message); }
  };

  const saved = (message) => { toast.success(message); goTo(''); reload(); };
  if (sub) {
    if (!feed) return error ? <div className="cal"><ErrorNote error={error} /></div> : <Loading rows={8} columns={4} />;
    if (sub === 'add' && writes) return <AddEvents school={school} schoolName={name} year={year} onBack={() => goTo('')} onDone={saved} onMore={() => goTo('event')} />;
    if (sub === 'event' && canAdd) return <EventForm day={day} feed={feed} school={school} onClose={() => goTo(writes ? 'add' : '')} onSaved={saved} />;
    if (sub === 'terms-excel' && writes) return <ImportTerms school={school} onClose={() => goTo('')} onSaved={() => saved('Calendar saved from Excel')} />;
    if ((sub === 'view' || sub === 'edit') && !opened) return <div className="cal"><div className="cal-empty"><b>This is not on the calendar of {year}</b><button type="button" className="btn sm" onClick={() => goTo('')}>Back to the calendar</button></div></div>;
    if (sub === 'edit' && opened.kind === 'event' && (opened.shared ? feed.canShare : writes)) return <EventForm key={opened.key} item={opened} feed={feed} school={school} onClose={() => goTo(pageOf('view', opened.key))}
      onSaved={(m) => { toast.success(m); reload(); goTo(pageOf('view', opened.key)); }} />;
    if (sub === 'view' || sub === 'edit') return <EventDetails key={opened.key} item={opened} feed={feed} onClose={() => goTo('')} onChanged={reload} onProgram={setProgram} onDay={(d) => { setDate(d); setView('day'); setPanel(null); }}
      onEdit={(item) => goTo(pageOf('edit', item.key))} />;
  }

  return (
    <div className="cal" ref={top}>
      <Header name={name}>
        {user.scope === 'all' && (
          <label><span>School</span><select value={school} onChange={(e) => setScope(e.target.value)}>{schools.filter((s) => s.active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        )}
        <label><span>Academic year</span><select value={year} onChange={(e) => setYear(Number(e.target.value))}>{yearList.map((y) => <option key={y} value={y}>{y}{y === year && status ? ` (${status})` : ''}</option>)}</select></label>
      </Header>

      <div className="cal-toolbar">
        <label className="cal-view"><Icon name={VIEWS.find((v) => v[0] === view)[2]} />
          <select aria-label="Calendar view" value={view} onChange={(e) => show(e.target.value)}>{VIEWS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        </label>
        <div className="cal-actions">
          {(feed?.canWrite || feed?.canApprove) && <button type="button" className="btn" onClick={() => { setPanel(null); requestAnimationFrame(() => document.getElementById('cal-comments')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }}><Icon name="chat" />Comments{openComments ? ` (${openComments})` : ''}</button>}
          <button type="button" className="btn" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}><Icon name="search" />Filter{filtering ? ' (on)' : ''}</button>
          {writes && <button type="button" className="btn cal-outline" onClick={() => goTo('add')}><Icon name="upload" />Import Excel</button>}
          {canAdd && <button type="button" className="btn" onClick={() => goTo(writes ? 'add' : 'event')}><Icon name="plus" />{writes ? 'Add events' : 'Add shared event'}</button>}
          <button type="button" className="btn p" onClick={() => setPanel('export')} disabled={!feed}><Icon name="down" />Download PDF</button>
          <details className="cal-menu" ref={menu}>
            <summary className="btn" aria-label="More actions">•••</summary>
            <div>
              <button type="button" onClick={pick(() => setJob({ kind: view, category: filters.group }))} disabled={!feed}>Print this view</button>
              {writes && <>
                <a href={`/api/calendar/events/template.xlsx?year=${year}&school=${school}`} onClick={pick(() => {})}>Download Excel template</a>
                <button type="button" onClick={pick(() => setPanel('terms'))}>Terms and holidays</button>
                <button type="button" onClick={pick(national)}>Add public holidays</button>
                <a href={`/api/calendar/template.xlsx?year=${year}&school=${school}`} onClick={pick(() => {})}>Download terms &amp; holidays Excel</a>
                <button type="button" onClick={pick(() => goTo('terms-excel'))}>Import terms &amp; holidays Excel</button>
              </>}
              {years.canCreate && <CreateYear years={years} onDone={(y) => { setYear(y); reloadYears(); }} />}
              {years.canReopen && status === 'closed' && <button type="button" onClick={pick(() => setPanel('reopen'))}>Reopen {year}</button>}
            </div>
          </details>
        </div>
        {showFilters && (
          <div className="cal-filters">
            <input type="search" placeholder="Search events" aria-label="Search events" value={filters.text} onChange={(e) => set('text', e.target.value)} />
            <select aria-label="Category" value={filters.group} onChange={(e) => set('group', e.target.value)}><option value="">All categories</option>{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select aria-label="Audience" value={filters.audience} onChange={(e) => set('audience', e.target.value)}><option value="">All audiences</option>{AUDIENCE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select aria-label="Status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">Any status</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {filtering && <button type="button" className="btn sm" onClick={() => setFilters(NO_FILTER)}>Clear</button>}
          </div>
        )}
      </div>

      {error && <div className="cal-block"><ErrorNote error={error} /><button type="button" className="btn sm" onClick={reload}>Try again</button></div>}
      {!feed ? (!error && <Loading rows={8} columns={4} />) : <>
        <ApprovalBar cal={{ approval: own.approval, canWrite: writes, canApprove: feed.canApprove }} year={year} school={school} onChanged={reload} />
        <div className="cal-block">
          {panel === 'terms' && writes ? <TermsPanel year={year} school={school} onChanged={reload} onProgram={setProgram} onClose={() => setPanel(null)} />
            : view === 'year' ? <YearView year={year} items={items} periods={feed.periods} today={feed.today} school={name} onMonth={onMonth} onDay={onDay} />
            : view === 'month' ? <MonthView year={year} month={month} items={items} periods={feed.periods} today={feed.today} onMonth={onMonth} onDay={onDay} onEvent={onEvent} onToday={toToday} />
            : view === 'day' ? <DayView day={day} year={year} items={items} today={feed.today} onDay={setDate} onEvent={onEvent} onToday={toToday} />
            : <TimelineView year={year} items={items} today={feed.today} onEvent={onEvent} />}
        </div>
        {(writes || feed.canApprove) && panel !== 'terms' && <Comments key={`${view}:${view === 'day' ? day : view === 'month' ? month : year}`} view={view} year={year} month={month} day={day} school={school}
          list={comments.list} error={comments.error} reload={comments.reload} canWrite={writes} canApprove={feed.canApprove}
          onGo={(c) => (c.scope === 'day' ? onDay(c.day) : onMonth(c.month - 1))} />}
      </>}

      {program && over(<HolidayModal id={program} onClose={() => { setProgram(null); reload(); }} toast={toast} />)}
      {panel === 'export' && <ExportModal view={view} month={month} day={day} category={filters.group} school={name} filtering={filtering} onClose={() => setPanel(null)} onExport={(j) => { setPanel(null); setJob(j); }} />}
      {panel === 'reopen' && <ReopenModal year={year} school={school} onClose={() => setPanel(null)} onDone={() => { setPanel(null); reloadYears(); }} />}
      {job && feed && <PrintSheet kind={job.kind} year={year} month={job.month ?? month} day={job.day ?? day} category={job.category}
        items={applyFilters(feed.items, { ...filters, group: '' }, feed.today)} periods={feed.periods} school={name}
        approval={approvalText(own.approval)} approved={own.approval.status === 'approved'} filtered={!!(filters.audience || filters.status || filters.text)} />}
    </div>
  );
}

function ExportModal({ view, month, day, category, school, filtering, onClose, onExport }) {
  const [kind, setKind] = useState(view);
  const [m, setM] = useState(month);
  const [d, setD] = useState(day);
  const [c, setC] = useState(category);
  const group = kind === 'category' ? c || GROUPS[0][0] : c;
  return over(
    <Modal title="Download PDF" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={() => onExport({ kind, month: m, day: d, category: group })}>Make the PDF</button></>}>
      <label>What<select value={kind} onChange={(e) => setKind(e.target.value)}>{PRINT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {kind === 'month' && <label>Month<select value={m} onChange={(e) => setM(Number(e.target.value))}>{MONTHS.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>}
      {kind === 'day' && <label>Day<input type="date" value={d} onChange={(e) => e.target.value && setD(e.target.value)} /></label>}
      <label>Category<select value={group} onChange={(e) => setC(e.target.value)}>{kind !== 'category' && <option value="">All categories</option>}{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <p className="small muted">Only {school}{filtering ? ', with your audience, status and search filters' : ''}. In the window that opens, choose &quot;Save as PDF&quot;.</p>
    </Modal>,
  );
}

function TermsPanel({ year, school, onChanged, onProgram, onClose }) {
  const [cal, setCal] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/calendar?year=${year}&school=${school}`).then((c) => { setCal(c); setError(''); }).catch((e) => setError(e.message)), [year, school]);
  useEffect(() => { load(); }, [load]);
  useLive(['calendar'], load);
  return (
    <>
      <div className="cal-nav"><h2>Terms and holidays {year}</h2><button type="button" className="btn sm cal-push" onClick={onClose}>Back to the calendar</button></div>
      <ErrorNote error={error} />
      {!cal ? <Loading /> : <TermsView key={`${year}-${school}`} cal={cal} year={year} school={school} onChanged={() => { load(); onChanged(); }} onProgram={onProgram} />}
    </>
  );
}

function ReopenModal({ year, school, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const go = () => api.post(`/years/${year}/reopen?school=${school}`, { reason, schoolId: school }).then(onDone).catch((e) => setError(e.message));
  return over(
    <Modal title={`Reopen the year ${year}?`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={go}>Reopen</button></>}>
      <p>Students who were already moved to the next class stay where they are. The reason is written in the activity log.</p>
      <label>Why is the year reopened?<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
      <ErrorNote error={error} />
    </Modal>,
  );
}
