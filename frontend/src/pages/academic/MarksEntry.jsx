// Typing exam marks on the screen (2026-12-08): the whole class, one box per question, no Excel needed.
// Halves and decimals are allowed (7.5, 6.25; a comma works too). Enter / arrow keys move between boxes.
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
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const toast = useToast();
  const grid = useRef(null);

  const load = useCallback(() => api.get(`/academic/papers/${paperId}/marks`).then((d) => {
    setData(d);
    setRows(Object.fromEntries(d.students.map((s) => [s.id, Object.fromEntries(d.questions.map((q) => [q.sn, fmtMark(s.marks?.[q.sn])]))])));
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
    for (const s of data.students) for (const q of data.questions) if (problem(q, rows[s.id]?.[q.sn])) n += 1;
    return n;
  }, [data, rows]);
  const filled = data ? data.students.filter((s) => totals[s.id] != null).length : 0;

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
      const out = data.students.map((s) => ({ studentId: s.id, marks: Object.fromEntries(data.questions.map((q) => [q.sn, rows[s.id]?.[q.sn] ?? ''])) }))
        .filter((r) => Object.values(r.marks).some((v) => String(v).trim() !== ''));
      if (!out.length) { toast('Type at least one mark'); return; }
      const d = await api.put(`/academic/papers/${paperId}/marks`, { rows: out });
      toast(`Marks saved for ${d.saved} student${d.saved === 1 ? '' : 's'}`);
      await load(); onSaved?.();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const close = () => { if (dirty && !window.confirm('Close without saving the marks you typed?')) return; onClose(); };

  const p = data?.paper;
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
            <span className="muted small">Halves and decimals are allowed, for example 7.5. Leave a box empty if the student was absent. Enter moves down.</span>
            {!data.canEdit && <span className="pill">View only{p.status === 'released' ? ': released' : ''}</span>}
          </div>
          <div className="tw" ref={grid}>
            <table className="marks-grid">
              <thead><tr><th>#</th><th>Student</th><th>Adm. No.</th>{data.questions.map((q) => <th key={q.sn} title={q.name || ''} style={{ textAlign: 'center' }}>Q{q.sn}<div className="small muted">/ {q.max}</div></th>)}<th style={{ textAlign: 'right' }}>Total<div className="small muted">/ {p.totalMarks}</div></th></tr></thead>
              <tbody>{shown.map((s) => {
                const i = data.students.indexOf(s);
                return (
                  <tr key={s.id}>
                    <td className="muted">{i + 1}</td><td>{s.name}</td><td className="muted">{s.admissionNo}</td>
                    {data.questions.map((q, j) => {
                      const v = rows[s.id]?.[q.sn] ?? ''; const bad = problem(q, v);
                      return <td key={q.sn} style={{ padding: 4 }}><input data-cell={`${i}-${j}`} inputMode="decimal" aria-label={`${s.name} question ${q.sn}`} aria-invalid={!!bad} title={bad || undefined}
                        disabled={!data.canEdit} value={v} onChange={(e) => set(s.id, q.sn, e.target.value)} onKeyDown={(e) => move(e, i, j)} onFocus={(e) => e.target.select()}
                        style={{ width: 64, textAlign: 'center', ...(bad ? { borderColor: 'var(--bad)', color: 'var(--bad)' } : {}) }} /></td>;
                    })}
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{totals[s.id] == null ? <span className="muted">—</span> : fmtMark(totals[s.id])}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
