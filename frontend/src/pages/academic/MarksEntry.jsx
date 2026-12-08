// Typing exam marks on the screen (2026-12-08): the whole class, one box per question, no Excel needed.
// Halves and decimals are allowed (7.5, 6.25; a comma works too). Enter / arrow keys move between boxes.
// A pupil who missed the paper is ticked Absent (2026-12-09): no mark, not counted in that subject.
// Before any mark is typed, the teacher can set the questions and so what the paper is out of.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { Btn, Empty, ErrorNote, Modal, SkeletonTable, useToast } from '../../components/ui';

// '7,5' -> 7.5; '' -> null; anything else -> NaN (shown in red)
export const readMark = (v) => {
  const t = String(v ?? '').trim().replace(',', '.');
  if (!t) return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
};
export const fmtMark = (n) => (n == null || n === '' ? '' : String(Math.round(Number(n) * 100) / 100));

export default function MarksEntry({ paperId, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [rows, setRows] = useState({});     // studentId -> { sn: text }
  const [absent, setAbsent] = useState({});  // studentId -> true
  const [editQs, setEditQs] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const toast = useToast();
  const grid = useRef(null);

  const load = useCallback(() => api.get(`/academic/papers/${paperId}/marks`).then((d) => {
    setData(d);
    setRows(Object.fromEntries(d.students.map((s) => [s.id, Object.fromEntries(d.questions.map((q) => [q.sn, fmtMark(s.marks?.[q.sn])]))])));
    setAbsent(Object.fromEntries(d.students.filter((s) => s.absent).map((s) => [s.id, true])));
    setDirty(false);
  }).catch((e) => setError(e.message)), [paperId]);
  useEffect(() => { load(); }, [load]);

  const problem = (q, text) => {
    const n = readMark(text);
    if (n === null) return '';
    if (Number.isNaN(n)) return 'Numbers only, at most 2 decimal places';
    if (n > q.max) return `At most ${q.max}`;
    return '';
  };
  const totals = useMemo(() => {
    if (!data) return {};
    return Object.fromEntries(data.students.map((s) => {
      const r = rows[s.id] || {}; let t = 0; let any = false;
      for (const q of data.questions) { const n = readMark(r[q.sn]); if (n != null && !Number.isNaN(n) && n <= q.max) { t += n; any = true; } }
      return [s.id, any ? Math.round(t * 100) / 100 : null];
    }));
  }, [data, rows]);
  const errors = useMemo(() => {
    if (!data) return 0;
    let n = 0;
    for (const s of data.students) if (!absent[s.id]) for (const q of data.questions) if (problem(q, rows[s.id]?.[q.sn])) n += 1;
    return n;
  }, [data, rows, absent]);
  const filled = data ? data.students.filter((s) => absent[s.id] || totals[s.id] != null).length : 0;
  const toggleAbsent = (sid, on) => { setAbsent((a) => ({ ...a, [sid]: on || undefined })); if (on) setRows((r) => ({ ...r, [sid]: {} })); setDirty(true); };

  const set = (sid, sn, v) => { setRows((r) => ({ ...r, [sid]: { ...r[sid], [sn]: v } })); setDirty(true); };
  const move = (e, i, j) => {
    const go = { Enter: [1, 0], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
    if (!go) return;
    e.preventDefault();
    const next = grid.current?.querySelector(`[data-cell="${i + go[0]}-${j + go[1]}"]`);
    if (next) { next.focus(); next.select(); }
  };

  const save = async () => {
    if (errors) return toast(`Correct the ${errors} box${errors === 1 ? '' : 'es'} in red first`);
    setBusy(true);
    try {
      const out = data.students.map((s) => (absent[s.id] ? { studentId: s.id, absent: true }
        : { studentId: s.id, marks: Object.fromEntries(data.questions.map((q) => [q.sn, rows[s.id]?.[q.sn] ?? ''])) }))
        .filter((r) => r.absent || Object.values(r.marks).some((v) => String(v).trim() !== ''));
      if (!out.length) { toast('Type at least one mark'); return; }
      const d = await api.put(`/academic/papers/${paperId}/marks`, { rows: out });
      toast(`Marks saved for ${d.saved} student${d.saved === 1 ? '' : 's'}`);
      await load(); onSaved?.();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const file = useRef(null);
  const upload = async (f) => {
    if (!f) return;
    if (dirty && !window.confirm('The marks you typed are not saved. Upload the Excel file anyway?')) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/academic/papers/${paperId}/upload`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: f });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Upload failed');
      toast(`Excel: ${d.saved} student${d.saved === 1 ? '' : 's'} changed, ${d.unchanged} left as before`);
      await load(); onSaved?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const close = () => { if (dirty && !window.confirm('Close without saving the marks you typed?')) return; onClose(); };

  const p = data?.paper;
  const noMarksYet = data ? data.canEdit && ['draft', 'marks_pending'].includes(p.status) && data.students.every((s) => s.total == null && !s.absent) : false;
  const shown = data ? data.students.filter((s) => !filter || `${s.name} ${s.admissionNo}`.toLowerCase().includes(filter.toLowerCase())) : [];
  return (
    <Modal wide title={p ? `Marks: ${p.title} (${p.className}, ${p.subject})` : 'Marks'} onClose={close}
      footer={<><span className="muted small" style={{ marginRight: 'auto' }}>{data ? `${filled} of ${data.students.length} students have marks` : ''}{errors ? ` · ${errors} to correct` : ''}</span>
        <button className="btn" onClick={close}>Close</button>
        {data?.canEdit && <Btn className="p" busy={busy} disabled={!dirty} onClick={save}>Save marks</Btn>}</>}>
      <ErrorNote error={error} />
      {!data ? <SkeletonTable rows={8} columns={5} /> : !data.students.length ? <Empty>No students in this class.</Empty> : (
        <div className="stack">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input type="search" placeholder="Find a student" aria-label="Find a student" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 260 }} />
            <span className="muted small">Halves and decimals are allowed, for example 7.5. Tick Absent for a student who missed the paper. Enter moves down.</span>
            {noMarksYet && <button className="btn sm" onClick={() => setEditQs(true)}>Questions: {data.questions.length}, out of {p.totalMarks}</button>}
            <a className="btn sm" href={`/api/academic/papers/${paperId}/template.xlsx`}>Download Excel</a>
            {data.canEdit && <Btn className="sm" busy={busy} onClick={() => { file.current.value = ''; file.current.click(); }}>Upload Excel</Btn>}
            <input ref={file} type="file" accept=".xlsx" aria-label="Excel file of marks" style={{ display: 'none' }} onChange={(e) => upload(e.target.files?.[0])} />
            {!data.canEdit && <span className="pill">View only{p.status === 'released' ? ': released' : ''}</span>}
          </div>
          <div className="tw" ref={grid}>
            <table className="marks-grid">
              <thead><tr><th>#</th><th>Student</th><th>Adm. No.</th>{data.questions.map((q) => <th key={q.sn} title={q.name || ''} style={{ textAlign: 'center' }}>Q{q.sn}<div className="small muted">/ {q.max}</div></th>)}<th style={{ textAlign: 'right' }}>Total<div className="small muted">/ {p.totalMarks}</div></th><th style={{ textAlign: 'center' }}>Absent</th></tr></thead>
              <tbody>{shown.map((s) => {
                const i = data.students.indexOf(s);
                return (
                  <tr key={s.id}>
                    <td className="muted">{i + 1}</td><td>{s.name}</td><td className="muted">{s.admissionNo}</td>
                    {data.questions.map((q, j) => {
                      const v = rows[s.id]?.[q.sn] ?? ''; const bad = problem(q, v);
                      return <td key={q.sn} style={{ padding: 4 }}><input data-cell={`${i}-${j}`} inputMode="decimal" aria-label={`${s.name} question ${q.sn}`} aria-invalid={!!bad} title={bad || undefined}
                        disabled={!data.canEdit || absent[s.id]} value={v} onChange={(e) => set(s.id, q.sn, e.target.value)} onKeyDown={(e) => move(e, i, j)} onFocus={(e) => e.target.select()}
                        style={{ width: 64, textAlign: 'center', ...(bad ? { borderColor: 'var(--bad)', color: 'var(--bad)' } : {}) }} /></td>;
                    })}
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{absent[s.id] ? <span className="pill sm warn">ABS</span> : totals[s.id] == null ? <span className="muted">—</span> : fmtMark(totals[s.id])}</td>
                    <td style={{ textAlign: 'center' }}><input type="checkbox" aria-label={`${s.name} was absent`} checked={!!absent[s.id]} disabled={!data.canEdit} onChange={(e) => toggleAbsent(s.id, e.target.checked)} /></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      )}
      {editQs && <QuestionsEditor paperId={paperId} questions={data.questions} topicList={data.topicList || []} onClose={() => setEditQs(false)} onSaved={() => { setEditQs(false); load(); onSaved?.(); }} />}
    </Modal>
  );
}

// The questions of a paper and their marks, set before any mark is typed. One line for a paper marked as a whole.
function QuestionsEditor({ paperId, questions, topicList, onClose, onSaved }) {
  const toast = useToast();
  const [list, setList] = useState(questions.map((q) => ({ name: q.name || '', max: String(q.max), topic: q.topic || '' })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = list.reduce((t, q) => t + (Number(q.max) || 0), 0);
  const change = (i, k, v) => setList((l) => l.map((q, j) => (j === i ? { ...q, [k]: v } : q)));
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.put(`/academic/papers/${paperId}/questions`, { questions: list.map((q, i) => ({ sn: i + 1, name: q.name, maxMarks: readMark(q.max), topic: q.topic })) });
      toast(`Questions saved: out of ${Math.round(total * 100) / 100}`);
      onSaved();
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title="Questions of the paper" onClose={onClose} footer={<>
      <span className="muted small" style={{ marginRight: 'auto' }}>Out of {Math.round(total * 100) / 100}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <Btn className="p" busy={busy} onClick={save}>Save questions</Btn></>}>
      <p className="muted small">Write each question (or section) and its marks. They cannot be changed after the first marks are typed. Give each question its topic, so that each pupil's weak topics show in Pupil progress.</p>
      <datalist id="paper-topics">{topicList.map((t) => <option key={t} value={t} />)}</datalist>
      <ErrorNote error={error} />
      <div className="tw">
        <table>
          <thead><tr><th>#</th><th>Question or section</th><th>Marks</th><th>Topic</th><th /></tr></thead>
          <tbody>{list.map((q, i) => (
            <tr key={i}>
              <td className="muted">Q{i + 1}</td>
              <td><input aria-label={`Question ${i + 1} name`} value={q.name} maxLength={120} placeholder={`Question ${i + 1}`} onChange={(e) => change(i, 'name', e.target.value)} /></td>
              <td><input aria-label={`Question ${i + 1} marks`} inputMode="decimal" value={q.max} style={{ width: 70 }} onChange={(e) => change(i, 'max', e.target.value)} /></td>
              <td><input aria-label={`Question ${i + 1} topic`} list="paper-topics" value={q.topic} maxLength={160} onChange={(e) => change(i, 'topic', e.target.value)} /></td>
              <td>{list.length > 1 && <button className="btn sm" aria-label={`Remove question ${i + 1}`} onClick={() => setList((l) => l.filter((_, j) => j !== i))}>Remove</button>}</td>
            </tr>))}</tbody>
        </table>
      </div>
      {list.length < 30 && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setList((l) => [...l, { name: '', max: '10', topic: '' }])}>Add a question</button>}
    </Modal>
  );
}
