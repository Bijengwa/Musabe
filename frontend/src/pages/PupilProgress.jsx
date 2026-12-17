// Pupil progress (2026-12-08): each pupil's marks through the year, for the subject teacher and the school leaders.
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, ExcelButton, Kpi, Loading, PageHead, Panel } from '../components/ui';

const pct = (v) => (v == null ? '—' : `${v}%`);
const TONE = { low: 'bad', weak: 'warn', fall: 'warn', rise: 'ok' };

function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}
const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };

function useData(path, part) {
  const [state, setState] = useState({ path: '', d: null, error: '' });
  const load = useCallback(() => {
    if (part === 'school=') return;
    api.get(path).then((d) => setState({ path, d, error: '' })).catch((e) => setState({ path, d: null, error: e.message }));
  }, [path, part]);
  useEffect(() => { load(); }, [load]);
  useLive(['academic'], load);
  return { d: state.d, error: state.error, busy: state.path !== path };
}

const Change = ({ v }) => (v == null ? '' : <span style={{ color: v <= -10 ? 'var(--bad)' : v >= 10 ? 'var(--ok)' : 'var(--muted)', whiteSpace: 'nowrap' }}>{v > 0 ? `▲ ${v}` : v < 0 ? `▼ ${Math.abs(v)}` : '0'}</span>);
const Mark = ({ v, low }) => <span style={{ color: v != null && v < low ? 'var(--bad)' : undefined }}>{v ?? '—'}</span>;
const Flags = ({ list }) => list.map((f) => <span key={f.kind} className={`pill ${TONE[f.kind]}`} style={{ marginRight: 4 }}>{f.text}</span>);

// A small line of one pupil's marks, exam by exam.
function Spark({ values, low }) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return null;
  const x = (i) => 2 + (i * 76) / (v.length - 1);
  const y = (n) => 22 - (n / 100) * 20;
  return (
    <svg width="80" height="24" role="img" aria-label={`Marks: ${v.join(', ')}`}>
      <line x1="2" x2="78" y1={y(low)} y2={y(low)} stroke="var(--line)" strokeDasharray="3 3" />
      <polyline fill="none" stroke="var(--primary)" strokeWidth="1.5" points={v.map((n, i) => `${x(i)},${y(n)}`).join(' ')} />
      <circle cx={x(v.length - 1)} cy={y(v[v.length - 1])} r="2.5" fill={v[v.length - 1] < low ? 'var(--bad)' : 'var(--primary)'} />
    </svg>
  );
}

