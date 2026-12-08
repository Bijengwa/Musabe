// Secondary report cards (2026-12-08), Form One to Form Four: the "Secondary reports" tab of Teaching & Academics.
// The Academic Master makes the cards of a whole form from the released exam papers and writes the class teacher's
// remarks; the Head Master writes his or her remarks, approves and releases them to the parents app.
// Grade, points and division follow the school's grading (NECTA by default). API: backend/src/routes/secondary-cards.js.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, Icon, Kpi, Modal, Panel, SkeletonTable, useConfirm, useToast } from '../components/ui';

const nowTerm = () => { const d = new Date(); return { year: d.getFullYear(), term: d.getMonth() >= 6 ? 2 : 1 }; };
const STATUS = { none: 'Not made yet', ready: 'Made, waiting for the Head Master', part: 'Partly released', released: 'Released to parents' };
const DIV_ORDER = ['I', 'II', 'III', 'IV', '0', 'Incomplete'];

function useSchool() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? String(scope || schools[0]?.id || '') : String(user.school?.id || '');
}

export default function SecondaryReports() {
  const school = useSchool();
  const toast = useToast();
  const confirm = useConfirm();
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState('');
  const [pick, setPick] = useState({ level: '', ...nowTerm() });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(null);
  const [grading, setGrading] = useState(false);
  const [stream, setStream] = useState('');

  useEffect(() => {
    if (!school) return undefined;
    let live = true;
    api.get(`/secondary-cards/meta?school=${school}`).then((m) => { if (live) { setMeta({ ...m, school }); setMetaError(''); } }).catch((e) => live && setMetaError(e.message));
    return () => { live = false; };
  }, [school]);

  const levels = meta?.school === school ? meta.levels : [];
  const level = levels.some((l) => l.level === pick.level) ? pick.level : levels[0]?.level || '';
  const key = `${school}|${level}|${pick.year}|${pick.term}`;
  const load = useCallback(() => {
    if (!level) return Promise.resolve();
    return api.get(`/secondary-cards?school=${school}&level=${level}&year=${pick.year}&term=${pick.term}`)
      .then((d) => { setData({ ...d, key }); setError(''); }).catch((e) => setError(e.message));
  }, [school, level, pick.year, pick.term, key]);
  useEffect(() => { load(); }, [load]);
  useLive(['seccard'], load);

  if (metaError) return <ErrorNote error={metaError} />;
  if (!meta || meta.school !== school) return <SkeletonTable rows={6} columns={6} />;
  if (!levels.length) return <Panel><Empty title="No secondary classes">This school has no Form One to Form Four classes. Secondary report cards are for the secondary schools.</Empty></Panel>;

  const form = levels.find((l) => l.level === level);
  const d = data?.key === key ? data : null;
  const cards = d ? d.cards.filter((c) => !stream || String(c.classId) === stream) : [];
  const q = `school=${school}&level=${level}&year=${pick.year}&term=${pick.term}`;
  const body = { schoolId: Number(school), level, year: pick.year, term: pick.term };

  const generate = async () => {
    if (d?.cards.length && !(await confirm({ title: 'Make the cards again?', body: 'The marks, grades and positions are worked out again from the released papers. The remarks already written stay.', ok: 'Make again' }))) return;
    setBusy('gen');
    try { const r = await api.post('/secondary-cards/generate', body); toast.success(`${r.cards} report cards made. The Head Master can now approve them.`); load(); } catch (e) { toast.error(e.message); }
    setBusy('');
  };
  const release = async () => {
    const ready = d.cards.filter((c) => c.status === 'ready').length;
    if (!(await confirm({ title: 'Approve and release?', body: `${ready} report cards of ${form.label}, term ${pick.term} ${pick.year}, go to the parents app. A released card cannot be changed.`, ok: 'Approve and release' }))) return;
    setBusy('rel');
    try { const r = await api.post('/secondary-cards/release', body); toast.success(`${r.released} report cards released to the parents.`); load(); } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  return (
    <>
      <div className="filters">
        <label className="sr-only" htmlFor="sr-form">Form</label>
        <select id="sr-form" value={level} onChange={(e) => { setPick((p) => ({ ...p, level: e.target.value })); setStream(''); }}>
          {levels.map((l) => <option key={l.level} value={l.level}>{l.label}</option>)}
        </select>
        <label className="sr-only" htmlFor="sr-term">Term</label>
        <select id="sr-term" value={pick.term} onChange={(e) => setPick((p) => ({ ...p, term: Number(e.target.value) }))}><option value="1">Term 1</option><option value="2">Term 2</option></select>
        <label className="sr-only" htmlFor="sr-year">Year</label>
        <input id="sr-year" type="number" min="2000" max="2100" value={pick.year} style={{ width: 96 }} onChange={(e) => setPick((p) => ({ ...p, year: Number(e.target.value) || nowTerm().year }))} />
        {form.classes.length > 1 && (
          <select aria-label="Stream" value={stream} onChange={(e) => setStream(e.target.value)}>
            <option value="">All streams</option>
            {form.classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>)}
        <div className="row" style={{ gap: 6, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => setGrading(true)}>Grading</button>
          {d?.cards.length > 0 && <a className="btn" href={`/api/secondary-cards/print.html?${q}${stream ? `&class=${stream}` : ''}`} target="_blank" rel="noreferrer"><Icon name="file" /> Print all</a>}
          {meta.canMake && d && d.status !== 'released' && d.status !== 'part' && <Btn busy={busy === 'gen'} onClick={generate}>{d.cards.length ? 'Make again' : 'Make the cards'}</Btn>}
          {meta.canRelease && d?.cards.some((c) => c.status === 'ready') && <Btn className="p" busy={busy === 'rel'} onClick={release}>Approve and release to parents</Btn>}
        </div>
      </div>

      <ErrorNote error={error} />
      {!d ? <SkeletonTable rows={8} columns={9} /> : (
        <>
          <div className="kpis">
            <Kpi label="Students" value={d.cards.length} sub={STATUS[d.status]} />
            <Kpi label="Exam papers released" value={d.papers.released || 0} sub={Object.entries(d.papers).filter(([s]) => s !== 'released').map(([s, n]) => `${n} ${s}`).join(', ') || 'none waiting'} />
            <Kpi label="Divisions" value={DIV_ORDER.filter((k) => d.divisions[k]).map((k) => `${k === 'Incomplete' ? 'Inc.' : k}: ${d.divisions[k]}`).join(' · ') || '—'} sub="I is the best" />
          </div>
          <Panel flush>
            {!cards.length ? (
              <Empty title="No report cards yet" steps={meta.canMake
                ? ['Teachers enter the marks of each exam paper.', 'The Head Master releases the results.', 'Then press "Make the cards" here.']
                : ['The Academic Master makes the cards after the results are released.', 'Then the Head Master approves and releases them here.']} />
            ) : (
              <div className="tw">
                <table>
                  <thead><tr><th>Pos. in form</th><th>Student</th><th>Stream</th><th className="r">Average</th><th>Grade</th><th className="r">Points</th><th>Division</th><th>Pos. in class</th><th>Remarks</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {cards.map((c) => (
                      <tr key={c.id}>
                        <td>{c.formPosition} / {c.formOutOf}</td>
                        <td><button className="linkbtn" onClick={() => setOpen(c)}>{c.student}</button><div className="muted small">{c.admissionNo}</div></td>
                        <td>{c.className}</td>
                        <td className="r">{c.average.toFixed(2)}%</td>
                        <td><b>{c.grade}</b></td>
                        <td className="r">{c.points ?? '—'}</td>
                        <td>{c.division ? <b>{c.division}</b> : <span className="pill sm warn" title={`Fewer than ${c.scale?.bestOf || 7} subjects`}>Incomplete</span>}</td>
                        <td>{c.position} / {c.outOf}</td>
                        <td>{[c.teacherRemark && 'teacher', c.headRemark && 'head'].filter(Boolean).join(', ') || <span className="muted">none</span>}</td>
                        <td><span className={`pill sm ${c.status === 'released' ? 'ok' : ''}`}>{c.status === 'released' ? 'released' : 'waiting'}</span></td>
                        <td><div className="row" style={{ gap: 6 }}>
                          <button className="btn sm" onClick={() => setOpen(c)}>Open</button>
                          <a className="btn sm" href={`/api/secondary-cards/print.html?school=${school}&id=${c.id}`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
                        </div></td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}
          </Panel>
        </>)}
      {open && <CardModal card={open} school={school} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
      {grading && <GradingModal school={school} onClose={() => setGrading(false)} />}
    </>
  );
}

function CardModal({ card: c, school, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const [teacherRemark, setTeacher] = useState(c.teacherRemark);
  const [headRemark, setHead] = useState(c.headRemark);
  const [busy, setBusy] = useState(false);
  const editable = c.status !== 'released';
  const canTeacher = editable && user.role === 'acad';
  const canHead = editable && user.role === 'head';
  const save = async () => {
    setBusy(true);
    try {
      await api.put(`/secondary-cards/${c.id}/remarks`, canTeacher ? { teacherRemark } : { headRemark });
      toast.success('Remarks saved.');
      onSaved();
    } catch (e) { toast.error(e.message); setBusy(false); }
  };
  return (
    <Modal wide title={`${c.student} · ${c.className}`} onClose={onClose} footer={<>
      <a className="btn" href={`/api/secondary-cards/print.html?school=${school}&id=${c.id}`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
      <button className="btn" onClick={onClose}>Close</button>
      {(canTeacher || canHead) && <Btn className="p" busy={busy} onClick={save}>Save remarks</Btn>}</>}>
      <dl className="facts">
        <dt>Average</dt><dd>{c.average.toFixed(2)}% (grade {c.grade})</dd>
        <dt>Points</dt><dd>{c.points ?? '—'} (best {c.scale?.bestOf || 7} subjects)</dd>
        <dt>Division</dt><dd>{c.division ?? 'Incomplete'}</dd>
        <dt>Position</dt><dd>{c.position} of {c.outOf} in the class · {c.formPosition} of {c.formOutOf} in the form</dd>
        <dt>Attendance</dt><dd>{c.daysOpen ? `${c.daysPresent} of ${c.daysOpen} days` : 'not recorded'}</dd>
      </dl>
      <div className="tw" style={{ margin: '12px 0' }}>
        <table>
          <thead><tr><th>Subject</th><th className="r">Marks %</th><th>Grade</th><th className="r">Points</th><th>Position</th><th>Teacher</th></tr></thead>
          <tbody>{c.subjects.map((s) => (
            <tr key={s.subjectId}>
              <td>{s.subject}<div className="muted small">{s.papers.map((p) => `${p.title}: ${p.percent}`).join(' · ')}</div></td>
              <td className="r">{Number(s.percent).toFixed(1)}</td><td><b>{s.grade}</b></td><td className="r">{s.points}</td>
              <td>{s.position}/{s.outOf}</td><td>{s.teacher || <span className="muted">—</span>}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <div className="field">
        <label htmlFor="sr-tr">Class teacher's remarks {!canTeacher && editable && <span className="muted small">(written by the Academic Master)</span>}</label>
        <textarea id="sr-tr" rows={2} maxLength={400} value={teacherRemark} disabled={!canTeacher} onChange={(e) => setTeacher(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sr-hr">Head Master's remarks {!canHead && editable && <span className="muted small">(written by the Head Master)</span>}</label>
        <textarea id="sr-hr" rows={2} maxLength={400} value={headRemark} disabled={!canHead} onChange={(e) => setHead(e.target.value)} />
      </div>
      {!editable && <p className="muted small">Released on {new Date(c.releasedAt).toLocaleDateString('en-GB')} by {c.approvedBy}. It cannot be changed.</p>}
    </Modal>
  );
}

function GradingModal({ school, onClose }) {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.get(`/secondary-cards/scale?school=${school}`).then((x) => live && setS(x)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [school]);
  const setGrade = (i, k, v) => setS((x) => ({ ...x, grades: x.grades.map((g, j) => (j === i ? { ...g, [k]: v } : g)) }));
  const setDiv = (i, k, v) => setS((x) => ({ ...x, divisions: x.divisions.map((g, j) => (j === i ? { ...g, [k]: v } : g)) }));
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/secondary-cards/scale', { schoolId: Number(school), grades: s.grades.map((g) => ({ ...g, min: Number(g.min), points: Number(g.points) })),
        divisions: s.divisions.map((x) => ({ ...x, max: Number(x.max) })), bestOf: Number(s.bestOf) });
      toast.success('Grading saved. Make the cards again to use it.');
      onClose();
    } catch (e) { setError(e.message); setBusy(false); }
  };
  const can = s?.canEdit;
  return (
    <Modal title="Secondary grading" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{can ? 'Cancel' : 'Close'}</button>
      {can && <Btn className="p" busy={busy} onClick={save}>Save grading</Btn>}</>}>
      <p className="muted small">The NECTA Form Four grading. Change it only when NECTA changes it. Cards already made keep the grading they were made with.</p>
      <ErrorNote error={error} />
      {!s ? (!error && <SkeletonTable rows={5} columns={4} />) : (
        <>
          <div className="tw">
            <table>
              <thead><tr><th>Grade</th><th>From mark %</th><th>Points</th><th>Remark</th></tr></thead>
              <tbody>{s.grades.map((g, i) => (
                <tr key={i}>
                  <td><input aria-label="Grade" value={g.grade} disabled={!can} maxLength={2} style={{ width: 50 }} onChange={(e) => setGrade(i, 'grade', e.target.value)} /></td>
                  <td><input aria-label={`Grade ${g.grade} from mark`} type="number" min="0" max="100" value={g.min} disabled={!can || i === s.grades.length - 1} style={{ width: 80 }} onChange={(e) => setGrade(i, 'min', e.target.value)} /></td>
                  <td><input aria-label={`Grade ${g.grade} points`} type="number" min="0" max="20" value={g.points} disabled={!can} style={{ width: 70 }} onChange={(e) => setGrade(i, 'points', e.target.value)} /></td>
                  <td><input aria-label={`Grade ${g.grade} remark`} value={g.remark} disabled={!can} maxLength={30} onChange={(e) => setGrade(i, 'remark', e.target.value)} /></td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="sr-best">Subjects that count for the division (the best)</label>
            <input id="sr-best" type="number" min="1" max="15" value={s.bestOf} disabled={!can} style={{ width: 80 }} onChange={(e) => setS((x) => ({ ...x, bestOf: e.target.value }))} />
          </div>
          <div className="tw">
            <table>
              <thead><tr><th>Division</th><th>Up to points</th></tr></thead>
              <tbody>{s.divisions.map((x, i) => (
                <tr key={i}>
                  <td><input aria-label="Division" value={x.division} disabled={!can} maxLength={4} style={{ width: 60 }} onChange={(e) => setDiv(i, 'division', e.target.value)} /></td>
                  <td><input aria-label={`Division ${x.division} up to points`} type="number" min="0" max="300" value={x.max} disabled={!can} style={{ width: 80 }} onChange={(e) => setDiv(i, 'max', e.target.value)} /></td>
                </tr>))}</tbody>
            </table>
          </div>
        </>)}
    </Modal>
  );
}
