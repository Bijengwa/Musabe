// Import the events of a school year from Excel: choose the file, check and correct every row, then save.
// Nothing is saved before "Save", and saving never publishes: the events are drafts or go to the Assistant Director.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import { ErrorNote, Icon, Modal } from '../ui';
import { CATEGORIES } from './model';

const CHOICES = [['study', 'Academic / Terms'], ['academic', 'Examinations / Sets'], ['parents', "Parents' Events"], ['activity', 'School Activities'],
  ['ceremony', 'Ceremonies / Graduation'], ['holiday', 'Holidays / Breaks'], ['staff', 'Staff Events'], ['admission', 'Admissions'], ['other', 'Other']];
const FIELDS = [['title', 'Event title'], ['category', 'Category'], ['startsOn', 'Start date'], ['endsOn', 'End date'], ['startTime', 'Start time'], ['endTime', 'End time'],
  ['audience', 'Target audience'], ['place', 'Venue'], ['note', 'Description'], ['term', 'Term']];

const clean = (r) => Object.fromEntries(FIELDS.map(([k]) => [k, r[k] ?? '']));
const included = (r) => !r.duplicate || r.allowDuplicate;
const bad = (r) => Object.keys(r.errors || {}).length > 0;

function Cell({ row, field, label, onChange }) {
  const value = row[field] ?? '';
  const error = row.errors?.[field];
  const set = (e) => onChange(field, e.target.value);
  const common = { value, onChange: set, className: error ? 'bad' : '', 'aria-invalid': !!error, 'aria-label': `${label}, row ${row.row}` };
  let input;
  if (field === 'category') {
    input = (
      <select {...common}>
        {!CATEGORIES[value] && <option value={value}>{value ? `Unknown: ${value}` : 'Choose…'}</option>}
        {CATEGORIES[value] && !CHOICES.some(([k]) => k === value) && <option value={value}>{CATEGORIES[value][0]}</option>}
        {CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    );
  } else if (field === 'startsOn' || field === 'endsOn') {
    // A value that is not a date stays visible as text until it is corrected.
    input = <input {...common} type={!value || /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : 'text'} />;
  } else input = <input {...common} maxLength={field === 'note' ? 600 : 120} placeholder={field === 'audience' ? 'Everyone' : field.endsWith('Time') ? '--:--' : ''} />;
  return <label className={`f-${field}`}>{label}{input}{error && <small>{error}</small>}</label>;
}

export function ImportEvents({ school, schoolName, year, onClose, onDone }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const edits = useRef(0);
  const [version, setVersion] = useState(0);   // bumps after an edit, to check the rows again

  const upload = async (file) => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`/api/calendar/events/import/read?year=${year}&school=${school}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The file could not be read.');
      setRows(out.rows.map((r) => ({ ...r, id: r.row, allowDuplicate: false })));
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const latest = useRef(rows);
  useEffect(() => { latest.current = rows; });
  useEffect(() => {
    if (!version) return undefined;
    const at = version;
    const t = setTimeout(async () => {
      const sent = latest.current;
      if (!sent?.length) { setChecking(false); return; }
      try {
        const out = await api.post('/calendar/events/import/check', { schoolId: school, year, rows: sent.map(clean) });
        if (edits.current !== at) return;   // edited again meanwhile: the next check answers
        setRows((now) => now.map((r) => { const i = sent.findIndex((x) => x.id === r.id); return i < 0 ? r : { ...r, errors: out.rows[i].errors, duplicate: out.rows[i].duplicate }; }));
        setError('');
      } catch (e) { setError(e.message); }
      setChecking(false);
    }, 600);
    return () => clearTimeout(t);
  }, [version, school, year]);

  const recheck = () => { edits.current += 1; setChecking(true); setVersion(edits.current); };
  const change = (id, field, value) => { setRows((now) => now.map((r) => (r.id === id ? { ...r, [field]: value } : r))); recheck(); };
  const remove = (id) => { setRows((now) => now.filter((r) => r.id !== id)); recheck(); };

  const list = rows || [];
  const going = list.filter(included);
  const wrong = list.filter(bad).length;
  const doubles = list.filter((r) => r.duplicate).length;
  const ready = going.length > 0 && !going.some(bad) && !checking && !busy;
  const save = async (submit) => {
    setBusy(true); setError('');
    try {
      const out = await api.post('/calendar/events/import', { schoolId: school, year, submit, rows: going.map((r) => ({ ...clean(r), allowDuplicate: r.allowDuplicate })) });
      onDone(`${out.added} event${out.added === 1 ? '' : 's'} imported${out.submitted ? ' and sent for approval' : ' as draft'}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };
  const template = <a className="btn sm" href={`/api/calendar/events/template.xlsx?year=${year}&school=${school}`}><Icon name="down" />Download Excel template</a>;

  return createPortal(
    <Modal wide title={`Import events · ${schoolName} · ${year}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      {rows && <>
        <button className="btn" disabled={!ready} onClick={() => save(false)}>Save {going.length} as draft</button>
        <button className="btn p" disabled={!ready} onClick={() => save(true)}>Save and send for approval</button>
      </>}
    </>}>
      <div className="cal-import">
        {!rows ? <>
          <p>1. Download the template and write one event on each row. 2. Upload it here. 3. Check the rows before anything is saved.</p>
          <p>{template}</p>
          <label>The filled Excel file (.xlsx)<input type="file" accept=".xlsx" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
          {busy && <p className="small muted">Reading the file…</p>}
        </> : <>
          <p className="cal-sum" role="status">
            <b>{list.length} rows</b><span className={wrong ? 'warn' : ''}>{wrong} with mistakes</span><span className={doubles ? 'warn' : ''}>{doubles} possible duplicates</span>
            <span>{checking ? 'Checking…' : `${going.length} will be saved`}</span>
            <button type="button" className="btn sm cal-push" onClick={() => { setRows(null); setError(''); }}>Choose another file</button>
          </p>
          <ol>
            {list.map((r) => (
              <li key={r.id} className={bad(r) ? 'bad' : r.duplicate && !r.allowDuplicate ? 'skip' : ''}>
                <header>
                  <b>Row {r.row}</b>
                  {r.duplicate && (
                    <label className="checkline"><input type="checkbox" checked={r.allowDuplicate} onChange={(e) => setRows((now) => now.map((x) => (x.id === r.id ? { ...x, allowDuplicate: e.target.checked } : x)))} />
                      {r.duplicate === 'file' ? 'Twice in this file.' : 'Already on the calendar.'} Import anyway</label>
                  )}
                  <button type="button" className="btn sm cal-push" onClick={() => remove(r.id)}>Remove row</button>
                </header>
                <div className="cal-import-grid">{FIELDS.map(([k, l]) => <Cell key={k} row={r} field={k} label={l} onChange={(f, v) => change(r.id, f, v)} />)}</div>
              </li>
            ))}
          </ol>
        </>}
        <ErrorNote error={error} />
      </div>
    </Modal>,
    document.body,
  );
}
