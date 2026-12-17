// Topic plan (2026-11-30): the teacher writes the topics of a subject that has no syllabus; the Academic Master approves them.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Empty, ErrorNote, Icon, Loading, Modal, useConfirm, useToast } from './ui';

const STATUS = { none: ['', 'Not written yet'], draft: ['info', 'Draft'], submitted: ['warn', 'Waiting for the Academic Master'], returned: ['bad', 'Returned'], approved: ['ok', 'Approved'], syllabus: ['ok', 'Syllabus loaded'] };
export const PlanPill = ({ status }) => <span className={`pill ${STATUS[status]?.[0] || ''}`}>{STATUS[status]?.[1] || status}</span>;

// A small bar for the Topics tab: shows where the plan is and opens the editor.
export function PlanBar({ subjectId, onChanged }) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => api.get(`/plans/${subjectId}`).then(setD).catch(() => setD(null)), [subjectId]);
  useEffect(() => { load(); }, [load]);
  if (!d || d.status === 'syllabus' || (d.status === 'approved' && !d.canAdd)) return null;
  const label = d.status === 'none' ? 'Write the topics' : d.status === 'draft' ? 'Continue the draft' : d.status === 'returned' ? 'Correct and send again' : d.status === 'submitted' ? (d.canReturn ? 'Review' : 'View') : d.canAdd ? 'Add topics' : 'Open';
  return (
    <>
      <div className="row" style={{ alignItems: 'center', gap: 10, margin: '0 0 12px', flexWrap: 'wrap' }}>
        <PlanPill status={d.status} />
        <span className="small muted grow">
          {d.status === 'none' && 'This subject has no syllabus. Write the main topics and sub topics you will teach and send them to the Academic Master. When approved, they become the syllabus and the progress bar starts.'}
          {d.status === 'draft' && 'Your topics are saved but not sent yet.'}
          {d.status === 'submitted' && 'Sent. You can write lessons meanwhile. The progress bar starts when the topics are approved.'}
          {d.status === 'returned' && `The Academic Master asks you to change: ${d.note || ''}`}
          {d.status === 'approved' && 'Approved. The topics are the syllabus. You can add more topics.'}
        </span>
        <button className="btn sm p" onClick={() => setOpen(true)}>{label}</button>
      </div>
      {open && <PlanEditor subjectId={subjectId} onClose={() => setOpen(false)} onChanged={() => { load(); onChanged?.(); }} />}
    </>
  );
}

const blank = () => ({ main: '', sub: '', periods: '' });