function List() {
  const part = useSchoolPart();
  const [sp, setSp] = useSearchParams();
  const set = (patch) => setSp((old) => { const n = new URLSearchParams(old); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const [find, setFind] = useState(sp.get('q') || '');
  const [only, setOnly] = useState(false);
  const query = qs(part, ...['year', 'class', 'subject'].map((k) => sp.get(k) && `${k}=${sp.get(k)}`));
  const { d, error, busy } = useData(`/pupil-progress${query}`, part);
  const main = d?.exams.filter((e) => !e.weekly) || [];
  const weekly = d?.exams.some((e) => e.weekly);
  const all = d?.pupils || [];
  const shown = all.filter((p) => (!find || `${p.name} ${p.admissionNo}`.toLowerCase().includes(find.toLowerCase())) && (!only || p.flags.some((f) => f.kind !== 'rise')));
  const withMarks = all.filter((p) => p.avg != null);
  const classAvg = withMarks.length ? Math.round((withMarks.reduce((a, p) => a + p.avg, 0) / withMarks.length) * 10) / 10 : null;
  const exportQs = d ? qs(part, `year=${d.year}`, d.classId && `class=${d.classId}`, d.subjectId && `subject=${d.subjectId}`) : '';
  return (
    <>
      <PageHead title="Pupil progress" sub="Every pupil through the year: each exam, the weekly tests, the change and who needs help. Click a name for the pupil's own page.">
        {d?.classId && <ExcelButton href={`/api/pupil-progress/export.xlsx${exportQs}`} />}
      </PageHead>
      {d && (
        <div className="filters">
          <select aria-label="Year" style={{ width: 100, flex: 'none' }} value={d.year} onChange={(e) => set({ year: e.target.value, class: '', subject: '' })}>{d.years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
          <select aria-label="Class" style={{ width: 150, flex: 'none' }} value={d.classId || ''} onChange={(e) => set({ class: e.target.value, subject: '' })}>{d.classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <select aria-label="Subject" style={{ width: 220, flex: 'none' }} value={d.subjectId || ''} onChange={(e) => set({ subject: e.target.value })}><option value="">All subjects</option>{d.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <input type="search" placeholder="Find a pupil" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a pupil" />
          <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only those who need help</label>
        </div>
      )}
      <ErrorNote error={error} />
      {d && <div className="kpis"><Kpi label="Pupils" value={all.length} /><Kpi label="Class average" value={pct(classAvg)} />
        <Kpi tone="warn" label="Need help" value={all.filter((p) => p.flags.some((f) => f.kind !== 'rise')).length} sub={`below ${d.low}% or falling`} />
        <Kpi tone="ok" label="Rising" value={all.filter((p) => p.flags.some((f) => f.kind === 'rise')).length} sub="up 10 points or more" /></div>}
      <Panel flush>
        {!d || busy ? (error ? null : <Loading />) : !d.classes.length ? <Empty icon="users" title="No classes with marks yet" /> : !shown.length ? <Empty icon="users" title="No pupils to show" /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="n">Pos.</th><th className="stick">Pupil</th>
            {main.map((e) => <th key={e.key} className="n">{e.name}<div className="small muted">Term {e.term}</div></th>)}
            {weekly && <th className="n">Weekly tests</th>}<th className="n">Year average</th><th className="n">Change</th><th>Through the year</th><th>To note</th></tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={p.id}><td className="n">{p.position || ''}</td>
                <td className="stick"><Link to={`/pupils/${p.id}?year=${d.year}`}><b>{p.name}</b></Link><div className="small muted">{p.admissionNo}{p.left ? ' · finished school' : ''}</div></td>
                {main.map((e) => <td key={e.key} className="n"><Mark v={p.scores[e.key]} low={d.low} /></td>)}
                {weekly && <td className="n"><Mark v={p.weekly} low={d.low} /></td>}
                <td className="n"><b>{pct(p.avg)}</b>{p.grade && <span className="muted"> {p.grade}</span>}</td>
                <td className="n"><Change v={p.change} /></td>
                <td><Spark values={d.exams.map((e) => p.scores[e.key])} low={d.low} /></td>
                <td><Flags list={p.flags} /></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </>
  );
}

// The pupil's line (and the class average) over every exam and test of the year.
function YearChart({ exams, low }) {
  const list = exams.filter((e) => e.mark != null);
  if (list.length < 2) return <p className="muted">Not enough marks yet to draw the year.</p>;
  const W = 900; const H = 250; const L = 34; const B = 36;
  const x = (i) => L + 8 + (i * (W - L - 20)) / (list.length - 1);
  const y = (n) => 10 + (H - B - 10) * (1 - n / 100);
  const line = (key) => list.map((e, i) => (e[key] == null ? null : `${x(i)},${y(e[key])}`)).filter(Boolean).join(' ');
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Marks through the year">
        {[0, 25, 50, 75, 100].map((n) => <g key={n}><line x1={L} x2={W - 6} y1={y(n)} y2={y(n)} stroke="var(--line)" /><text x={L - 6} y={y(n) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{n}</text></g>)}
        <line x1={L} x2={W - 6} y1={y(low)} y2={y(low)} stroke="var(--bad)" strokeDasharray="5 4" opacity="0.6" />
        <polyline fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 4" points={line('classAverage')} />
        <polyline fill="none" stroke="var(--primary)" strokeWidth="2.5" points={line('mark')} />
        {list.map((e, i) => (
          <g key={e.key}>
            <circle cx={x(i)} cy={y(e.mark)} r={e.weekly ? 2.5 : 5} fill={e.mark < low ? 'var(--bad)' : 'var(--primary)'}><title>{`${e.name}: ${e.mark}% (class ${e.classAverage}%)`}</title></circle>
            {!e.weekly && <text x={x(i)} y={H - (list.filter((m, j) => j < i && !m.weekly).length % 2 ? 4 : 18)} textAnchor={i === 0 ? 'start' : i === list.length - 1 ? 'end' : 'middle'} fontSize="11" fill="var(--muted)">{e.name.replace(/ Examination$/, '')}</text>}
            {!e.weekly && <text x={x(i)} y={y(e.mark) - 10} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text)">{e.mark}</text>}
          </g>
        ))}
      </svg>
      <p className="small muted" style={{ margin: 0 }}>Green line: this pupil. Grey dashed line: the class average. Big points: school exams. Small points: weekly tests. Red dashed line: {low}%.</p>
    </>
  );
}

// One exam of the pupil: choose it, then open a subject to see each topic of the paper.
function OneExam({ id, part, year, exams, low }) {
  const list = [...exams].filter((e) => e.mark != null).reverse();
  const [pick, setPick] = useState('');
  const [open, setOpen] = useState(null);
  const key = list.some((e) => e.key === pick) ? pick : (list.find((e) => !e.weekly) || list[0])?.key;
  const { d, error, busy } = useData(`/pupil-progress/${id}/exam${qs(part, `year=${year}`, `exam=${encodeURIComponent(key || '')}`)}`, key ? part : 'school=');
  if (!list.length) return null;
  const option = (e) => <option key={e.key} value={e.key}>{e.name} · Term {e.term} · {e.mark}%</option>;
  return (
    <Panel title="One exam" sub="Choose an exam or test, then press a subject to see its topics." flush
      right={<select aria-label="Exam or test" value={key} onChange={(e) => { setPick(e.target.value); setOpen(null); }} style={{ width: 'auto', maxWidth: '100%' }}>
        <optgroup label="School exams">{list.filter((e) => !e.weekly).map(option)}</optgroup>
        {list.some((e) => e.weekly) && <optgroup label="Weekly tests">{list.filter((e) => e.weekly).map(option)}</optgroup>}
      </select>}>
      <ErrorNote error={error} />
      {!d || busy ? (error ? null : <Loading />) : (
        <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Subject</th><th className="n">Mark</th><th>Grade</th><th className="n">Class average</th><th className="n">Position</th><th>Weak topics</th></tr></thead>
          <tbody>{d.subjects.map((s) => {
            const weak = s.topics.filter((t) => t.mark != null && t.mark < low);
            const on = open === s.paperId;
            return (
              <Fragment key={s.paperId}>
                <tr>
                  <td className="stick"><button className="linkbtn" aria-expanded={on} onClick={() => setOpen(on ? null : s.paperId)}><b>{s.subject}</b></button></td>
                  <td className="n">{s.absent ? <span className="pill warn">Absent</span> : <b><Mark v={s.mark} low={low} /></b>}</td>
                  <td>{s.grade || ''}</td><td className="n muted">{s.classAverage ?? '—'}</td><td className="n">{s.position ? `${s.position} of ${s.of}` : '—'}</td>
                  <td className="small">{!s.topics.length ? <span className="muted">No topics on this paper</span> : weak.length ? weak.map((t) => `${t.topic} (${t.mark}%)`).join(', ') : <span className="muted">None</span>}</td>
                </tr>
                {on && (
                  <tr><td colSpan={6} style={{ background: 'var(--soft)' }}>
                    {!s.topics.length ? <span className="small muted">The questions of this paper have no topics. Topics are written with the questions, before the marks are typed.</span> : (
                      <table style={{ maxWidth: 640 }}><thead><tr><th>Topic</th><th className="n">Marks</th><th className="n">%</th><th className="n">Class %</th></tr></thead>
                        <tbody>{s.topics.map((t) => <tr key={t.topic}><td>{t.topic}</td><td className="n">{t.outOf ? `${t.got} / ${t.outOf}` : '—'}</td><td className="n"><b><Mark v={t.mark} low={low} /></b></td><td className="n muted">{t.classAverage ?? '—'}</td></tr>)}</tbody></table>
                    )}
                  </td></tr>
                )}
              </Fragment>
            );
          })}</tbody></table></div>
      )}
    </Panel>
  );
}

function One() {
  const { id } = useParams();
  const part = useSchoolPart();
  const [sp, setSp] = useSearchParams();
  const { d, error, busy } = useData(`/pupil-progress/${id}${qs(part, sp.get('year') && `year=${sp.get('year')}`)}`, part);
  if (error) return <ErrorNote error={error} />;
  if (!d || busy) return <Loading />;
  const main = d.exams.filter((e) => !e.weekly);
  const weekly = d.exams.filter((e) => e.weekly);
  const p = d.pupil;
  return (
    <>
      <PageHead title={p.name} sub={<>{p.admissionNo} · {p.classThen} in {d.year}{p.classNow && p.classNow !== p.classThen ? ` · now in ${p.classNow}` : ''}{p.note ? ` · ${p.note}` : ''} · <Link to={`/pupils?year=${d.year}`}>All pupils</Link></>}>
        <select aria-label="Year" value={d.year} onChange={(e) => setSp({ year: e.target.value }, { replace: true })}>{d.years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
      </PageHead>
      {d.ownSubjectsOnly && <p className="small muted">You see only the subjects you teach.</p>}
      <div className="kpis"><Kpi label="Year average" value={pct(d.avg)} sub={d.grade ? `Grade ${d.grade}` : ''} /><Kpi label="Position" value={d.position ? `${d.position} of ${d.of}` : '—'} />
        <Kpi tone={d.change <= -10 ? 'warn' : d.change >= 10 ? 'ok' : ''} label="Change, last exam" value={d.change == null ? '—' : `${d.change > 0 ? '+' : ''}${d.change}`} sub="points" /><Kpi label="Weekly tests" value={pct(d.weekly)} /></div>
      {d.flags.length > 0 && <p><Flags list={d.flags} /></p>}
      <Panel title="Topics to work on" sub={`Below ${d.low}% the last time the topic was examined`} flush>
        {!d.weakTopics.length ? <Empty icon="book" title="No weak topics found" /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Subject</th><th>Topic</th><th className="n">Last mark %</th><th className="n">Class %</th><th className="n">First time %</th><th>Last examined in</th></tr></thead>
            <tbody>{d.weakTopics.map((t) => (
              <tr key={`${t.subjectId}-${t.topic}`}><td className="stick"><b>{t.subject}</b></td><td>{t.topic}</td><td className="n"><b><Mark v={t.mark} low={d.low} /></b></td><td className="n muted">{t.classAverage}</td>
                <td className="n">{t.times > 1 ? <Mark v={t.first} low={d.low} /> : '—'}</td><td className="small muted">{t.exam}</td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      <OneExam id={id} part={part} year={d.year} exams={d.exams} low={d.low} />
      <Panel title="Through the year"><YearChart exams={d.exams} low={d.low} /></Panel>
      <Panel title="Subject by subject" sub="Marks in %" flush>
        {!d.subjects.length ? <Empty icon="book" title={`No marks in ${d.year}`} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Subject</th>{main.map((e) => <th key={e.key} className="n">{e.name}</th>)}{weekly.length > 0 && <th className="n">Weekly tests</th>}<th className="n">Year average</th><th className="n">Class average</th><th className="n">Change</th><th>Through the year</th></tr></thead>
            <tbody>{d.subjects.map((s) => (
              <tr key={s.id}><td className="stick"><b>{s.name}</b></td>{main.map((e) => <td key={e.key} className="n"><Mark v={s.scores[e.key]} low={d.low} /></td>)}
                {weekly.length > 0 && <td className="n"><Mark v={s.weekly} low={d.low} /></td>}
                <td className="n"><b><Mark v={s.avg} low={d.low} /></b>{s.grade && <span className="muted"> {s.grade}</span>}</td><td className="n muted">{s.classAverage ?? '—'}</td><td className="n"><Change v={s.change} /></td>
                <td><Spark values={d.exams.map((e) => s.scores[e.key])} low={d.low} /></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      <Panel title="Every exam and test" flush>
        <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Exam or test</th><th>Date</th><th className="n">Mark</th><th className="n">Class average</th><th className="n">Position</th></tr></thead>
          <tbody>{[...d.exams].reverse().map((e) => (
            <tr key={e.key}><td className="stick">{e.name}</td><td className="small muted">{e.day || ''}</td><td className="n"><b><Mark v={e.mark} low={d.low} /></b></td><td className="n muted">{e.classAverage ?? '—'}</td><td className="n">{e.position ? `${e.position} of ${e.of}` : '—'}</td></tr>
          ))}</tbody></table></div>
      </Panel>
    </>
  );
}

export default function PupilProgress() {
  return (
    <Routes>
      <Route index element={<List />} />
      <Route path=":id" element={<One />} />
    </Routes>
  );
}
