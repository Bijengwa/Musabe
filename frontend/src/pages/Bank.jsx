// Question bank (2026-12-08): questions by subject, class level and topic; the Academic Master checks them;
// papers put together from approved questions, printed with or without answers; an exam paper for marks made from one.
import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, useToast } from '../components/ui';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const STATUS = { draft: ['', 'Draft'], waiting: ['warn', 'Waiting for the Academic Master'], returned: ['bad', 'Sent back'], approved: ['ok', 'Approved'], retired: ['', 'Retired'] };
const mk = (n) => `${n} mark${n === 1 ? '' : 's'}`;

function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}

export default function Bank() {
  return (
    <Routes>
      <Route index element={<BankHome />} />
      <Route path="paper/:id" element={<PaperPage />} />
    </Routes>
  );
}

function useMeta(part) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { if (part === 'school=') return; api.get(`/bank/meta${part ? `?${part}` : ''}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  return [meta, error];
}

function BankHome() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'papers' ? 'papers' : 'questions';
  return (
    <>
      <PageHead title="Question bank" sub="Questions by subject, class and topic. Teachers write them, the Academic Master checks them, everyone uses the approved ones to make tests." />
      <Tabs tabs={[['questions', 'Questions'], ['papers', 'Papers']]} value={tab} onChange={(t) => setSp({ tab: t }, { replace: true })} />
      <ErrorNote error={metaError} />
      {!meta ? (metaError ? null : <Loading />) : tab === 'questions' ? <Questions meta={meta} part={part} /> : <Papers meta={meta} part={part} />}
    </>
  );
}

// ---------- Questions ----------
function Questions({ meta, part }) {
  const toast = useToast();
  const [f, setF] = useState({ subject: '', level: '', kind: '', difficulty: '', status: meta.canCheck && meta.waiting ? 'waiting' : '', q: '', mine: false });
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);   // {} new, or a question
  const [note, setNote] = useState(null);
  const query = [part, ...Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v === true ? 1 : v)}`)].filter(Boolean).join('&');
  const load = useCallback(() => api.get(`/bank/questions?${query}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [query]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['bank'], load);
  const act = async (fn, msg) => { setError(''); try { await fn(); toast(msg); load(); } catch (e) { setError(e.message); } };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <>
      <div className="toolbar">
        <select aria-label="Subject" value={f.subject} onChange={(e) => set('subject', e.target.value)}><option value="">All subjects</option>{meta.subjects.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.approved})</option>)}</select>
        <select aria-label="Class level" value={f.level} onChange={(e) => set('level', e.target.value)}><option value="">All classes</option>{meta.levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select>
        <select aria-label="Kind" value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="">All kinds</option>{Object.entries(meta.kinds).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <select aria-label="How hard" value={f.difficulty} onChange={(e) => set('difficulty', e.target.value)}><option value="">Easy to hard</option>{Object.entries(meta.difficulty).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <select aria-label="Status" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All but retired</option>{Object.entries(STATUS).map(([k, [, t]]) => <option key={k} value={k}>{t}</option>)}</select>
        <input aria-label="Search" placeholder="Search the questions" value={f.q} onChange={(e) => set('q', e.target.value)} />
        <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" style={{ width: 'auto' }} checked={f.mine} onChange={(e) => set('mine', e.target.checked)} /> Mine only</label>
        {meta.canWrite && meta.subjects.some((s) => s.canWrite) && <button className="btn p" onClick={() => setEdit({})}><Icon name="plus" /> Add a question</button>}
      </div>
      {meta.canCheck && meta.waiting > 0 && <div className="kpis"><Kpi tone="warn" label="Waiting for you to check" value={meta.waiting} /></div>}
      <ErrorNote error={error} />
      {!d ? <Loading /> : !d.questions.length ? (
        <Panel><Empty icon="book" title="No questions here" steps={meta.canWrite ? ['Add a question: subject, class, topic, the question, the right answer or marking guide, marks.', 'Send it: the Academic Master checks it.', 'Approved questions go into tests and exams (Papers).'] : undefined} /></Panel>
      ) : (
        <div className="stack">
          {d.questions.map((q) => (
            <QuestionCard key={q.id} q={q} actions={<>
              {q.mine && ['draft', 'returned'].includes(q.status) && <>
                <button className="btn sm" onClick={() => setEdit(q)}><Icon name="edit" /> Change</button>
                <button className="btn sm p" onClick={() => act(() => api.post(`/bank/questions/${q.id}/send`), 'Sent to the Academic Master')}>Send for checking</button></>}
              {meta.canCheck && q.status === 'waiting' && <>
                <button className="btn sm p" onClick={() => act(() => api.post(`/bank/questions/${q.id}/check`, { approve: true }), 'Approved')}>Approve</button>
                <button className="btn sm" onClick={() => setNote({ title: 'Send back to the teacher', label: 'What must be changed?', run: (n) => api.post(`/bank/questions/${q.id}/check`, { approve: false, note: n }), done: 'Sent back' })}>Send back</button></>}
              {meta.canCheck && q.status !== 'retired' && <>
                {!(q.mine && ['draft', 'returned'].includes(q.status)) && <button className="btn sm" onClick={() => setEdit(q)}><Icon name="edit" /> Change</button>}
                <button className="btn sm" onClick={() => setNote({ title: 'Retire this question', label: 'Why is it retired?', run: (n) => api.post(`/bank/questions/${q.id}/retire`, { note: n }), done: 'Retired' })}>Retire</button></>}
            </>} />
          ))}
          {d.more && <p className="small muted">Showing the newest 500. Choose a subject or class to see the rest.</p>}
        </div>
      )}
      {edit && <QuestionForm q={edit.id ? edit : null} meta={meta} part={part} checker={meta.canCheck} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); toast(m); load(); }} />}
      {note && <NoteForm {...note} onClose={() => setNote(null)} onDone={() => { toast(note.done); setNote(null); load(); }} />}
    </>
  );
}

function QuestionCard({ q, actions, pick }) {
  const [tone, label] = STATUS[q.status];
  return (
    <section className="panel" style={{ margin: 0 }}>
      <div className="bd">
        <div className="row" style={{ gap: 8, justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small muted" style={{ marginBottom: 4 }}>{q.subject} · {q.levelName}{q.topic ? ` · ${q.topic}` : ''} · {q.kindLabel} · {q.difficulty} · <b>{mk(q.marks)}</b></div>
            <div style={{ whiteSpace: 'pre-wrap' }}><b>{q.text}</b></div>
            {q.options && <ol style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '2px 16px' }}>
              {q.options.map((o, i) => <li key={i} style={{ color: q.answer === LETTERS[i] ? 'var(--ok)' : undefined }}><b>{LETTERS[i]}.</b> {o}{q.answer === LETTERS[i] && ' ✓'}</li>)}</ol>}
            {q.kind !== 'choice' && q.answer && <div className="small" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}><span className="muted">{['truefalse', 'fill'].includes(q.kind) ? 'Answer' : 'Marking guide'}:</span> {q.answer}</div>}
            {q.checkNote && <div className="small" style={{ marginTop: 6, color: q.status === 'returned' ? 'var(--bad)' : 'var(--muted)' }}>Note from {q.checkedBy || 'the Academic Master'}: {q.checkNote}</div>}
          </div>
          {pick || <div style={{ textAlign: 'right' }}><span className={`pill ${tone}`}>{label}</span><div className="small muted" style={{ marginTop: 4 }}>by {q.mine ? 'you' : q.by}{q.usedIn ? ` · in ${q.usedIn} paper${q.usedIn > 1 ? 's' : ''}` : ''}</div></div>}
        </div>
        {actions && <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>{actions}</div>}
      </div>
    </section>
  );
}

function QuestionForm({ q, meta, part, checker, onClose, onSaved }) {
  const subjects = meta.subjects.filter((s) => s.canWrite || (q && s.id === q.subjectId));
  const [f, setF] = useState(q ? { subjectId: String(q.subjectId), level: q.level, topicId: q.topicId ? String(q.topicId) : '', topic: q.topicId ? '' : (q.topic || ''), kind: q.kind, text: q.text,
    options: q.options || ['', '', '', ''], answer: q.answer || '', marks: String(q.marks), difficulty: q.difficulty }
    : { subjectId: subjects.length === 1 ? String(subjects[0].id) : '', level: '', topicId: '', topic: '', kind: 'choice', text: '', options: ['', '', '', ''], answer: '', marks: '1', difficulty: 'medium' });
  const [topics, setTopics] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (!f.subjectId || !f.level) { setTopics(null); return; }
    api.get(`/bank/topics?subject=${f.subjectId}&level=${f.level}${part ? `&${part}` : ''}`).then((x) => setTopics(x.topics)).catch(() => setTopics([]));
  }, [f.subjectId, f.level, part]);
  // A teacher's classes for this subject first.
  const levels = meta.mineLevels && f.subjectId ? meta.levels.filter((l) => meta.mineLevels.some((m) => m.subjectId === Number(f.subjectId) && m.level === l.key)) : meta.levels;
  const save = async (send) => {
    setError(''); setBusy(send ? 'send' : 'save');
    const body = { ...f, schoolId: part ? Number(part.split('=')[1]) : undefined, subjectId: Number(f.subjectId), topicId: f.topicId ? Number(f.topicId) : null, options: f.kind === 'choice' ? f.options.filter((o) => o.trim()) : null, send };
    try {
      if (q) await api.put(`/bank/questions/${q.id}`, body); else await api.post('/bank/questions', body);
      onSaved(checker ? 'Saved' : send ? 'Sent to the Academic Master' : 'Saved as a draft');
    } catch (e) { setError(e.message); setBusy(''); }
  };
  const submit = (e) => { e.preventDefault(); save(!checker); };
  return (
    <Modal wide title={q ? 'Change the question' : 'Add a question'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      {!checker && <Btn type="button" busy={busy === 'save'} disabled={!!busy} onClick={() => save(false)}>Save draft</Btn>}
      <Btn className="p" form="fq" busy={busy === 'send'} disabled={!!busy}>{checker ? 'Save' : 'Send for checking'}</Btn></>}>
      <form id="fq" className="stack" onSubmit={submit}>
        <div className="fg">
          <label>Subject<select value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value, topicId: '' })} required><option value="">Choose</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Class<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value, topicId: '' })} required><option value="">Choose</option>{levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select></label>
        </div>
        {topics && topics.length > 0
          ? <label>Topic (syllabus)<select value={f.topicId} onChange={(e) => set('topicId', e.target.value)}><option value="">No topic</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
          : <label>Topic<input value={f.topic} onChange={(e) => set('topic', e.target.value)} placeholder={topics ? 'No syllabus for this subject in the system: write the topic' : 'Choose the subject and class first'} maxLength={200} /></label>}
        <div className="fg">
          <label>Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, answer: '' })}>{Object.entries(meta.kinds).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label>How hard<select value={f.difficulty} onChange={(e) => set('difficulty', e.target.value)}>{Object.entries(meta.difficulty).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label>Marks<input inputMode="decimal" value={f.marks} onChange={(e) => set('marks', e.target.value)} required style={{ width: 90 }} /></label>
        </div>
        <label>The question<textarea rows={4} value={f.text} onChange={(e) => set('text', e.target.value)} required minLength={5} maxLength={4000} /></label>
        {f.kind === 'choice' && (
          <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small">Answers: tick the right one</legend>
            {f.options.map((o, i) => (
              <div key={i} className="row" style={{ gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 44 }}><input type="radio" name="right" checked={f.answer === LETTERS[i]} onChange={() => set('answer', LETTERS[i])} aria-label={`${LETTERS[i]} is right`} /><b>{LETTERS[i]}</b></label>
                <input style={{ flex: 1 }} value={o} aria-label={`Answer ${LETTERS[i]}`} onChange={(e) => set('options', f.options.map((x, j) => (j === i ? e.target.value : x)))} />
                {f.options.length > 2 && <button type="button" className="iconbtn" aria-label={`Remove answer ${LETTERS[i]}`} onClick={() => setF({ ...f, options: f.options.filter((_, j) => j !== i), answer: '' })}><Icon name="x" /></button>}
              </div>
            ))}
            {f.options.length < 5 && <button type="button" className="btn sm" onClick={() => set('options', [...f.options, ''])}><Icon name="plus" /> Add an answer</button>}
          </fieldset>
        )}
        {f.kind === 'truefalse' && <div className="seg" role="group" aria-label="Right answer">{['TRUE', 'FALSE'].map((v) => <button key={v} type="button" className={f.answer === v ? 'on' : ''} onClick={() => set('answer', v)}>{v === 'TRUE' ? 'True' : 'False'}</button>)}</div>}
        {['fill', 'short', 'long'].includes(f.kind) && <label>{f.kind === 'fill' ? 'The right answer' : 'Marking guide (what earns the marks)'}<textarea rows={f.kind === 'long' ? 4 : 2} value={f.answer} onChange={(e) => set('answer', e.target.value)} maxLength={4000} /></label>}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function NoteForm({ title, label, run, onClose, onDone }) {
  const [n, setN] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await run(n); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fnote" busy={busy}>Save</Btn></>}>
      <form id="fnote" className="stack" onSubmit={save}><label>{label}<textarea rows={3} value={n} onChange={(e) => setN(e.target.value)} required minLength={3} maxLength={300} autoFocus /></label><ErrorNote error={error} /></form>
    </Modal>
  );
}

// ---------- Papers ----------
function Papers({ meta, part }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [archived, setArchived] = useState(false);
  const navigate = useNavigate();
  const load = useCallback(() => api.get(`/bank/papers?${[part, archived && 'archived=1'].filter(Boolean).join('&')}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [part, archived]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <div className="toolbar">
        <div className="seg">{[[false, 'In use'], [true, 'Put away']].map(([k, t]) => <button key={t} type="button" className={archived === k ? 'on' : ''} onClick={() => setArchived(k)}>{t}</button>)}</div>
        {meta.canWrite && <button className="btn p" onClick={() => navigate('/bank/paper/new')}><Icon name="plus" /> New paper</button>}
      </div>
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? <Loading /> : !d.papers.length ? <Empty icon="file" title="No papers yet" steps={['Make a paper: title, subject, class, time.', 'Add parts (e.g. "Choose the correct answer") and approved questions into each part.', 'Print it for the pupils, and the marking guide for you.']} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Paper</th><th>Subject</th><th>Class</th><th className="n">Questions</th><th>By</th><th /></tr></thead>
            <tbody>{d.papers.map((p) => (
              <tr key={p.id}><td className="stick"><Link to={`/bank/paper/${p.id}`}><b>{p.title}</b></Link></td><td>{p.subject}</td><td>{p.levelName}</td><td className="n">{p.items}</td><td className="small">{p.mine ? 'You' : p.by}</td>
                <td><div className="row" style={{ gap: 6 }}><a className="btn sm" href={`/api/bank/papers/${p.id}/print.html`} target="_blank" rel="noreferrer">Print</a><a className="btn sm" href={`/api/bank/papers/${p.id}/print.html?answers=1`} target="_blank" rel="noreferrer">Marking guide</a></div></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </>
  );
}

function PaperPage() {
  const { id } = useParams();
  const isNew = id === 'new';
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const toast = useToast();
  const navigate = useNavigate();
  const [f, setF] = useState(isNew ? { title: '', subjectId: '', level: '', minutes: '', instructions: 'Answer all questions.' } : null);
  const [parts, setParts] = useState(isNew ? [{ heading: '', items: [] }] : []);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(null);   // index of the part
  const [exam, setExam] = useState(false);
  const load = useCallback(() => {
    if (isNew) return;
    api.get(`/bank/papers/${id}`).then((x) => {
      setInfo(x); setF({ title: x.paper.title, subjectId: String(x.paper.subjectId), level: x.paper.level, minutes: x.paper.minutes ? String(x.paper.minutes) : '', instructions: x.paper.instructions || '' });
      setParts(x.parts.map((p) => ({ heading: p.heading, items: p.items })));
    }).catch((e) => setError(e.message));
  }, [id, isNew]);
  useEffect(() => { load(); }, [load]);
  const canEdit = isNew || info?.canEdit;
  const total = parts.reduce((a, p) => a + p.items.reduce((b, q) => b + q.marks, 0), 0);
  const save = async (e) => {
    e?.preventDefault(); setError(''); setBusy(true);
    const body = { ...f, schoolId: part ? Number(part.split('=')[1]) : undefined, subjectId: Number(f.subjectId), minutes: f.minutes ? Number(f.minutes) : null, parts: parts.map((p) => ({ heading: p.heading, items: p.items.map((q) => q.id) })) };
    try {
      if (isNew) { const r = await api.post('/bank/papers', body); toast('Paper saved'); navigate(`/bank/paper/${r.id}`, { replace: true }); } else { await api.put(`/bank/papers/${id}`, body); toast('Paper saved'); load(); }
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const setPart = (i, v) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...v } : p)));
  const moveItem = (i, k, dir) => setParts((ps) => ps.map((p, j) => { if (j !== i) return p; const items = [...p.items]; const [x] = items.splice(k, 1); items.splice(k + dir, 0, x); return { ...p, items }; }));
  const used = new Set(parts.flatMap((p) => p.items.map((q) => q.id)));
  if (metaError || (!isNew && error && !info)) return <><PageHead title="Paper" sub={<Link to="/bank?tab=papers">All papers</Link>} /><ErrorNote error={metaError || error} /></>;
  if (!meta || !f) return <Loading />;
  return (
    <>
      <PageHead title={isNew ? 'New paper' : f.title} sub={<Link to="/bank?tab=papers">All papers</Link>}>
        {!isNew && <><a className="btn" href={`/api/bank/papers/${id}/print.html`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
          <a className="btn" href={`/api/bank/papers/${id}/print.html?answers=1`} target="_blank" rel="noreferrer">Marking guide</a>
          {info?.classes?.length > 0 && <button className="btn" onClick={() => setExam(true)}>Make exam paper for marks</button>}</>}
      </PageHead>
      <form onSubmit={save}>
        <Panel title="The paper">
          <div className="fg">
            <label>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} disabled={!canEdit} placeholder="MONTHLY TEST MARCH" /></label>
            <label>Subject<select value={f.subjectId} onChange={(e) => { setF({ ...f, subjectId: e.target.value }); setParts((ps) => ps.map((p) => ({ ...p, items: [] }))); }} required disabled={!canEdit || (!isNew && used.size > 0)}>
              <option value="">Choose</option>{meta.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label>Class<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} required disabled={!canEdit}><option value="">Choose</option>{meta.levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select></label>
            <label>Time (minutes)<input type="number" min="5" max="600" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} disabled={!canEdit} style={{ width: 100 }} /></label>
          </div>
          <label>Instructions<textarea rows={2} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} disabled={!canEdit} /></label>
        </Panel>
        {parts.map((p, i) => (
          <Panel key={i} title={`${i + 1}. ${p.heading || `Question ${i + 1}`}`} sub={`${p.items.length} item${p.items.length === 1 ? '' : 's'} · ${mk(Math.round(p.items.reduce((a, q) => a + q.marks, 0) * 100) / 100)}`}
            right={canEdit && <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn sm" disabled={!f.subjectId} onClick={() => setPicking(i)}><Icon name="plus" /> Add questions</button>
              {parts.length > 1 && <button type="button" className="btn sm" onClick={() => setParts(parts.filter((_, j) => j !== i))}>Remove part</button>}</div>}>
            {canEdit && <label>Heading of this part<input value={p.heading} onChange={(e) => setPart(i, { heading: e.target.value })} placeholder="e.g. Choose the correct answer" maxLength={200} /></label>}
            {!p.items.length ? <p className="small muted">No questions in this part yet.</p> : (
              <div className="stack" style={{ marginTop: 8 }}>{p.items.map((q, k) => (
                <QuestionCard key={q.id} q={q} pick={canEdit && <div className="row" style={{ gap: 4 }}>
                  <button type="button" className="iconbtn" aria-label="Move up" disabled={k === 0} onClick={() => moveItem(i, k, -1)}>▲</button>
                  <button type="button" className="iconbtn" aria-label="Move down" disabled={k === p.items.length - 1} onClick={() => moveItem(i, k, 1)}>▼</button>
                  <button type="button" className="iconbtn" aria-label="Take out" onClick={() => setPart(i, { items: p.items.filter((x) => x.id !== q.id) })}><Icon name="x" /></button></div>} />
              ))}</div>
            )}
          </Panel>
        ))}
        <div className="row" style={{ gap: 8, margin: '8px 0 24px' }}>
          {canEdit && parts.length < 30 && <button type="button" className="btn" onClick={() => setParts([...parts, { heading: '', items: [] }])}><Icon name="plus" /> Add a part</button>}
          <span className="small">Total: <b>{mk(Math.round(total * 100) / 100)}</b></span>
          <ErrorNote error={error} />
          {canEdit && <Btn className="p" busy={busy}>Save paper</Btn>}
        </div>
      </form>
      {picking != null && <Picker subjectId={f.subjectId} level={f.level} part={part} used={used} onClose={() => setPicking(null)} onPick={(qs) => { setPart(picking, { items: [...parts[picking].items, ...qs] }); setPicking(null); }} />}
      {exam && <ExamForm info={info} part={part} onClose={() => setExam(false)} onDone={() => { setExam(false); toast('Exam paper made: enter marks on Teaching & Academics'); }} />}
    </>
  );
}

