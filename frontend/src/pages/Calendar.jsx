// Holiday program and Excel import pieces (2026-12-04: the page itself is now School year and calendar). Originally: School calendar (2026-11-24): the Head Master writes the terms, declares holidays, and makes the program for the classes that stay.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorNote, Icon, Loading, Modal } from '../components/ui';

const dshow = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const LEVELS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6'];

export function HolidayModal({ id, onClose, toast }) {
  const [g, setG] = useState(null);
  const [error, setError] = useState('');
  const [levels, setLevels] = useState(['P4', 'P5', 'P6', 'P7']);
  const [it, setIt] = useState({ day: '', start: '08:00', end: '10:00', activity: '', place: '', classId: '' });
  const load = useCallback(() => api.get(`/calendar/holidays/${id}`).then((x) => { setG(x); setError(''); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const run = (p) => p.then(() => load()).catch((e) => setError(e.message));
  if (!g) return <Modal title="Holiday" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Loading />}</Modal>;
  const draft = g.program?.status === 'draft', pub = g.program?.status === 'published', w = g.canWrite;
  return (
    <Modal wide title={`${g.holiday.name} · ${dshow(g.holiday.fromDate)} to ${dshow(g.holiday.toDate)}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <ErrorNote error={error} />
      {!g.program && w && (
        <div className="stack">
          <b>Which classes stay at school?</b>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>{LEVELS.map((l) => <label key={l} className="small"><input type="checkbox" checked={levels.includes(l)} onChange={(e) => setLevels(e.target.checked ? [...levels, l] : levels.filter((x) => x !== l))} /> {l}</label>)}</div>
          <div><button className="btn p" onClick={() => run(api.put(`/calendar/holidays/${id}/program`, { levels }))}>Open the program</button></div>
        </div>)}
      {!g.program && !w && <p className="small muted">No program yet.</p>}
      {g.program && <>
        <p><span className={`pill ${pub ? 'ok' : 'warn'}`}>{g.program.status}</span> Staying: <b>{g.classes.map((c) => c.name).join(', ')}</b>{g.students != null && <> · <b>{g.students}</b> pupils</>}</p>
        <div className="tw"><table className="stafftable"><thead><tr><th>Day</th><th>Time</th><th>Activity</th><th>Class</th><th>Place</th><th /></tr></thead>
          <tbody>{g.items.map((i) => <tr key={i.id}><td>{dshow(i.day)}</td><td>{i.start}–{i.end}</td><td><b>{i.activity}</b></td><td>{i.className}</td><td>{i.place || ''}</td>
            <td>{draft && w && <button className="btn sm" onClick={() => run(api.post(`/calendar/holidays/${id}/items/${i.id}/remove`))}>Remove</button>}</td></tr>)}
            {!g.items.length && <tr><td colSpan={6} className="small muted">No activity yet.</td></tr>}</tbody></table></div>
        {draft && w && <div className="stack" style={{ marginTop: 12 }}>
          <b>Add an activity</b>
          <div className="fg">
            <label>Day<input type="date" min={g.holiday.fromDate} max={g.holiday.toDate} value={it.day} onChange={(e) => setIt({ ...it, day: e.target.value })} /></label>
            <label>From<input type="time" value={it.start} onChange={(e) => setIt({ ...it, start: e.target.value })} /></label>
            <label>To<input type="time" value={it.end} onChange={(e) => setIt({ ...it, end: e.target.value })} /></label>
            <label>Activity<input value={it.activity} onChange={(e) => setIt({ ...it, activity: e.target.value })} placeholder="e.g. Mathematics revision" /></label>
            <label>Class<select value={it.classId} onChange={(e) => setIt({ ...it, classId: e.target.value })}><option value="">All who stay</option>{g.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Place<input value={it.place} onChange={(e) => setIt({ ...it, place: e.target.value })} /></label>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn" onClick={() => run(api.post(`/calendar/holidays/${id}/items`, it).then(() => setIt({ ...it, activity: '' })))}>Add</button>
            <button className="btn p" onClick={() => run(api.post(`/calendar/holidays/${id}/publish`).then(() => toast('Program published')))}>Publish the program</button>
          </div>
        </div>}
      </>}
    </Modal>
  );
}

// Import from Excel (2026-12-03): step 1 reads the file and shows what it understood and every mistake with its row;
// step 2 (Save) uploads the same file again and saves it. Nothing is saved before the person presses Save.
export function ImportTerms({ school, onClose, onSaved }) {
  const [file, setFile] = useState(null);
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (f, check) => {
    const res = await fetch(`/api/calendar/excel?${check ? 'check=1&' : ''}${school ? `school=${school}` : ''}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'The file could not be read.');
    return out;
  };
  const pick = async (f) => {
    setFile(f); setR(null); setError('');
    if (!f) return;
    setBusy(true);
    try { setR(await send(f, true)); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { const out = await send(file, false); if (out.saved) onSaved(); else setR(out); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="cal cal-add">
      <header className="cal-addhead">
        <button type="button" className="btn sm" onClick={onClose}>‹ Back to the calendar</button>
        <div><h1>Import terms and holidays from Excel</h1></div>
      </header>
      <div className="cal-card cal-formpage">
      <p className="small muted" style={{ marginTop: 0 }}>Use the file from <b>Download Excel</b>. It has three sheets: Terms, Holidays and Program. The system reads it first and shows what it understood. Nothing is saved until you press Save.</p>
      <label className="btn filepick"><Icon name="upload" />{file ? file.name : 'Choose the Excel file'}
        <input type="file" accept=".xlsx" style={{ display: 'none' }} onChange={(e) => { pick(e.target.files?.[0] || null); e.target.value = ''; }} /></label>
      <ErrorNote error={error} />
      {busy && !r && <p className="small muted">Reading the file…</p>}
      {r && <div className="stack" style={{ marginTop: 12 }}>
        {r.lines.length > 0 && <div className="tw"><table><thead><tr><th>#</th><th>What the system understood</th></tr></thead><tbody>{r.lines.map((l, i) => <tr key={i}><td>{i + 1}</td><td style={{ whiteSpace: 'normal' }}>{l}</td></tr>)}</tbody></table></div>}
        {r.errors.length > 0 ? (
          <div><b style={{ color: 'var(--danger, #b3261e)' }}>{r.errors.length} thing{r.errors.length === 1 ? '' : 's'} to fix in the file</b>
            <div className="tw" style={{ marginTop: 6 }}><table><thead><tr><th>Sheet</th><th>Row</th><th>What to fix</th></tr></thead>
              <tbody>{r.errors.map((e, i) => <tr key={i}><td>{e.sheet}</td><td>{e.row}</td><td style={{ whiteSpace: 'normal' }}>{e.message}</td></tr>)}</tbody></table></div>
            <p className="small muted">Fix these in Excel, save the file, and choose it again.</p></div>
        ) : <p className="small"><span className="pill ok">Ready</span> {r.summary.terms} term{r.summary.terms === 1 ? '' : 's'}, {r.summary.holidays} holiday{r.summary.holidays === 1 ? '' : 's'}, {r.summary.activities} activit{r.summary.activities === 1 ? 'y' : 'ies'}. Press Save to put them in the calendar.</p>}
      </div>}
      <div className="cal-addfoot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !r || !r.ok} onClick={save}>{busy ? 'Please wait…' : 'Save to the calendar'}</button></div>
      </div>
    </div>
  );
}
