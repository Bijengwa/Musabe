/* eslint-disable react-refresh/only-export-components */
// Academic progress pages (2026-12-08), read only: Year progress, Class progress, Students to watch.
// Made from the marks the teachers send, the roll call and the syllabus covered.
import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, ExcelButton, Kpi, Loading, PageHead, Panel } from '../components/ui';
import { BarList } from '../components/charts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pct = (v) => (v == null ? '—' : `${v}%`);
const GRADE_TONE = { A: 'var(--ok)', B: 'var(--ok)', C: 'var(--primary)', D: 'var(--warn)', E: 'var(--bad)' };

// "school=…" for the offices (the school chosen at the top, else the first one); school staff: their own school.
function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}
const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };

function PeriodPicker({ period, onChange }) {
  const [y, setY] = useState(period?.year || '');
  useEffect(() => { if (period) setY(period.year); }, [period]);
  if (!period) return null;
  return (
    <>
      <input type="number" aria-label="Year" style={{ width: 90 }} value={y} onChange={(e) => setY(e.target.value)} onBlur={() => Number(y) >= 2000 && onChange({ year: Number(y), term: period.term })} />
      <div className="seg" role="group" aria-label="Term">{[1, 2].map((t) => <button key={t} type="button" className={period.term === t ? 'on' : ''} onClick={() => onChange({ year: Number(y) || period.year, term: t })}>Term {t}</button>)}</div>
    </>
  );
}

// A row of five grade boxes: how many pupils' averages fall in A, B, C, D, E.
function Grades({ g }) {
  const total = Object.values(g).reduce((a, b) => a + b, 0);
  if (!total) return <span className="muted small">No marks yet</span>;
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }} aria-label={Object.entries(g).map(([k, v]) => `${k} ${v}`).join(', ')}>
      {Object.entries(g).map(([k, v]) => (
        <span key={k} title={`${k}: ${v} pupils`} style={{ minWidth: 34, textAlign: 'center', borderRadius: 6, padding: '1px 4px', fontSize: 12, border: `1px solid ${GRADE_TONE[k]}`, color: v ? 'var(--text)' : 'var(--muted)', opacity: v ? 1 : 0.55 }}>
          <b style={{ color: GRADE_TONE[k] }}>{k}</b> {v}
        </span>
      ))}
    </span>
  );
}

function Papers({ p }) {
  if (!p.total) return <span className="muted small">No exam papers</span>;
  return <span className="small">{p.released} of {p.total} released{p.waiting ? <span className="muted"> · {p.waiting} waiting for approval</span> : null}</span>;
}

