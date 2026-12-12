// Exam sets & marks (2026-12-09). An exam of a term for many classes: the Academic Master names it and chooses the
// classes; a paper is made for each subject with its teacher. The board shows where every paper is; a teacher sees
// only his or her papers and opens them to set the questions and type the marks. The Head Master releases every checked
// paper at once. Results sheet per class (print, Excel). API: backend/src/routes/exam-sets.js.
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import MarksEntry from './academic/MarksEntry';
import { Btn, Empty, ErrorNote, Icon, Kpi, Modal, PageHead, Panel, SkeletonTable, useConfirm, useToast } from '../components/ui';

const STAGE = {
  new: ['Not started', ''], typing: ['Typing marks', 'info'], sent: ['Sent: to check', 'warn'], returned: ['Sent back', 'bad'],
  checked: ['Checked: to release', 'warn'], released: ['Released', 'ok'],
};
const ORDER = ['new', 'typing', 'returned', 'sent', 'checked', 'released'];
const nowTerm = () => { const d = new Date(); return { year: d.getFullYear(), term: d.getMonth() >= 6 ? 2 : 1 }; };
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

function useSchool() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? String(scope || schools[0]?.id || '') : String(user.school?.id || '');
}
const Stages = ({ stages }) => (
  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
    {ORDER.filter((k) => stages[k]).map((k) => <span key={k} className={`pill sm ${STAGE[k][1]}`}>{stages[k]} {STAGE[k][0].toLowerCase()}</span>)}
  </div>
);

export default function ExamSets() {
  const [params, setParams] = useSearchParams();
  const setId = params.get('set');
  const classId = params.get('class');
  const open = (p) => setParams(p, { replace: false });
  return (
    <>
      <PageHead title="Exam sets & marks" sub="An exam for many classes at once: every subject paper, where its marks are, and the results sheet of each class." />
      {setId && classId ? <Results setId={setId} classId={classId} onBack={() => open({ set: setId })} />
        : setId ? <Board setId={setId} onBack={() => open({})} onResults={(c) => open({ set: setId, class: String(c) })} />
          : <SetList onOpen={(id) => open({ set: String(id) })} />}
    </>
  );
}

function SetList({ onOpen }) {
  const school = useSchool();
  const [pick, setPick] = useState(nowTerm);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [making, setMaking] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const key = `${school}|${pick.year}|${pick.term}`;
  const load = useCallback(() => (school ? api.get(`/exam-sets?school=${school}&year=${pick.year}&term=${pick.term}`)
    .then((x) => { setD({ ...x, key }); setError(''); }).catch((e) => setError(e.message)) : Promise.resolve()), [school, pick.year, pick.term, key]);
  useEffect(() => { load(); }, [load]);
  useLive(['examset', 'academic'], load);
  const data = d?.key === key ? d : null;
  return (
    <>
      <div className="filters">
        <select aria-label="Term" value={pick.term} onChange={(e) => setPick((p) => ({ ...p, term: Number(e.target.value) }))}><option value="1">Term 1</option><option value="2">Term 2</option></select>
        <input aria-label="Year" type="number" min="2000" max="2100" value={pick.year} style={{ width: 96 }} onChange={(e) => setPick((p) => ({ ...p, year: Number(e.target.value) || nowTerm().year }))} />
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => setWeekly(true)}>Weekly tests</button>
        {data?.canMake && <button className="btn p" onClick={() => setMaking(true)}><Icon name="plus" /> New exam</button>}
      </div>
      <ErrorNote error={error} />
      <Panel flush>
        {!data ? <SkeletonTable rows={4} columns={5} /> : !data.sets.length ? (
          <Empty title={`No exams in term ${pick.term} ${pick.year}`} steps={data.canMake
            ? ['Press New exam, write its name (for example Terminal Exam) and choose the classes.', 'A paper is made for every subject, with its teacher.', 'Teachers type the marks; you check them; the Head Master releases them.']
            : ['The Academic Master makes the exams of the term.', 'Your papers then show here; open one to type the marks.']} />
        ) : (
          <div className="tw">
            <table>
              <thead><tr><th>Exam</th><th>Days</th><th className="r">Classes</th><th className="r">Papers</th><th>Where the papers are</th><th /></tr></thead>
              <tbody>{data.sets.map((s) => (
                <tr key={s.id}>
                  <td><button className="linkbtn" onClick={() => onOpen(s.id)}><b>{s.name}</b></button>{s.status === 'closed' && <span className="pill sm" style={{ marginLeft: 6 }}>closed</span>}</td>
                  <td>{s.startsOn ? `${fmtDay(s.startsOn)}${s.endsOn && s.endsOn !== s.startsOn ? ` – ${fmtDay(s.endsOn)}` : ''}` : <span className="muted">—</span>}</td>
                  <td className="r">{s.classes}</td><td className="r">{s.papers}</td>
                  <td><Stages stages={s.stages} /></td>
                  <td><button className="btn sm" onClick={() => onOpen(s.id)}>Open</button></td>
                </tr>))}</tbody>
            </table>
          </div>)}
      </Panel>
      {weekly && school && <WeeklyTests school={school} year={pick.year} onClose={() => setWeekly(false)} onOpen={(id) => { setWeekly(false); onOpen(id); }} />}
      {making && data && <NewExam school={school} pick={pick} data={data} onClose={() => setMaking(false)} onMade={(id) => { setMaking(false); onOpen(id); }} />}
    </>
  );
}

