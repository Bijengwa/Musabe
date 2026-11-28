// Bring students, guardians and old fee payments across from B-SMART.
// The file is checked first. Nothing is saved until Import. Practice students (no fees, no receipts, no marks) can be removed first.
import { useState } from 'react';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { useSchools, useScope } from '../../layout/scope';
import { Empty, ErrorNote, PageHead, Panel, useToast } from '../../components/ui';

export default function Bsmart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  const school = user.scope === 'all' ? (scope || schools[0]?.id || '') : user.school?.id;
  const [preview, setPreview] = useState(null);
  const [file, setFile] = useState(null);
  const [practice, setPractice] = useState(null);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const send = async (path) => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api${path}?school=${school}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': file.name }, body: file });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Import failed');
      return d;
    } catch (e) { setError(e.message); return null; }
    finally { setBusy(false); }
  };
  const runPreview = async () => { const d = await send('/bsmart/preview'); if (d) setPreview(d); };
  const runImport = async () => { const d = await send('/bsmart/import'); if (d) { toast(`${d.created} new, ${d.updated} updated, ${d.payments} payments`); setPreview(null); } };
  const loadPractice = async () => {
    setError('');
    try { setPractice((await api.get(`/bsmart/practice?school=${school}`)).students); setPicked({}); }
    catch (e) { setError(e.message); }
  };
  const remove = async () => {
    const ids = Object.entries(picked).filter(([, on]) => on).map(([id]) => Number(id));
    try {
      const d = await api.post('/bsmart/practice/remove', { schoolId: Number(school), ids, confirm: 'REMOVE' });
      toast(`Removed ${d.removed}`); loadPractice();
    } catch (e) { setError(e.message); }
  };

  return (
    <>
      <PageHead title="B-SMART import" sub="Excel or CSV. Columns are matched by name (admission number, student name, class, guardian, phone, amount, date). See the list of expected columns in docs/bsmart-import.md. Check the file, then import. Remove practice students first if this school still has test names." />
      <ErrorNote error={error} />
      <Panel title="1. File">
        <input type="file" accept=".xlsx,.csv" onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); }} />
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" disabled={!file || busy || !school} onClick={runPreview}>Check file</button>
          <button className="btn p" disabled={!preview || busy} onClick={runImport}>Import</button>
        </div>
      </Panel>
      {preview && (
        <Panel title="2. What will happen" flush>
          {preview.errors?.length ? <ErrorNote error={preview.errors.join(' ')} /> : null}
          {!preview.students?.length ? <Empty>No students found in the file.</Empty> : (
            <div className="tw"><table>
              <thead><tr><th>Admission</th><th>Name</th><th>Class</th><th></th><th>Guardians</th><th>Payments</th><th>Notes</th></tr></thead>
              <tbody>{preview.students.slice(0, 200).map((s, i) => (
                <tr key={i}><td>{s.admissionNo}</td><td>{s.name}</td><td>{s.className}</td><td>{s.action}</td><td>{s.guardians.length}</td><td>{s.payments.length}</td><td>{[...s.warnings, ...s.guardianErrors].join(' ')}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="muted" style={{ padding: 12 }}>{preview.notInFileCount} active students in this school are not in the file. They are not deleted by the import.</p>
        </Panel>
      )}
      <Panel title="Practice students">
        <p>These students have no receipt, no fee payment and no exam mark. Tick the ones that are fake test names, then remove them. Real children who have never paid are in this list too, so read the names.</p>
        <button className="btn" onClick={loadPractice}>Show them</button>
        {practice && (
          <>
            <div className="tw"><table>
              <thead><tr><th /><th>Admission</th><th>Name</th></tr></thead>
              <tbody>{practice.map((s) => (
                <tr key={s.id}><td><input type="checkbox" checked={!!picked[s.id]} onChange={(e) => setPicked({ ...picked, [s.id]: e.target.checked })} /></td><td>{s.admissionNo}</td><td>{s.name}</td></tr>
              ))}</tbody>
            </table></div>
            <button className="btn danger" onClick={remove}>Remove ticked students</button>
          </>
        )}
      </Panel>
    </>
  );
}