// ---------- Year progress ----------
export function YearProgress() {
  const part = useSchoolPart();
  const [year, setYear] = useState('');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/progress/year${qs(part, year && `year=${year}`)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [part, year]);
  useEffect(() => { setD(null); load(); }, [load]);
  useLive(['academic', 'rollcall'], load);
  return (
    <>
      <PageHead title="Year progress" sub="The school year term by term: exams, marks, attendance at the roll call, report cards and the syllabus covered.">
        <input type="number" aria-label="Year" style={{ width: 90 }} defaultValue={d?.year} key={d?.year} onBlur={(e) => Number(e.target.value) >= 2000 && Number(e.target.value) !== d?.year && setYear(e.target.value)} />
      </PageHead>
      <ErrorNote error={error} />
      {!d ? (error ? null : <Loading />) : (
        <>
          <div className="kpis">
            <Kpi label="Pupils" value={d.pupils} sub={`${d.classes} classes`} />
            <Kpi label="Syllabus covered" value={pct(d.coverage)} sub={d.topics ? `${d.topicsDone} of ${d.topics} topics` : 'No syllabus given to the classes'} tone={d.coverage == null ? '' : d.coverage >= 50 ? 'ok' : 'warn'} />
            {d.schoolYear && <Kpi label="School year" value={d.schoolYear.status === 'closed' ? 'Closed' : 'Open'} />}
          </div>
          <div className="grid2">
            {d.terms.map((t) => (
              <Panel key={t.term} title={`Term ${t.term}`} sub={`${t.from} to ${t.to}${t.fromCalendar ? '' : ' (no calendar dates yet)'}${!t.started ? ' · not started' : t.over ? ' · over' : ' · now'}`}>
                {!t.started && !t.papers.total ? <Empty icon="clock" title="This term has not started" /> : (
                  <div className="kvlist">
                    <div className="kv"><span>Exams</span><Papers p={t.papers} /></div>
                    <div className="kv"><span>Average mark</span><b>{pct(t.avg)}</b>{t.withMarks ? <span className="muted small"> · {t.withMarks} pupils with marks</span> : null}</div>
                    <div className="kv"><span>Grades</span><Grades g={t.grades} /></div>
                    <div className="kv"><span>Below 40%</span><b style={{ color: t.weak ? 'var(--bad)' : undefined }}>{t.weak} pupil{t.weak === 1 ? '' : 's'}</b></div>
                    <div className="kv"><span>Attendance</span><b>{pct(t.attendance)}</b>{t.absent ? <span className="muted small"> · {t.absent} absences without permission</span> : null}</div>
                    <div className="kv"><span>Report cards</span><span>{t.cards.made ? `${t.cards.released} of ${t.cards.made} released` : <span className="muted">Not made yet</span>}</span></div>
                  </div>
                )}
              </Panel>
            ))}
          </div>
          <Panel title="Each class level" flush>
            {!d.terms[0].levels.length ? <Empty icon="grid" title="No classes yet" /> : (
              <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Class level</th><th className="n">Pupils</th><th className="n">Average term 1</th><th className="n">Average term 2</th><th className="n">Below 40% (term 2)</th><th className="n">Attendance term 1</th><th className="n">Attendance term 2</th></tr></thead>
                <tbody>{d.terms[0].levels.map((l, i) => { const l2 = d.terms[1].levels[i]; return (
                  <tr key={l.level}><td className="stick"><b>{l.name}</b></td><td className="n">{l.pupils}</td><td className="n">{pct(l.avg)}</td><td className="n">{pct(l2.avg)}</td><td className="n">{l2.weak || ''}</td><td className="n">{pct(l.attendance)}</td><td className="n">{pct(l2.attendance)}</td></tr>); })}</tbody></table></div>
            )}
          </Panel>
          <Panel title="Attendance month by month">
            <BarList rows={d.months.filter((m) => m.pct != null)} value={(m) => m.pct} label={(m) => MONTHS[m.month - 1]} sub={(m) => `${m.n} roll-call marks`} fmt={(v) => `${v}%`} empty="No roll call taken this year yet." />
          </Panel>
        </>
      )}
    </>
  );
}

// ---------- Class progress ----------
export function ClassProgress() {
  return (
    <Routes>
      <Route index element={<ClassList />} />
      <Route path=":id" element={<ClassOne />} />
    </Routes>
  );
}