export function PlanEditor({ subjectId, onClose, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [d, setD] = useState(null);
  const [rows, setRows] = useState([]);
  const [fresh, setFresh] = useState([blank()]);        // new lines after approval
  const [note, setNote] = useState('');
  const [returning, setReturning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { const x = await api.get(`/plans/${subjectId}`); setD(x); setRows(x.rows?.length ? x.rows.map((r) => ({ main: r.main, sub: r.sub || '', periods: r.periods ?? '' })) : [blank()]); } catch (e) { setError(e.message); }
  }, [subjectId]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Modal title="Topics" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Loading rows={4} columns={3} />}</Modal>;

  const editable = d.canEdit || d.canReturn || d.canApprove;      // the grid is open to typing
  const list = d.canAdd ? fresh : rows;
  const setList = d.canAdd ? setFresh : setRows;
  const setCell = (i, k, v) => setList((l) => l.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const addRow = () => setList((l) => [...l, { main: l[l.length - 1]?.main || '', sub: '', periods: '' }]);
  const delRow = (i) => setList((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : [blank()]));
  const lines = list.filter((r) => r.main.trim() || r.sub.trim());

  const run = async (fn, ok) => {
    setBusy(true); setError('');
    try { await fn(); if (ok) toast.success(ok); onChanged?.(); } catch (e) { setError(e.message); toast.error(e.message); } finally { setBusy(false); }
  };
  const save = () => run(async () => { await api.put(`/plans/${subjectId}`, { rows: lines }); await load(); }, 'Draft saved');
  const submit = async () => {
    if (!(await confirm({ title: 'Send to the Academic Master?', body: 'After you send, you cannot change the topics until the Academic Master answers.', ok: 'Send' }))) return;
    await run(async () => { await api.post(`/plans/${subjectId}/submit`, { rows: lines }); await load(); }, 'Sent to the Academic Master');
  };
  const approve = async () => {
    if (!(await confirm({ title: 'Approve these topics?', body: `${lines.length} line${lines.length === 1 ? '' : 's'} will become the syllabus of ${d.subject.level} ${d.subject.name}. The progress bar starts. The teacher cannot change them after this; you can add more later.`, ok: 'Approve' }))) return;
    await run(async () => { await api.post(`/plans/${subjectId}/approve`, { rows: lines }); await load(); }, 'Approved. The topics are now the syllabus.');
  };
  const giveBack = () => run(async () => { await api.post(`/plans/${subjectId}/return`, { note }); setReturning(false); await load(); }, 'Returned to the teacher');
  const add = () => run(async () => { await api.post(`/plans/${subjectId}/add-topics`, { rows: lines }); setFresh([blank()]); await load(); }, 'Topics added');
  const upload = async (f) => {
    if (!f) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/plans/${subjectId}/parse`, { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(f.name).slice(0, 200) }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The file could not be read.');
      setList((l) => [...l.filter((x) => x.main.trim() || x.sub.trim()), ...j.rows]);
      toast.success(`${j.rows.length} lines read from the file. Check them, then save.`);
    } catch (e) { setError(e.message); toast.error(e.message); } finally { setBusy(false); }
  };

  const inp = { width: '100%', minWidth: 0 };
  const footer = (
    <>
      <button className="btn" onClick={onClose}>Close</button>
      {d.canEdit && <button className="btn" disabled={busy || !lines.length} onClick={save}>Save draft</button>}
      {d.canEdit && !d.canApprove && <button className="btn p" disabled={busy || !lines.length} onClick={submit}>Send to the Academic Master</button>}
      {d.canReturn && <button className="btn danger" disabled={busy} onClick={() => setReturning(true)}>Return</button>}
      {d.canApprove && <button className="btn p" disabled={busy || !lines.length} onClick={approve}>Approve</button>}
      {d.canAdd && <button className="btn p" disabled={busy || !lines.length} onClick={add}>Add these topics</button>}
    </>
  );
  return (
    <Modal wide title={`Topics · ${d.subject.level} ${d.subject.name}`} onClose={onClose} footer={footer}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}><PlanPill status={d.status} />{d.submittedBy && <span className="small muted">Sent by {d.submittedBy}</span>}</div>
        {d.status === 'returned' && d.note && <div className="small" style={{ borderLeft: '3px solid var(--warn, #d97706)', paddingLeft: 10 }}>The Academic Master asks you to change: {d.note}</div>}
        {d.status === 'submitted' && !d.canReturn && <p className="small muted" style={{ margin: 0 }}>These topics are with the Academic Master. You cannot change them now.</p>}
        {d.canReturn && <p className="small muted" style={{ margin: 0 }}>You may fix a line before you approve, or return the plan with a note.</p>}
        {(d.status === 'approved' || d.status === 'syllabus') && d.topics.length > 0 && (
          <div className="tw" style={{ maxHeight: '32vh', overflow: 'auto' }}><table><thead><tr><th>No.</th><th>Main topic</th><th>Sub topic</th><th className="n">Periods</th></tr></thead>
            <tbody>{d.topics.map((t, i) => <tr key={i}><td>{t.no}</td><td>{t.main}</td><td>{t.main === t.text ? '' : t.text}</td><td className="n">{t.periods ?? ''}</td></tr>)}</tbody></table></div>
        )}
        {(editable || d.canAdd) && (
          <>
            {d.canAdd && <h4 style={{ margin: '4px 0' }}>Add more topics</h4>}
            <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <a className="linkbtn small" href="/api/plans/template.xlsx" download>Download the Excel template</a>
              <label className="btn sm" style={{ cursor: 'pointer' }}><Icon name="excel" /> Upload Excel
                <input type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} /></label>
              <span className="small muted">One line per sub topic. Leave Main topic empty to use the one above.</span>
            </div>
            <div className="tw" style={{ maxHeight: '44vh', overflow: 'auto' }}>
              <table style={{ minWidth: 640 }}>
                <thead><tr><th>#</th><th>Main topic</th><th>Sub topic</th><th className="n">Periods</th><th /></tr></thead>
                <tbody>{list.map((r, i) => (
                  <tr key={i}>
                    <td style={{ verticalAlign: 'top' }}>{i + 1}</td>
                    <td style={{ minWidth: 220 }}><input style={inp} value={r.main} maxLength={120} onChange={(e) => setCell(i, 'main', e.target.value)} aria-label="Main topic" /></td>
                    <td style={{ minWidth: 240 }}><input style={inp} value={r.sub} maxLength={160} onChange={(e) => setCell(i, 'sub', e.target.value)} aria-label="Sub topic" /></td>
                    <td style={{ width: 90 }}><input style={inp} inputMode="numeric" value={r.periods} onChange={(e) => setCell(i, 'periods', e.target.value.replace(/\D/g, '').slice(0, 3))} aria-label="Periods" /></td>
                    <td><button type="button" className="btn sm danger" onClick={() => delRow(i)} aria-label="Remove this line">Remove</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div><button type="button" className="btn sm" onClick={addRow}><Icon name="plus" /> Add a line</button></div>
          </>
        )}
        {!editable && !d.canAdd && d.status === 'submitted' && rows.some((r) => r.main) && (
          <div className="tw" style={{ maxHeight: '44vh', overflow: 'auto' }}><table><thead><tr><th>Main topic</th><th>Sub topic</th><th className="n">Periods</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td>{r.main}</td><td>{r.sub}</td><td className="n">{r.periods}</td></tr>)}</tbody></table></div>
        )}
        {!editable && !d.canAdd && !rows.some((r) => r.main) && d.topics.length === 0 && <Empty>No topics yet.</Empty>}
        {returning && (
          <div className="stack" style={{ gap: 6 }}>
            <label>What must the teacher change?<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} autoFocus /></label>
            <div className="row"><button className="btn" onClick={() => setReturning(false)}>Cancel</button><button className="btn p danger-bg" disabled={busy || note.trim().length < 3} onClick={giveBack}>Return to the teacher</button></div>
          </div>
        )}
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

// For the Academic Master: plans waiting for an answer.
export function PendingPlans({ onChanged }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);
  const load = useCallback(() => api.get('/plans/pending').then((x) => setList(x.plans)).catch(() => setList([])), []);
  useEffect(() => { load(); }, [load]);
  if (!list.length) return null;
  return (
    <>
      <div style={{ border: '1px solid var(--line, rgba(255,255,255,.14))', borderRadius: 10, padding: '10px 14px', margin: '0 0 14px' }}>
        <b>{list.length} topic plan{list.length === 1 ? '' : 's'} waiting for you</b>
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>{list.map((p) => (
          <div key={p.subjectId} className="row" style={{ alignItems: 'center', gap: 10 }}>
            <span className="grow">{p.level} · {p.subject} <span className="muted small">by {p.by || 'a teacher'} · {p.lines} line{p.lines === 1 ? '' : 's'}</span></span>
            <button className="btn sm p" onClick={() => setOpen(p.subjectId)}>Review</button>
          </div>))}</div>
      </div>
      {open && <PlanEditor subjectId={open} onClose={() => setOpen(null)} onChanged={() => { load(); onChanged?.(); }} />}
    </>
  );
}
