// Academic progress (2026-11-24): the whole school's teaching from the start of the term, and each teacher's work.
// Academic Master / Mistress writes (tests for the whole school); Head Master, offices and HR look.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, Icon, Kpi, Loading, Modal, PageHead, Panel, useToast, fmtWhen } from './../components/ui';
import { Bar } from './MyTeaching';
import OwnTopics from '../components/owntopics';
import { PlanBar, PendingPlans } from '../components/plan';
import { ReportBar, reportUrl, useReportPeriod } from '../components/teachingreport';

const dayText = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '—');

function useSchoolParam() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `?school=${scope || schools[0]?.id || ''}` : '';
}

function TeacherDetail({ t, qs, period, onClose }) {
  const school = qs.replace(/^\?/, '').split('&').filter((x) => x.startsWith('school=')).join('&');
  const [x, setX] = useState(null);
  useEffect(() => { api.get(`/teaching/oversight/teacher/${t.id}${qs}`).then(setX).catch(() => setX({ error: true })); }, [t.id, qs]);
  return (
    <Modal title={`${t.name} — work in the term`} onClose={onClose} footer={<>
      <a className="btn" href={reportUrl(`teacher/${t.id}`, school, period, 'xlsx')} download><Icon name="excel" /> Excel report</a>
      <a className="btn" href={reportUrl(`teacher/${t.id}`, school, period, 'html')} target="_blank" rel="noreferrer"><Icon name="file" /> Print report</a>
      <button className="btn" onClick={onClose}>Close</button></>}>
      {!x ? <p className="muted">Loading…</p> : x.error ? <Empty>Could not open.</Empty> : (
        <>
          <h4 style={{ margin: '0 0 6px' }}>Syllabus by class</h4>
          <div className="tw"><table><thead><tr><th>Class</th><th>Subject</th><th>Done</th></tr></thead>
            <tbody>{x.assignments.map((a) => <tr key={a.className + a.subject}><td>{a.className}</td><td>{a.subject}</td><td><div className="row" style={{ gap: 8 }}><Bar pct={a.percent} /><span className="small">{a.topics ? `${a.topicsDone}/${a.topics}` : 'No syllabus'}</span></div></td></tr>)}</tbody></table></div>
          <h4 style={{ margin: '14px 0 6px' }}>Lessons written (latest first)</h4>
          {!x.lessons.length ? <Empty>No lesson written this term.</Empty> : (
            <div className="tw"><table><thead><tr><th>Day</th><th>Class</th><th>Subject</th><th>What</th><th>Topic / notes</th><th>Summary</th></tr></thead>
              <tbody>{x.lessons.map((l) => <tr key={l.id}><td>{dayText(l.day)}</td><td>{l.className}</td><td>{l.subject}</td><td>{l.kindLabel}{l.done ? ' · done' : ''}</td><td>{l.absentReason || l.topic || l.title || '—'}</td><td>{l.fileId ? <a className="linkbtn" href={`/api/teaching/files/${l.fileId}`} download>Download</a> : ''}</td></tr>)}</tbody></table></div>
          )}
        </>
      )}
    </Modal>
  );
}

function TestForm({ levels, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ kind: 'test', title: '', startDay: '', endDay: '', note: '', levels: [] });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const isExam = f.kind === 'exam';
  const picked = isExam ? levels : f.levels;
  const flip = (l) => set('levels', f.levels.includes(l) ? f.levels.filter((x) => x !== l) : [...f.levels, l]);
  const submit = async (e) => {
    e.preventDefault();
    try { await api.post('/teaching/tests', { ...f, levels: picked }); toast.success(isExam ? 'Exam decided for the whole school' : 'Test decided'); onSaved(); } catch (err) { toast.error(err.message); }
  };
  return (
    <Modal title="New test or exam" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="test-form">Save</button></>}>
      <form id="test-form" className="stack" onSubmit={submit}>
        <div className="seg">
          <button type="button" className={!isExam ? 'on' : ''} onClick={() => set('kind', 'test')}>Test (chosen classes)</button>
          <button type="button" className={isExam ? 'on' : ''} onClick={() => set('kind', 'exam')}>Exam (whole school)</button>
        </div>
        <label>Name<input required value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={isExam ? 'e.g. Mid Term Exam' : 'e.g. Monthly test 1'} /></label>
        <div className="row" style={{ gap: 10 }}>
          <label style={{ flex: 1 }}>Start date<input type="date" required value={f.startDay} onChange={(e) => set('startDay', e.target.value)} /></label>
          <label style={{ flex: 1 }}>End date<input type="date" required min={f.startDay} value={f.endDay} onChange={(e) => set('endDay', e.target.value)} /></label>
        </div>
        <div>
          <div className="small muted" style={{ marginBottom: 4 }}>{isExam ? 'Every class sits an exam.' : 'Classes that sit this test'}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {levels.map((l) => (
              <label key={l} className="pill" style={{ cursor: isExam ? 'default' : 'pointer', opacity: isExam ? 0.7 : 1 }}>
                <input type="checkbox" disabled={isExam} checked={picked.includes(l)} onChange={() => flip(l)} style={{ marginRight: 4 }} />{l}
              </label>
            ))}
          </div>
        </div>
        <label>Note for teachers<input value={f.note} onChange={(e) => set('note', e.target.value)} placeholder="optional" /></label>
        <p className="small muted" style={{ margin: 0 }}>After saving, write the timetable and invigilators in the Exam timetable page using the same name. They show here.</p>
      </form>
    </Modal>
  );
}