function usePeriodData(path, part) {
  const [period, setPeriod] = useState(null);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (part === 'school=') return;
    api.get(`${path}${qs(part, period && `year=${period.year}&term=${period.term}`)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
  }, [path, part, period]);
  useEffect(() => { load(); }, [load]);
  useLive(['academic', 'rollcall'], load);
  return { d, error, period: d?.period, setPeriod: (p) => { setD(null); setPeriod(p); }, q: qs(part, d?.period && `year=${d.period.year}&term=${d.period.term}`) };
}

function ClassList() {
  const part = useSchoolPart();
  const { d, error, period, setPeriod } = usePeriodData('/progress/classes', part);
  return (
    <>
      <PageHead title="Class progress" sub="Each class this term: the average mark, the grades of the pupils, attendance and the syllabus covered."><PeriodPicker period={period} onChange={setPeriod} /></PageHead>
      <ErrorNote error={error} />
      {d && <div className="kpis"><Kpi label="Pupils" value={d.totals.pupils} /><Kpi label="Average mark" value={pct(d.totals.avg)} /><Kpi label="Exam papers" value={`${d.totals.papers.released} / ${d.totals.papers.total}`} sub="released / all" /></div>}
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.classes.length ? <Empty icon="grid" title="No classes" /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Class</th><th className="n">Pupils</th><th className="n">Average</th><th>Grades (pupils)</th><th className="n">Below 40%</th><th className="n">Attendance</th><th className="n">Syllabus</th><th>Exams</th></tr></thead>
            <tbody>{d.classes.map((c) => (
              <tr key={c.id}><td className="stick"><Link to={`/classes/${c.id}?year=${d.period.year}&term=${d.period.term}`}><b>{c.label}</b></Link></td><td className="n">{c.pupils}</td><td className="n"><b>{pct(c.avg)}</b></td>
                <td><Grades g={c.grades} /></td><td className="n" style={{ color: c.weak ? 'var(--bad)' : undefined }}>{c.weak || ''}</td><td className="n">{pct(c.attendance)}</td><td className="n">{pct(c.coverage)}</td><td><Papers p={c.papers} /></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </>
  );
}

function ClassOne() {
  const { id } = useParams();
  const part = useSchoolPart();
  const sp = new URLSearchParams(window.location.search);
  const [period, setPeriodState] = useState(sp.get('year') ? { year: Number(sp.get('year')), term: Number(sp.get('term')) || 1 } : null);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const q = qs(part, period && `year=${period.year}&term=${period.term}`);
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/progress/classes/${id}${q}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [id, q, part]);
  useEffect(() => { load(); }, [load]);
  useLive(['academic', 'rollcall'], load);
  const subjects = d?.subjects || [];
  return (
    <>
      <PageHead title={d ? `${d.class.label}: term ${d.period.term} ${d.period.year}` : 'Class progress'} sub={<Link to="/classes">All classes</Link>}>
        <PeriodPicker period={d?.period} onChange={(p) => { setD(null); setPeriodState(p); }} />
        {d && <ExcelButton href={`/api/progress/classes/${id}/export.xlsx${qs(part, `year=${d.period.year}&term=${d.period.term}`)}`} />}
      </PageHead>
      <ErrorNote error={error} />
      {!d ? (error ? null : <Loading />) : (
        <>
          <Panel title="Subjects" flush>
            {!subjects.length ? <Empty icon="book" title="No subjects given to this class" /> : (
              <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Subject</th><th>Teacher</th><th className="n">Average</th><th>Grades (pupils)</th><th className="n">Below 40%</th><th className="n">Syllabus</th><th>Exams</th></tr></thead>
                <tbody>{subjects.map((s) => (
                  <tr key={s.id}><td className="stick"><b>{s.name}</b></td><td className="small">{s.teacher || <span className="muted">Not given</span>}</td><td className="n"><b>{pct(s.avg)}</b></td><td><Grades g={s.grades} /></td>
                    <td className="n" style={{ color: s.weak ? 'var(--bad)' : undefined }}>{s.weak || ''}</td><td className="n">{s.topics ? `${s.coverage}%` : '—'}{s.topics ? <div className="small muted">{s.topicsDone} of {s.topics}</div> : null}</td><td><Papers p={s.papers} /></td></tr>
                ))}</tbody></table></div>
            )}
          </Panel>
          <Panel title={`Pupils (${d.pupils.length})`} sub={d.withMarks ? 'By average mark, best first.' : 'No marks sent for this term yet.'} flush>
            {!d.pupils.length ? <Empty icon="users" title="No pupils in this class" /> : (
              <div className="tw"><table className="stafftable"><thead><tr><th className="n">Pos.</th><th className="stick">Pupil</th>{subjects.map((s) => <th key={s.id} className="n">{s.name}</th>)}<th className="n">Average</th><th className="n">Term before</th><th className="n">Attendance</th></tr></thead>
                <tbody>{d.pupils.map((p) => (
                  <tr key={p.id}><td className="n">{p.position || ''}</td><td className="stick"><b>{p.name}</b><div className="small muted">{p.admissionNo}</div></td>
                    {subjects.map((s) => { const v = p.subjects[s.id]; return <td key={s.id} className="n" style={{ color: v != null && v < 40 ? 'var(--bad)' : undefined }}>{v ?? ''}</td>; })}
                    <td className="n"><b>{pct(p.avg)}</b>{p.grade && <span className="muted"> {p.grade}</span>}</td>
                    <td className="n">{p.before == null ? '' : <>{p.before}%{p.avg != null && <span className="small" style={{ color: p.avg < p.before - 9 ? 'var(--bad)' : 'var(--muted)' }}> {p.avg > p.before ? '▲' : p.avg < p.before ? '▼' : ''}</span>}</>}</td>
                    <td className="n">{pct(p.attendance)}{p.absent ? <div className="small muted">{p.absent} absent</div> : null}</td></tr>
                ))}</tbody></table></div>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

// ---------- Students to watch ----------
const REASONS = [['', 'All'], ['low', 'Low average'], ['subjects', 'Weak in several subjects'], ['fall', 'Falling'], ['attendance', 'Poor attendance'], ['absent', 'Absent without permission'], ['discipline', 'Discipline']];
const REASON_TONE = { low: 'bad', subjects: 'warn', fall: 'warn', attendance: 'warn', absent: 'bad', discipline: 'bad' };

export function StudentsToWatch() {
  const part = useSchoolPart();
  const [period, setPeriod] = useState(null);
  const [f, setF] = useState({ level: '', class: '', q: '' });
  const [why, setWhy] = useState('');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const filters = [part, period && `year=${period.year}&term=${period.term}`, f.level && `level=${f.level}`, f.class && `class=${f.class}`, f.q && `q=${encodeURIComponent(f.q)}`];
  const q = qs(...filters);
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/progress/watch${q}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [q, part]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['academic', 'rollcall'], load);
  const rows = (d?.students || []).filter((s) => !why || s.why.some((w) => w.kind === why));
  const { can } = useAuth();
  const plans = can('support');
  // "Start a plan" fills the reasons from what this page found.
  const startLink = (s) => `/support/new?student=${s.id}&why=${[...new Set(s.why.map((w) => (w.kind === 'attendance' || w.kind === 'absent' ? 'attendance' : w.kind === 'discipline' ? 'behaviour' : 'marks')))].join(',')}`;
  return (
    <>
      <PageHead title="Students to watch" sub={d ? `Pupils who need help now${d.mineOnly ? ', in the classes you teach' : ''}. From the marks sent by the teachers and the roll call of term ${d.period.term} ${d.period.year}.` : 'Pupils who need help now.'}>
        <PeriodPicker period={d?.period} onChange={(p) => { setD(null); setPeriod(p); }} />
      </PageHead>
      <div className="toolbar">
        {d && d.levels.length > 1 && <select aria-label="Class level" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value, class: '' })}><option value="">All levels</option>{d.levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select>}
        {d && <select aria-label="Class" value={f.class} onChange={(e) => setF({ ...f, class: e.target.value })}><option value="">All classes</option>{d.classes.filter((c) => !f.level || c.level === f.level).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}
        <input aria-label="Search" placeholder="Search a pupil" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <ExcelButton href={`/api/progress/watch/export.xlsx${q}`} />
      </div>
      {d && <div className="seg" style={{ marginBottom: 8, flexWrap: 'wrap' }}>{REASONS.map(([k, t]) => <button key={k} type="button" className={why === k ? 'on' : ''} onClick={() => setWhy(k)}>{t} ({k ? d.counts[k] : d.counts.all})</button>)}</div>}
      {d && <p className="small muted" style={{ margin: '0 0 8px' }}>A pupil is here when: the average is below {d.rules.low}%, two or more subjects are below {d.rules.low}%, the average fell {d.rules.fall} points or more from the term before,
        present at less than {d.rules.attendance}% of roll calls, absent {d.rules.absent} times or more without permission, or {d.rules.cases} discipline cases (or one serious) in the term. {d.papers.waiting ? `${d.papers.waiting} exam paper${d.papers.waiting > 1 ? 's' : ''} not yet released ${d.papers.waiting > 1 ? 'are' : 'is'} counted.` : ''}</p>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !rows.length ? (
          <Empty icon="check" title={d.papers.counted || d.pupils ? 'No pupil to watch here' : 'No marks and no roll call yet'} steps={d.papers.counted ? undefined : ['Teachers send the marks of their exam papers.', 'Class teachers take the roll call each day.', 'Pupils who need help then show here.']} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Pupil</th><th>Class</th><th className="n">Average</th><th className="n">Term before</th><th className="n">Attendance</th><th>Why</th>{plans && <th>Support plan</th>}</tr></thead>
            <tbody>{rows.map((s) => (
              <tr key={s.id}><td className="stick"><b>{s.name}</b><div className="small muted">{s.admissionNo}</div></td><td className="nowrap">{s.class}</td>
                <td className="n"><b style={{ color: s.avg != null && s.avg < d.rules.low ? 'var(--bad)' : undefined }}>{pct(s.avg)}</b></td><td className="n">{pct(s.before)}</td>
                <td className="n">{pct(s.attendance)}{s.absent ? <div className="small muted">{s.absent} absent</div> : null}</td>
                <td><div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{s.why.map((w) => <span key={w.kind} className={`pill ${REASON_TONE[w.kind]}`}>{w.text}</span>)}</div></td>
                {plans && <td className="nowrap">{s.planId ? <Link to={`/support/${s.planId}`}>Open the plan</Link> : can('support', 'f') ? <Link to={startLink(s)}>Start a plan</Link> : <span className="muted">None</span>}</td>}</tr>
            ))}</tbody></table>{d.students.length >= 1000 && <p className="small muted" style={{ padding: 8 }}>Showing the first 1000. Choose a class or use Excel.</p>}</div>
        )}
      </Panel>
    </>
  );
}
