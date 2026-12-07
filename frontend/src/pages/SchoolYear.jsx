// School calendar: Yearly, Monthly, Daily and Vertical timeline of ONE school, all reading the same feed.
// A calendar belongs to one school. School staff see their own; administration chooses one school at a time.
// The Head Master writes it (by hand or from Excel) and the Assistant Director approves it; the Assistant Director
// also writes events shared by several schools (each school keeps its own copy). The Super Admin creates and reopens years.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { ErrorNote, Icon, Loading, Modal, useConfirm, useToast } from '../components/ui';
import { HolidayModal, ImportModal } from './Calendar';
import { TermsView } from '../components/CalendarViews';
import ApprovalBar from '../components/CalendarApproval';
import { approvalText } from '../components/approvalText';
import { AUDIENCE, GROUPS, MONTHS, NO_FILTER, STATUS, PRINT_KINDS, applyFilters, useFeed } from '../components/calendar/model';
import { DayView, MonthView, TimelineView, YearView } from '../components/calendar/views';
import { EventDetails, EventForm } from '../components/calendar/events';
import { ImportEvents } from '../components/calendar/import';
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
  const [year, setYear] = useState(null);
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
  const [detail, setDetail] = useState(null);       // the key of the opened item
  const [form, setForm] = useState(null);           // { item } or { day }
  const [program, setProgram] = useState(null);
  const [panel, setPanel] = useState(null);         // 'terms' | 'events' | 'termsfile' | 'export' | 'reopen'
  const [job, setJob] = useState(null);             // what is being printed
  const top = useRef(null);
  const menu = useRef(null);

  // The day and month shown stay inside the chosen year.
  const day = date.startsWith(`${year}-`) ? date : today().startsWith(`${year}-`) ? today() : `${year}-01-01`;
  const month = Number(day.slice(5, 7)) - 1;
  const items = useMemo(() => (feed ? applyFilters(feed.items, filters, feed.today) : []), [feed, filters]);
  const opened = detail && feed?.items.find((e) => e.key === detail);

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
  const onEvent = useCallback((e) => setDetail(e.key), []);
  const onDay = useCallback((d) => { setDate(d); show('day'); }, [show]);
  const onMonth = useCallback((m) => { setDate(`${year}-${String(m + 1).padStart(2, '0')}-01`); show('month'); }, [year, show]);
  const toToday = () => { const t = today(); if (!t.startsWith(`${year}-`)) setYear(Number(t.slice(0, 4))); setDate(t); };
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const filtering = Object.values(filters).some(Boolean);

  const own = feed?.schools[0];
  const name = own?.name || schools.find((s) => s.id === school)?.name || '';
  const writes = !!feed?.canWrite;
  const canAdd = writes || !!feed?.canShare;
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

  return (
    <div className="cal" ref={top}>
      <Header name={name}>
        {user.scope === 'all' && (
          <label><span>School</span><select value={school} onChange={(e) => setScope(e.target.value)}>{schools.filter((s) => s.active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        )}
        <label><span>Academic year</span><select value={year} onChange={(e) => setYear(Number(e.target.value))}>{yearList.map((y) => <option key={y} value={y}>{y}{y === year && status ? ` (${status})` : ''}</option>)}</select></label>
      </Header>

      <div className="cal-toolbar">
        <div className="cal-tabs" role="tablist" aria-label="Calendar view">
          {VIEWS.map(([k, label, icon]) => <button key={k} type="button" role="tab" aria-selected={view === k && !panel} onClick={() => show(k)}><Icon name={icon} />{label}</button>)}
        </div>
        <div className="cal-actions">
          <button type="button" className="btn" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}><Icon name="search" />Filter{filtering ? ' (on)' : ''}</button>
          {writes && <button type="button" className="btn cal-outline" onClick={() => setPanel('events')}><Icon name="upload" />Import Excel</button>}
          {canAdd && <button type="button" className="btn" onClick={() => setForm({ day: view === 'month' ? `${day.slice(0, 7)}-01` : day })}><Icon name="plus" />{writes ? 'Add event' : 'Add shared event'}</button>}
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
                <button type="button" onClick={pick(() => setPanel('termsfile'))}>Import terms &amp; holidays Excel</button>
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
        {(writes || user.role === 'acad') && feed.warnings.map((w) => <p key={w} className="cal-warning" role="alert"><Icon name="alert" />{w}</p>)}
        <div className="cal-block">
          {panel === 'terms' && writes ? <TermsPanel year={year} school={school} onChanged={reload} onProgram={setProgram} onClose={() => setPanel(null)} />
            : view === 'year' ? <YearView year={year} items={items} periods={feed.periods} today={feed.today} school={name} onMonth={onMonth} onDay={onDay} />
            : view === 'month' ? <MonthView year={year} month={month} items={items} periods={feed.periods} today={feed.today} onMonth={onMonth} onDay={onDay} onEvent={onEvent} onToday={toToday} />
            : view === 'day' ? <DayView day={day} year={year} items={items} today={feed.today} onDay={setDate} onEvent={onEvent} onToday={toToday} />
            : <TimelineView year={year} items={items} today={feed.today} onEvent={onEvent} />}
        </div>
      </>}

      {opened && <EventDetails item={opened} feed={feed} onClose={() => setDetail(null)} onChanged={reload} onProgram={setProgram} onDay={onDay}
        onEdit={(item) => { setDetail(null); setForm({ item }); }} />}
      {form && feed && <EventForm item={form.item} day={form.day} feed={feed} school={school} onClose={() => setForm(null)} onSaved={(m) => { setForm(null); toast.success(m); reload(); }} />}
      {panel === 'events' && <ImportEvents school={school} schoolName={name} year={year} onClose={() => setPanel(null)} onDone={(m) => { setPanel(null); toast.success(m); reload(); }} />}
      {program && over(<HolidayModal id={program} onClose={() => { setProgram(null); reload(); }} toast={toast} />)}
      {panel === 'termsfile' && over(<ImportModal school={school} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); reload(); toast.success('Calendar saved from Excel'); }} />)}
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