// The candidate classes sit a test every week (for example P4, P7, F2, F4 from June). The system opens the exam set of
// each week by itself, with a paper for every subject and its teacher.
function WeeklyTests({ school, year, onClose, onOpen }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/exam-sets/weekly?school=${school}&year=${year}`).then((x) => {
    setD(x); setError('');
    setF((old) => old || (x.plan ? { levels: x.plan.levels, weekday: x.plan.weekday, startsOn: x.plan.startsOn, endsOn: x.plan.endsOn, active: x.plan.active }
      : { levels: x.levels.filter((l) => ['P4', 'P7', 'F2', 'F4'].includes(l)), weekday: 5, startsOn: `${year}-06-01`, endsOn: `${year}-11-30`, active: true }));
  }).catch((e) => setError(e.message)), [school, year]);
  useEffect(() => { load(); }, [load]);
  useLive(['examset'], load);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api.put('/exam-sets/weekly', { schoolId: Number(school), year, ...f });
      toast.success(r.madeThisWeek ? 'Saved. The test of this week is open.' : 'Saved. Each week its test opens by itself.');
      await load();
    } catch (x) { setError(x.message); }
    setBusy(false);
  };
  const toggle = (l) => setF((x) => ({ ...x, levels: x.levels.includes(l) ? x.levels.filter((y) => y !== l) : [...x.levels, l] }));
  return (
    <Modal wide title={`Weekly tests ${year}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Close</button>
      {d?.canMake && f && <Btn className="p" busy={busy} type="submit" form="weekly-form" disabled={!f.levels.length}>Save</Btn>}</>}>
      <ErrorNote error={error} />
      {!d || !f ? <SkeletonTable rows={3} columns={3} /> : (
        <div className="stack">
          <p className="muted small" style={{ margin: 0 }}>Every week the system opens an exam for these classes, with a paper for each subject and its teacher. Teachers set the questions and type the marks; the Head Master releases them.</p>
          <form id="weekly-form" className="stack" onSubmit={save}>
            <fieldset disabled={!d.canMake} style={{ border: 0, padding: 0, margin: 0 }} className="stack">
              <div className="fg"><span className="small" style={{ fontWeight: 600 }}>Classes that sit the test</span>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {d.levels.map((l) => <label key={l} className="checkline" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }}><input type="checkbox" checked={f.levels.includes(l)} onChange={() => toggle(l)} />{l}</label>)}
                </div></div>
              <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                <div className="fg"><label htmlFor="wk-day">Day of the test</label>
                  <select id="wk-day" value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })}>{d.weekdays.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</select></div>
                <div className="fg"><label htmlFor="wk-from">From</label><input id="wk-from" type="date" required value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></div>
                <div className="fg"><label htmlFor="wk-to">To</label><input id="wk-to" type="date" required value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></div>
              </div>
              <label className="checkline"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Weekly tests are on</label>
            </fieldset>
            {!d.canMake && <p className="muted small">The Academic Master or the Head Master sets the weekly tests.</p>}
          </form>
          <h4 style={{ margin: '8px 0 0' }}>Tests made</h4>
          {!d.weeks.length ? <Empty title="No weekly test yet" steps={['The first one opens in the week of the first day above.']} /> : (
            <div className="tw"><table>
              <thead><tr><th>Test</th><th>Day</th><th>Term</th><th /></tr></thead>
              <tbody>{d.weeks.map((w) => <tr key={w.id}><td>{w.name}</td><td>{fmtDay(w.startsOn)}</td><td>{w.term}</td><td><button className="btn sm" onClick={() => onOpen(w.id)}>Open</button></td></tr>)}</tbody>
            </table></div>)}
        </div>)}
    </Modal>
  );
}

