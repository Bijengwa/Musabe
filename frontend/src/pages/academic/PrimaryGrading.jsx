// Primary grading of the school (2026-12-09): where grades A, B, C and D start; below D is E.
// The Academic Master or the Head Master changes it; everyone else only reads it.
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Btn, ErrorNote, Modal, SkeletonTable, useToast } from '../../components/ui';

const PSLE = { A: 81, B: 61, C: 41, D: 21 };

export default function PrimaryGrading({ school, onClose }) {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [mins, setMins] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.get(`/academic/primary-scale?school=${school}`).then((x) => { if (live) { setS(x); setMins(x.mins); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [school]);
  const can = s?.canEdit;
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.put('/academic/primary-scale', { schoolId: Number(school), mins: Object.fromEntries(Object.entries(mins).map(([k, v]) => [k, Number(v)])) });
      toast.success('Grading saved. Marks typed from now use it; make the report cards again to use it there.');
      onClose();
    } catch (e) { setError(e.message); setBusy(false); }
  };
  const rows = mins ? ['A', 'B', 'C', 'D'].map((l, i, a) => ({ l, from: mins[l], to: i ? `${Number(mins[a[i - 1]]) - 0.01}` : '100' })) : [];
  return (
    <Modal title="Primary grading" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{can ? 'Cancel' : 'Close'}</button>
      {can && <Btn className="p" busy={busy} onClick={save}>Save grading</Btn>}</>}>
      <p className="muted small">The mark (%) where each grade starts. Below grade D is E.</p>
      <ErrorNote error={error} />
      {!mins ? (!error && <SkeletonTable rows={5} columns={3} />) : (
        <>
          <div className="tw">
            <table>
              <thead><tr><th>Grade</th><th>From mark %</th><th>Up to</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.l}>
                    <td><b>{r.l}</b></td>
                    <td><input aria-label={`Grade ${r.l} from mark`} type="number" min="1" max="100" step="0.5" value={r.from} disabled={!can} style={{ width: 90 }}
                      onChange={(e) => setMins((m) => ({ ...m, [r.l]: e.target.value }))} /></td>
                    <td className="muted">{r.to}</td>
                  </tr>))}
                <tr><td><b>E</b></td><td className="muted">0</td><td className="muted">{Number(mins.D) - 0.01}</td></tr>
              </tbody>
            </table>
          </div>
          {can && <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => setMins({ ...s.standard })}>Use A 75, B 65, C 50, D 40</button>
            <button type="button" className="btn" onClick={() => setMins({ ...PSLE })}>Use NECTA PSLE (A 81, B 61, C 41, D 21)</button>
          </div>}
        </>)}
    </Modal>
  );
}