const range = (t) => (t.endDay && t.endDay !== t.day ? `${dayText(t.day)} to ${dayText(t.endDay)}` : dayText(t.day));

function TestDetail({ t, canWrite, onClose, onCancel }) {
  const byDate = t.timetable;
  return (
    <Modal title={`${t.kind === 'exam' ? 'Exam' : 'Test'}: ${t.title}`} onClose={onClose}
      footer={<>{canWrite && t.active && <button className="btn" onClick={onCancel}>Cancel this {t.kind}</button>}<button className="btn p" onClick={onClose}>Close</button></>}>
      <div className="stack">
        <p style={{ margin: 0 }}><b>{range(t)}</b>{!t.active && <span className="pill bad" style={{ marginLeft: 6 }}>Cancelled</span>}</p>
        <p style={{ margin: 0 }}>Classes: {t.kind === 'exam' ? 'Whole school' : t.levels.join(', ')}</p>
        {t.note && <p className="small muted" style={{ margin: 0 }}>{t.note}</p>}
        <h4 style={{ margin: '8px 0 2px' }}>Timetable and invigilators</h4>
        {!byDate.length ? <Empty>No timetable yet. Write it in the Exam timetable page with the name "{t.title}".</Empty> : (
          <div className="tw"><table><thead><tr><th>Day</th><th>Time</th><th>Class</th><th>Subject</th><th>Invigilators</th></tr></thead>
            <tbody>{byDate.map((l, i) => <tr key={i}><td>{dayText(l.date)}</td><td>{l.starts ? `${l.starts}${l.ends ? `–${l.ends}` : ''}` : '—'}</td><td>{l.level}</td><td>{l.subject}</td><td>{l.invigilators.join(', ') || '—'}</td></tr>)}</tbody></table></div>
        )}
        <h4 style={{ margin: '8px 0 2px' }}>Marks</h4>
        <p className="small" style={{ margin: 0 }}>{t.marks.papers ? `${t.marks.released} of ${t.marks.papers} papers released to report cards; ${t.marks.submitted} waiting for review.` : 'No exam paper opened for this name yet.'}</p>
        <p className="small muted" style={{ margin: 0 }}>Lessons written for it: {t.written}</p>
      </div>
    </Modal>
  );
}

function Tests({ qs }) {
  const [x, setX] = useState(null);
  const [add, setAdd] = useState(false);
  const [open, setOpen] = useState(null);
  const toast = useToast();
  const load = useCallback(() => api.get(`/teaching/tests${qs}`).then(setX).catch((e) => toast.error(e.message)), [qs, toast]);
  useEffect(() => { load(); }, [load]);
  useLive(['teaching', 'academic'], load);
  const cancel = async (t) => { try { await api.post(`/teaching/tests/${t.id}/cancel`); toast.success('Cancelled'); setOpen(null); load(); } catch (e) { toast.error(e.message); } };
  if (!x) return <Panel><Loading /></Panel>;
  const cur = open && x.tests.find((t) => t.id === open);
  return (
    <>
    <Panel title="Tests and exams" sub="A test is for chosen classes. An exam is for the whole school. Click one to open it." right={x.canWrite && <button className="btn p" onClick={() => setAdd(true)}><Icon name="plus" />New test or exam</button>}>
      {!x.tests.length ? <Empty>Nothing decided yet.</Empty> : (
        <div className="tw"><table><thead><tr><th>Dates</th><th>Name</th><th>Type</th><th>Classes</th><th>Timetable</th></tr></thead>
          <tbody>{x.tests.map((t) => <tr key={t.id} onClick={() => setOpen(t.id)} style={{ cursor: 'pointer' }}><td>{range(t)}</td><td>{t.title}{!t.active && <span className="pill bad" style={{ marginLeft: 6 }}>Cancelled</span>}</td><td>{t.kind === 'exam' ? 'Exam' : 'Test'}</td><td>{t.kind === 'exam' ? 'Whole school' : t.levels.join(', ')}</td><td>{t.timetable.length ? `${t.timetable.length} lines` : 'Not written'}</td></tr>)}</tbody></table></div>
      )}
    </Panel>
    {add && <TestForm levels={x.levels} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); load(); }} />}
    {cur && <TestDetail t={cur} canWrite={x.canWrite} onClose={() => setOpen(null)} onCancel={() => cancel(cur)} />}
    </>
  );
}