function ClassPicker({ classes, chosen, setChosen, taken = [] }) {
  const levels = [...new Set(classes.map((c) => c.level))];
  const toggle = (ids, on) => setChosen((x) => { const s = new Set(x); ids.forEach((id) => (on ? s.add(id) : s.delete(id))); return [...s]; });
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn sm" onClick={() => setChosen(classes.filter((c) => !taken.includes(c.id)).map((c) => c.id))}>All classes</button>
        <button type="button" className="btn sm" onClick={() => setChosen([])}>None</button>
      </div>
      {levels.map((l) => {
        const list = classes.filter((c) => c.level === l && !taken.includes(c.id));
        if (!list.length) return null;
        return (
          <div key={l} className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="checkline" style={{ minWidth: 70 }}><input type="checkbox" checked={list.every((c) => chosen.includes(c.id))} onChange={(e) => toggle(list.map((c) => c.id), e.target.checked)} /><b>{l}</b></label>
            {list.map((c) => <label key={c.id} className="checkline" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }}><input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => toggle([c.id], e.target.checked)} />{c.label}</label>)}
          </div>);
      })}
    </div>
  );
}

function NewExam({ school, pick, data, onClose, onMade }) {
  const toast = useToast();
  const [f, setF] = useState({ name: data.timetableExams[0] || '', startsOn: '', endsOn: '' });
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api.post('/exam-sets', { schoolId: Number(school), year: pick.year, term: pick.term, ...f, classIds: chosen });
      toast.success(`${r.made} papers made${r.empty.length ? `. No subjects yet: ${r.empty.join(', ')}` : ''}`);
      onMade(r.id);
    } catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <Modal wide title={`New exam: term ${pick.term} ${pick.year}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <Btn className="p" busy={busy} type="submit" form="new-exam" disabled={!chosen.length}>Make the papers ({chosen.length} classes)</Btn></>}>
      <form id="new-exam" className="stack" onSubmit={save}>
        <ErrorNote error={error} />
        <div className="fg">
          <label htmlFor="ex-name">Name of the exam</label>
          <input id="ex-name" list="ex-names" required minLength={3} maxLength={80} value={f.name} placeholder="Terminal Exam" onChange={(e) => setF({ ...f, name: e.target.value })} />
          <datalist id="ex-names">{data.timetableExams.map((t) => <option key={t} value={t} />)}</datalist>
          {data.timetableExams.length > 0 && <span className="muted small">Same name as an exam timetable: each class gets only the subjects in that timetable.</span>}
        </div>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="fg"><label htmlFor="ex-from">First day (optional)</label><input id="ex-from" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></div>
          <div className="fg"><label htmlFor="ex-to">Last day (optional)</label><input id="ex-to" type="date" value={f.endsOn} min={f.startsOn || undefined} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></div>
        </div>
        <div className="fg"><label>Classes that sit the exam</label>
          {data.classes.length ? <ClassPicker classes={data.classes} chosen={chosen} setChosen={setChosen} /> : <span className="muted">No classes in this school yet.</span>}
        </div>
        <p className="muted small" style={{ margin: 0 }}>Each paper starts out of 100 as one question. The subject teacher can set the questions before typing the marks.</p>
      </form>
    </Modal>
  );
}

function Board({ setId, onBack, onResults }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [paper, setPaper] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => api.get(`/exam-sets/${setId}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [setId]);
  useEffect(() => { load(); }, [load]);
  useLive(['examset', 'academic'], load);
  if (error && !d) return <><button className="btn" onClick={onBack}>← All exams</button><ErrorNote error={error} /></>;
  if (!d) return <SkeletonTable rows={6} columns={6} />;
  const s = d.set;
  const checked = d.stages.checked || 0;
  const release = async () => {
    if (!(await confirm({ title: 'Release the checked papers?', body: `${checked} checked paper${checked === 1 ? '' : 's'} of ${s.name} will be released. Each parent gets one notice. Released marks cannot be changed.`, ok: 'Release' }))) return;
    setBusy('rel');
    try { const r = await api.post(`/exam-sets/${s.id}/release`); toast.success(`${r.released} papers released; ${r.told} parents told.`); load(); } catch (e) { toast.error(e.message); }
    setBusy('');
  };
  const close = async () => {
    if (!(await confirm({ title: 'Close this exam?', body: 'No more classes can be added. Marks can still be typed, checked and released.', ok: 'Close the exam' }))) return;
    try { await api.post(`/exam-sets/${s.id}/close`); load(); } catch (e) { toast.error(e.message); }
  };
  const total = Object.values(d.stages).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="filters">
        <button className="btn" onClick={onBack}>← All exams</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>{s.name} · term {s.term} {s.year}{s.status === 'closed' && <span className="pill sm" style={{ marginLeft: 8 }}>closed</span>}</h2>
        <div className="row" style={{ gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {d.canMake && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" /> Add classes</button>}
          {d.canMake && <button className="btn" onClick={close}>Close the exam</button>}
          {d.canRelease && checked > 0 && <Btn className="p" busy={busy === 'rel'} onClick={release}>Release {checked} checked paper{checked === 1 ? '' : 's'}</Btn>}
        </div>
      </div>
      <ErrorNote error={error} />
      <div className="kpis">
        <Kpi label="Papers" value={total} sub={`${d.classes.length} class${d.classes.length === 1 ? '' : 'es'}`} />
        <Kpi label="Marks still to type" value={(d.stages.new || 0) + (d.stages.typing || 0) + (d.stages.returned || 0)} tone={(d.stages.returned || 0) ? 'warn' : undefined} sub={d.stages.returned ? `${d.stages.returned} sent back` : 'not sent yet'} />
        <Kpi label="To check / release" value={`${d.stages.sent || 0} / ${checked}`} sub="Academic Master / Head Master" />
        <Kpi label="Released" value={d.stages.released || 0} tone={d.stages.released === total && total ? 'ok' : undefined} />
      </div>
      {!d.classes.length ? <Panel><Empty>No papers for you in this exam.</Empty></Panel> : d.classes.map((c) => (
        <Panel key={c.id} title={c.label} right={d.canResults && <button className="btn sm" onClick={() => onResults(c.id)}><Icon name="file" /> Results sheet</button>} flush>
          <div className="tw">
            <table>
              <thead><tr><th>Subject</th><th>Teacher</th><th>Out of</th><th>Marks typed</th><th>Stage</th><th /></tr></thead>
              <tbody>{c.papers.map((p) => (
                <tr key={p.id}>
                  <td>{p.subject}</td>
                  <td>{p.teacher || <span className="pill sm warn">No teacher</span>}</td>
                  <td>{p.outOf}</td>
                  <td>{p.typed} of {p.pupils}</td>
                  <td><span className={`pill sm ${STAGE[p.stage][1]}`}>{STAGE[p.stage][0]}</span></td>
                  <td><button className="btn sm" onClick={() => setPaper(p.id)}>{['new', 'typing', 'returned'].includes(p.stage) ? 'Marks' : 'Open'}</button></td>
                </tr>))}</tbody>
            </table>
          </div>
        </Panel>))}
      <p className="muted small">Send, check and send back the marks on Teaching &amp; Academics → Exam marks, as for every paper.</p>
      {paper && <MarksEntry paperId={paper} onClose={() => setPaper(null)} onSaved={load} />}
      {adding && <AddClasses set={s} taken={d.classes.map((c) => c.id)} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}

function AddClasses({ set, taken, onClose, onDone }) {
  const toast = useToast();
  const [classes, setClasses] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.get(`/exam-sets?school=${set.schoolId}&year=${set.year}&term=${set.term}`).then((x) => live && setClasses(x.classes)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [set]);
  const save = async () => {
    setBusy(true);
    try { const r = await api.post(`/exam-sets/${set.id}/classes`, { classIds: chosen }); toast.success(`${r.made} papers added`); onDone(); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal wide title={`Add classes to ${set.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <Btn className="p" busy={busy} disabled={!chosen.length} onClick={save}>Make their papers</Btn></>}>
      <ErrorNote error={error} />
      {!classes ? <SkeletonTable rows={3} columns={4} /> : <ClassPicker classes={classes} chosen={chosen} setChosen={setChosen} taken={taken} />}
    </Modal>
  );
}

function Results({ setId, classId, onBack }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/exam-sets/${setId}/results?class=${classId}`).then((x) => { setR(x); setError(''); }).catch((e) => setError(e.message)), [setId, classId]);
  useEffect(() => { load(); }, [load]);
  useLive(['examset', 'academic'], load);
  const q = `class=${classId}`;
  return (
    <>
      <div className="filters">
        <button className="btn" onClick={onBack}>← The exam</button>
        {r && <h2 style={{ margin: 0, fontSize: 18 }}>{r.set.name} · {r.class.label}</h2>}
        {r && <div className="row" style={{ gap: 6, marginLeft: 'auto' }}>
          <a className="btn" href={`/api/exam-sets/${setId}/results/print.html?${q}`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
          <a className="btn" href={`/api/exam-sets/${setId}/results.xlsx?${q}`}>Excel</a>
        </div>}
      </div>
      <ErrorNote error={error} />
      {!r ? <SkeletonTable rows={8} columns={8} /> : (
        <>
          <div className="kpis">
            <Kpi label="Pupils with marks" value={r.rows.filter((x) => x.average != null).length} sub={`of ${r.rows.length}`} />
            <Kpi label="Class average" value={r.classAverage == null ? '—' : `${r.classAverage}%`} />
            <Kpi label="Papers released" value={`${r.subjects.filter((s) => s.stage === 'released').length} of ${r.subjects.length}`} sub="others may still change" />
            {r.secondary && <Kpi label="Divisions" value={Object.entries(r.divisions).map(([k, n]) => `${k === 'Incomplete' ? 'Inc.' : k}: ${n}`).join(' · ') || '—'} sub={`best ${r.bestOf} subjects`} />}
          </div>
          <Panel flush>
            {!r.rows.length ? <Empty>No pupils in this class.</Empty> : (
              <div className="tw">
                <table>
                  <thead><tr><th>Pos.</th><th>Student</th>{r.subjects.map((s) => <th key={s.paperId} className="r" title={`${s.subject}: ${STAGE[s.stage][0]}`}>{s.code || s.subject}{s.stage !== 'released' && <span className="muted"> *</span>}</th>)}
                    <th className="r">Total</th><th className="r">Average</th><th>Grade</th>{r.secondary && <><th className="r">Points</th><th>Div.</th></>}</tr></thead>
                  <tbody>
                    {r.rows.map((x) => (
                      <tr key={x.id}>
                        <td>{x.position ?? '—'}</td>
                        <td>{x.name}<div className="muted small">{x.admissionNo}</div></td>
                        {x.cells.map((c, i) => <td key={i} className="r">{!c ? <span className="muted">–</span> : c.absent ? <span className="pill sm warn">ABS</span> : <>{c.percent}<div className="muted small">{c.grade}</div></>}</td>)}
                        <td className="r">{x.total || ''}</td>
                        <td className="r"><b>{x.average ?? '—'}</b></td>
                        <td><b>{x.grade || ''}</b></td>
                        {r.secondary && <><td className="r">{x.points ?? '—'}</td><td>{x.division ? <b>{x.division}</b> : x.average != null ? <span className="pill sm warn">Inc.</span> : ''}</td></>}
                      </tr>))}
                    <tr><td /><td className="muted">Subject average</td>{r.subjects.map((s) => <td key={s.paperId} className="r muted">{s.average ?? ''}</td>)}<td /><td className="r"><b>{r.classAverage ?? ''}</b></td><td />{r.secondary && <><td /><td /></>}</tr>
                  </tbody>
                </table>
              </div>)}
          </Panel>
          <p className="muted small">Marks in percent. ABS: absent. * not yet released by the Head Master, so the marks may still change.</p>
        </>)}
    </>
  );
}