function Picker({ subjectId, level, part, used, onClose, onPick }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState([]);
  useEffect(() => {
    const qs = [part, `subject=${subjectId}`, 'status=approved', level && `level=${level}`, kind && `kind=${kind}`, q && `q=${encodeURIComponent(q)}`].filter(Boolean).join('&');
    const t = setTimeout(() => api.get(`/bank/questions?${qs}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), 200);
    return () => clearTimeout(t);
  }, [subjectId, level, part, kind, q]);
  const list = (d?.questions || []).filter((x) => !used.has(x.id));
  const toggle = (x) => setSel((s) => (s.some((y) => y.id === x.id) ? s.filter((y) => y.id !== x.id) : [...s, x]));
  return (
    <Modal wide title="Add approved questions" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={!sel.length} onClick={() => onPick(sel)}>Add {sel.length || ''}</button></>}>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option><option value="choice">Multiple choice</option><option value="truefalse">True or false</option><option value="fill">Fill in the blank</option><option value="short">Short answer</option><option value="long">Long answer</option></select>
        <input aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorNote error={error} />
      {!d ? <Loading /> : !list.length ? <Empty icon="book" title="No approved questions left for this subject and class" /> : (
        <div className="stack">{list.map((x) => (
          <QuestionCard key={x.id} q={x} pick={<label className="row" style={{ gap: 6 }}><input type="checkbox" checked={sel.some((y) => y.id === x.id)} onChange={() => toggle(x)} aria-label="Choose this question" /> Choose</label>} />
        ))}</div>
      )}
    </Modal>
  );
}

function ExamForm({ info, part, onClose, onDone }) {
  const [f, setF] = useState({ classId: info.classes[0]?.id || '', year: new Date().getFullYear(), term: 1, title: info.paper.title });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      await api.post('/academic/papers', { schoolId: part ? Number(part.split('=')[1]) : undefined, classId: Number(f.classId), subjectId: info.paper.subjectId, year: Number(f.year), term: Number(f.term), title: f.title,
        questions: info.parts.map((p) => ({ sn: p.n, name: p.heading.slice(0, 120), maxMarks: p.marks, topic: [...new Set(p.items.map((q) => q.topic).filter(Boolean))].join(', ').slice(0, 160) || null })) });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Make an exam paper for marks" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" form="fexam" busy={busy}>Make it</Btn></>}>
      <form id="fexam" className="stack" onSubmit={save}>
        <p className="small muted" style={{ margin: 0 }}>Each part becomes one question of the exam paper ({info.parts.length} questions, {info.total} marks). The teacher then types or uploads the marks on Teaching & Academics.</p>
        <label>Class<select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>{info.classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <div className="fg"><label>Year<input type="number" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} /></label>
          <label>Term<select value={f.term} onChange={(e) => setF({ ...f, term: e.target.value })}><option value="1">Term 1</option><option value="2">Term 2</option></select></label></div>
        <label>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} /></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
