// Promotion (2026-12-03). Who passes to the next class and who repeats. The Academic Master decides (class teachers join later);
// the Head Master closes the year. The Super Admin does not see this page.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, Loading, Modal, PageHead, useConfirm, useToast } from '../components/ui';

const LABEL = { promote: 'Promote', repeat: 'Repeat', graduate: 'Graduate' };

function Decisions({ year, qs, school, canWrite, onChanged }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [level, setLevel] = useState('');
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get(`/years/${year}/decisions${qs}`).then((x) => { setD(x); setError(''); setLevel((l) => l || x.levels[0]?.level || ''); }).catch((e) => setError(e.message)), [year, qs]);
  useEffect(() => { load(); }, [load]);
  useLive(['year', 'class'], load);
  const L = d?.levels.find((x) => x.level === level);
  const choice = (s) => edits[s.id] ?? s.decision;
  const set = (s, v) => setEdits((e) => ({ ...e, [s.id]: choice(s) === v ? null : v }));
  const editedCount = Object.keys(edits).length;
  const doneWord = L?.next ? 'promote' : 'graduate';
  const markRest = () => setEdits((e) => ({ ...e, ...Object.fromEntries(L.students.filter((s) => !choice(s)).map((s) => [s.id, doneWord])) }));
  const save = async () => {
    setBusy(true);
    try {
      const decisions = Object.entries(edits).map(([studentId, decision]) => ({ studentId: Number(studentId), decision }));
      await api.put(`/years/${year}/decisions${qs}`, { decisions, schoolId: school });
      setEdits({}); toast.success('Decisions saved'); await load(); onChanged();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading rows={6} columns={4} />;
  if (!d.levels.length) return <Empty>There are no students in classes yet.</Empty>;
  return (
    <div>
      {d.noLevel > 0 && <p className="small" style={{ color: 'var(--warn, #d97706)' }}>{d.noLevel} students are in classes that have no level. The Academic Master sets the level of each class first (Students → Classes).</p>}
      <div className="seg" style={{ marginBottom: 12 }}>
        {d.levels.map((x) => <button key={x.level} className={level === x.level ? 'on' : ''} onClick={() => setLevel(x.level)}>{x.level}{x.counts.pending ? ` · ${x.counts.pending}` : ' ✓'}</button>)}
      </div>
      {L && (
        <>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <span className="small muted">{L.level}{L.next ? ` → ${L.next}` : ' is the last class: students graduate'} · {L.counts.promote + L.counts.graduate} {L.next ? 'promoted' : 'graduating'}, {L.counts.repeat} repeat, {L.counts.pending} not decided</span>
            {canWrite && <button className="btn sm" onClick={markRest}>{L.next ? 'Promote all not yet decided' : 'Graduate all not yet decided'}</button>}
          </div>
          <div className="tw"><table>
            <thead><tr><th>S/N</th><th>Admission no.</th><th>Name</th><th>Stream</th><th>Decision</th></tr></thead>
            <tbody>{L.students.map((s, i) => {
              const v = choice(s);
              return (
                <tr key={s.id}><td>{i + 1}</td><td>{s.admissionNo}</td><td>{s.name}</td><td>{s.className.replace(new RegExp(`^${L.level.replace(/(\d)/, ' ?$1')}\\s*`, 'i'), '') || '—'}</td>
                  <td>{canWrite ? (
                    <div className="seg" role="group" aria-label={`Decision for ${s.name}`}>
                      {[L.next ? 'promote' : 'graduate', 'repeat'].map((k) => <button key={k} type="button" className={v === k ? 'on' : ''} onClick={() => set(s, k)}>{LABEL[k]}</button>)}
                    </div>
                  ) : (v ? <span className={`pill ${v === 'repeat' ? 'warn' : 'ok'}`}>{LABEL[v]}</span> : <span className="muted">—</span>)}</td></tr>
              );
            })}</tbody></table></div>
          {canWrite && (
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              {editedCount > 0 && <button className="btn" onClick={() => setEdits({})}>Undo changes</button>}
              <button className="btn p" disabled={!editedCount || busy} onClick={save}>{busy ? 'Saving…' : `Save ${editedCount || ''} change${editedCount === 1 ? '' : 's'}`.replace('  ', ' ')}</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Promotion() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  const toast = useToast();
  const confirm = useConfirm();
  const school = user.scope === 'all' ? Number(scope || schools[0]?.id || 0) || undefined : undefined;
  const qs = school ? `?school=${school}` : '';
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get(`/years${qs}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [qs]);
  useEffect(() => { load(); }, [load]);
  useLive(['year'], load);
  const open = d?.open;
  const left = useMemo(() => (open ? open.students - open.decided : 0), [open]);
  const closeYear = async () => {
    if (!(await confirm({ title: `Close the year ${open.year}?`, body: 'Students marked Promote move to the next class. Students marked Repeat stay. Graduates leave school. Every student keeps the history of the classes he or she has been in. Only the Super Admin can reopen the year.', ok: `Close ${open.year}`, danger: true }))) return;
    setBusy(true);
    try {
      const r = await api.post(`/years/${open.year}/close${qs}`, { schoolId: school });
      toast.success(`Year ${r.year} closed: ${r.promote} promoted, ${r.repeat} repeat, ${r.graduate} graduated`); await load();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading rows={6} columns={4} />;
  return (
    <>
      <PageHead title="Promotion" sub="Decide after the end-of-year exams who goes to the next class and who repeats." />
      {!open ? <Empty>No school year is open.</Empty> : (
        <div className="stack" style={{ gap: 20 }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h2 style={{ margin: 0 }}>{open.year}</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>{open.decided} of {open.students} students have a decision{left > 0 ? `, ${left} to go` : '. Ready to close.'}</p>
            </div>
            {d.canClose && <button className="btn p" disabled={busy || left > 0} title={left > 0 ? 'Every student needs a decision first' : ''} onClick={closeYear}>Close {open.year}</button>}
          </div>
          <Decisions year={open.year} qs={qs} school={school} canWrite={d.canDecide} onChanged={load} />
        </div>
      )}
    </>
  );
}