// ---------- Classes → one class → one subject (2026-11-29) ----------
// The Academic Master looks at one class at a time (P6, not P6 Blue and P6 Green), then at one subject of it.
// The streams appear only inside the subject page.
const byLevel = (list) => {
  const map = new Map();
  for (const c of list) {
    if (!map.has(c.level)) map.set(c.level, { level: c.level, rows: [] });
    map.get(c.level).rows.push(c);
  }
  return [...map.values()].sort((a, b) => a.level.localeCompare(b.level, undefined, { numeric: true }));
};
const avg = (xs) => { const v = xs.filter((x) => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
const Crumbs = ({ items }) => (
  <div className="row" style={{ gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
    {items.map((c, i) => (
      <span key={c.label} className="row" style={{ gap: 6 }}>
        {i > 0 && <span className="muted">›</span>}
        {c.onClick ? <button type="button" className="linkbtn" onClick={c.onClick}>{c.label}</button> : <b>{c.label}</b>}
      </span>
    ))}
  </div>
);

function SubjectPage({ level, subjectId, qs, onBack, onLevels }) {
  const [x, setX] = useState(null);
  const [stream, setStream] = useState('all');
  const [tick, setTick] = useState(0);
  const sep = qs ? '&' : '?';
  useEffect(() => {
    setX(null);
    api.get(`/teaching/oversight/class/${encodeURIComponent(level)}/subject/${subjectId}${qs}`).then(setX).catch((e) => setX({ error: e.message }));
  }, [level, subjectId, qs, sep, tick]);
  if (!x) return <Loading rows={6} columns={6} />;
  if (x.error) return <ErrorNote error={x.error} />;
  const shown = stream === 'all' ? x.lessons : x.lessons.filter((l) => l.classId === Number(stream));
  const name = (id) => x.streams.find((s) => s.classId === id)?.stream || '';
  return (
    <>
      <Crumbs items={[{ label: 'Classes', onClick: onLevels }, { label: level, onClick: onBack }, { label: x.subject }]} />
      <div className="tw"><table><thead><tr><th>Stream</th><th>Teacher</th><th>Syllabus done</th><th className="n">Lessons</th><th className="n">Absent</th><th className="n">Understanding</th><th>Last lesson</th></tr></thead>
        <tbody>{x.streams.map((s) => (
          <tr key={s.classId}><td><b>{s.stream}</b></td><td>{s.teacher || <span className="pill warn">No teacher</span>}</td>
            <td><div className="row" style={{ gap: 8 }}><Bar pct={s.percent} /><span className="small">{s.topics ? `${s.done}/${s.topics}` : 'No syllabus'}</span></div></td>
            <td className="n">{s.lessons}</td><td className="n">{s.absences}</td><td className="n">{s.understanding == null ? '—' : `${s.understanding}%`}</td><td>{dayText(s.last)}</td></tr>
        ))}</tbody></table></div>
      <h4 style={{ margin: '18px 0 6px' }}>Syllabus topics</h4>
      <PlanBar subjectId={subjectId} onChanged={() => setTick((n) => n + 1)} />
      {!x.topics.length ? (x.own?.length ? <><p className="small muted" style={{ marginTop: 0 }}>No syllabus is loaded for this subject. These topics come from the lessons the teachers wrote: main topic and sub topic.</p><OwnTopics own={x.own} streams={x.streams} /></> : <Empty>No syllabus is loaded for this subject yet. Topics will appear here as teachers write lessons with a main topic and a sub topic.</Empty>) : (
        <div className="tw"><table><thead><tr><th>No.</th><th>Topic</th>{x.streams.map((s) => <th key={s.classId}>{s.stream}</th>)}</tr></thead>
          <tbody>{x.topics.map((t) => <tr key={t.id}><td>{t.no || ''}</td><td>{t.text}</td>{x.streams.map((s) => <td key={s.classId}>{t.doneIn.includes(s.classId) ? <span className="pill ok">Done</span> : ''}</td>)}</tr>)}</tbody></table></div>
      )}
      <div className="row" style={{ justifyContent: 'space-between', margin: '18px 0 6px' }}>
        <h4 style={{ margin: 0 }}>Lessons written this term</h4>
        {x.streams.length > 1 && <div className="seg">{[['all', 'All'], ...x.streams.map((s) => [String(s.classId), s.stream])].map(([k, l]) => <button key={k} className={stream === k ? 'on' : ''} onClick={() => setStream(k)}>{l}</button>)}</div>}
      </div>
      {!shown.length ? <Empty>No lesson written yet.</Empty> : (
        <div className="tw"><table><thead><tr><th>Day</th><th>Stream</th><th>Teacher</th><th>What</th><th>Topic / notes</th><th className="n">Understood</th><th>Summary</th></tr></thead>
          <tbody>{shown.map((l) => <tr key={l.id}><td>{dayText(l.day)}</td><td>{name(l.classId)}</td><td>{l.teacher}</td><td>{l.kindLabel}{l.done ? ' · topic done' : ''}</td><td>{l.absentReason || l.topic || '—'}</td>
            <td className="n">{l.understanding == null ? '' : `${l.understanding}%`}</td><td>{l.fileId ? <a className="linkbtn" href={`/api/teaching/files/${l.fileId}`} download>Download</a> : ''}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

function ClassesView({ d, qs }) {
  const [level, setLevel] = useState(null);
  const [subject, setSubject] = useState(null);
  const levels = byLevel(d.classes);
  const back = () => { setSubject(null); };
  const home = () => { setSubject(null); setLevel(null); };
  if (level && subject != null) return <SubjectPage level={level} subjectId={subject} qs={qs} onBack={back} onLevels={home} />;
  if (level) {
    const L = levels.find((x) => x.level === level);
    const subjects = [...new Map((L?.rows || []).map((r) => [r.subjectId, r.subject])).entries()].map(([id, name]) => {
      const rows = L.rows.filter((r) => r.subjectId === id);
      return { id, name, teachers: [...new Set(rows.map((r) => r.teacher))], streams: rows.length, percent: avg(rows.map((r) => r.percent)), lessons: rows.reduce((a, r) => a + r.lessons, 0), last: rows.reduce((m, r) => (r.last && (!m || r.last > m) ? r.last : m), null) };
    });
    return (
      <>
        <Crumbs items={[{ label: 'Classes', onClick: home }, { label: level }]} />
        {!subjects.length ? <Empty>No subject has a teacher in this class yet.</Empty> : (
          <div className="tw"><table><thead><tr><th>Subject</th><th>Teacher</th><th>Syllabus done</th><th className="n">Lessons</th><th>Last lesson</th></tr></thead>
            <tbody>{subjects.map((s) => (
              <tr key={s.id} onClick={() => setSubject(s.id)} style={{ cursor: 'pointer' }}><td><b>{s.name}</b></td><td>{s.teachers.join(', ')}</td>
                <td><div className="row" style={{ gap: 8 }}><Bar pct={s.percent} /><span className="small">{s.percent == null ? '—' : `${s.percent}%`}</span></div></td>
                <td className="n">{s.lessons}</td><td>{dayText(s.last)}</td></tr>
            ))}</tbody></table></div>
        )}
      </>
    );
  }
  return !levels.length ? <Empty>No subject has a teacher yet.</Empty> : (
    <div className="tw"><table><thead><tr><th>Class</th><th className="n">Subjects</th><th>Syllabus done</th><th className="n">Lessons</th><th>Last lesson</th></tr></thead>
      <tbody>{levels.map((L) => {
        const pct = avg(L.rows.map((r) => r.percent));
        return (
          <tr key={L.level} onClick={() => setLevel(L.level)} style={{ cursor: 'pointer' }}><td><b>{L.level}</b></td><td className="n">{new Set(L.rows.map((r) => r.subjectId)).size}</td>
            <td><div className="row" style={{ gap: 8 }}><Bar pct={pct} /><span className="small">{pct == null ? '—' : `${pct}%`}</span></div></td>
            <td className="n">{L.rows.reduce((a, r) => a + r.lessons, 0)}</td><td>{dayText(L.rows.reduce((m, r) => (r.last && (!m || r.last > m) ? r.last : m), null))}</td></tr>
        );
      })}</tbody></table></div>
  );
}

function TeachersView({ d, qs }) {
  const [open, setOpen] = useState(null);
  const [period, setPeriod] = useReportPeriod(d.term.opensOn, d.term.closesOn);
  const school = qs.replace(/^\?/, '').split('&').filter((x) => x.startsWith('school=')).join('&');
  return (
    <>
      <Panel><ReportBar path="school" school={school} period={period} setPeriod={setPeriod} label="Teaching report (all teachers)" />
        <p className="small muted" style={{ margin: '4px 0 0' }}>Each teacher's own report: open the teacher below. The report uses these dates.</p></Panel>
      <Panel title="Teachers: work and conduct" sub="Lessons written against the timetable, absences, syllabus covered and duty weeks">
        {!d.teachers.length ? <Empty>No teacher has a subject yet.</Empty> : (
          <div className="tw"><table><thead><tr><th>Teacher</th><th className="n">Classes</th><th>Lessons written</th><th className="n">Absent</th><th>Syllabus</th><th className="n">Duty weeks</th><th>Last written</th><th>Follow up</th></tr></thead>
            <tbody>{d.teachers.map((t) => (
              <tr key={t.id} onClick={() => setOpen(t)} style={{ cursor: 'pointer' }}><td><b>{t.name}</b></td><td className="n">{t.classes}</td>
                <td><div className="row" style={{ gap: 8 }}><Bar pct={t.compliance} /><span className="small">{t.written}/{t.expected}</span></div></td>
                <td className="n" title={t.absentReasons.join('\n')}>{t.absent}</td>
                <td><div className="row" style={{ gap: 8 }}><Bar pct={t.coverage} /><span className="small">{t.topics ? `${t.topicsDone}/${t.topics}` : 'No syllabus'}</span></div></td>
                <td className="n">{t.dutyWeeks}</td><td>{t.lastWritten ? fmtWhen(t.lastWritten) : '—'}</td>
                <td>{t.flags.map((f) => <span key={f} className="pill warn" style={{ marginRight: 4 }}>{f}</span>)}</td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {open && <TeacherDetail t={open} qs={qs} period={period} onClose={() => setOpen(null)} />}
    </>
  );
}

export function ProgressView({ qs, tab }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/teaching/oversight${qs}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [qs]);
  useEffect(() => { load(); }, [load]);
  useLive(['teaching', 'academic', 'class'], load);
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading rows={6} columns={5} />;
  const T = d.totals;
  return (
    <>
      <p className="small muted" style={{ margin: '0 0 10px' }}>Term {d.term.term}, {d.term.year}{d.term.opensOn ? ` · ${dayText(d.term.opensOn)} to ${dayText(d.term.closesOn)}` : ' · the Head Master has not written the term dates yet (School calendar)'}.</p>
      {tab === 'classes' && (
        <div className="kpis">
          <Kpi tone={T.compliance == null ? '' : T.compliance >= 80 ? 'ok' : 'warn'} label="Lessons written" value={T.compliance == null ? '—' : `${T.compliance}%`} sub={`${T.written} of ${T.expected} on the timetable`} />
          <Kpi label="Syllabus covered" value={T.coverage == null ? '—' : `${T.coverage}%`} />
        </div>
      )}
      {tab === 'classes' ? <ClassesView d={d} qs={qs} /> : <TeachersView d={d} qs={qs} />}
    </>
  );
}

export default function AcademicProgress() {
  const base = useSchoolParam();
  const [tab, setTab] = useState('classes');
  const [years, setYears] = useState([]);
  const [bump, setBump] = useState(0);
  const [period, setPeriod] = useState(null);   // { year, term }: look at another year or term (2026-11-29)
  useEffect(() => { api.get(`/years${base}`).then((x) => setYears(x.years.map((y) => y.year))).catch(() => setYears([])); }, [base]);
  const qs = period ? `${base}${base ? '&' : '?'}year=${period.year}&term=${period.term}` : base;
  return (
    <>
      <PageHead title="Academic progress">
        {years.length > 0 && tab !== 'tests' && (
          <select aria-label="Year and term" value={period ? `${period.year}-${period.term}` : ''} onChange={(e) => setPeriod(e.target.value ? { year: Number(e.target.value.split('-')[0]), term: Number(e.target.value.split('-')[1]) } : null)}>
            <option value="">This term</option>
            {years.flatMap((y) => [1, 2].map((t) => <option key={`${y}-${t}`} value={`${y}-${t}`}>{y} · Term {t}</option>))}
          </select>
        )}
        <div className="seg">{[['classes', 'Classes'], ['teachers', 'Teachers'], ['tests', 'School tests']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      </PageHead>
      {tab !== 'tests' && <PendingPlans onChanged={() => setBump((n) => n + 1)} />}
      {tab === 'tests' ? <Tests qs={base} /> : <ProgressView key={bump} qs={qs} tab={tab} />}
    </>
  );
}
