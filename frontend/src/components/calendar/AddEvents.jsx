// The page where a school fills its calendar: one table, one event per row. Rows are typed here or come from Excel,
// and every row is checked by the server before anything is saved. Saving never publishes: the events are drafts or
// go to the Assistant Director.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { ErrorNote, Icon, useConfirm } from '../ui';
import { CATEGORIES } from './model';

const CHOICES = [['study', 'Academic / Terms'], ['academic', 'Examinations / Sets'], ['parents', "Parents' Events"], ['activity', 'School Activities'],
  ['ceremony', 'Ceremonies / Graduation'], ['holiday', 'Holidays / Breaks'], ['staff', 'Staff Events'], ['admission', 'Admissions'], ['other', 'Other']];
const FIELDS = ['title', 'category', 'startsOn', 'endsOn', 'startTime', 'endTime', 'audience', 'place', 'note', 'term'];
const EMPTY_ROWS = 5;

const clean = (r) => Object.fromEntries(FIELDS.map((k) => [k, r[k] ?? '']));
const blank = (r) => FIELDS.every((k) => !String(r[k] ?? '').trim());
const bad = (r) => !blank(r) && Object.keys(r.errors || {}).length > 0;
const included = (r) => !blank(r) && (!r.duplicate || r.allowDuplicate);

// One input of a cell, with what is wrong with it written underneath.
function Field({ row, n, field, label, onChange }) {
  const value = row[field] ?? '';
  const error = blank(row) ? null : row.errors?.[field];
  const common = { value, onChange: (e) => onChange(field, e.target.value), className: error ? 'bad' : '', 'aria-invalid': !!error, 'aria-label': `${label}, row ${n}` };
  let input;
  if (field === 'category') {
    input = (
      <select {...common}>
        {!CATEGORIES[value] && <option value={value}>{value ? `Unknown: ${value}` : 'Category…'}</option>}
        {CATEGORIES[value] && !CHOICES.some(([k]) => k === value) && <option value={value}>{CATEGORIES[value][0]}</option>}
        {CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    );
  } else if (field === 'term') {
    const known = ['', '1', '2'].includes(String(value));
    input = <select {...common}>{!known && <option value={value}>Unknown: {value}</option>}<option value="">No term</option><option value="1">Term 1</option><option value="2">Term 2</option></select>;
  } else if (field === 'startsOn' || field === 'endsOn') {
    // A value that is not a date stays visible as text until it is corrected.
    input = <input {...common} type={!value || /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : 'text'} />;
  } else {
    const hint = { title: 'Name of the event', note: 'Description (optional)', startTime: 'From', endTime: 'To', audience: 'Everyone', place: 'Venue' }[field];
    input = <input {...common} maxLength={field === 'note' ? 600 : 120} placeholder={hint} />;
  }
  return <>{input}{error && <small>{error}</small>}</>;
}

export function AddEvents({ school, schoolName, year, onBack, onDone, onMore }) {
  const next = useRef(0);
  const fresh = (r = {}) => { next.current += 1; return { ...r, id: next.current, allowDuplicate: false }; };
  const [rows, setRows] = useState(() => Array.from({ length: EMPTY_ROWS }, (_, i) => ({ id: -i - 1, allowDuplicate: false })));
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);   // bumps after an edit, to check the rows again
  const edits = useRef(0);
  const latest = useRef(rows);
  const picker = useRef(null);
  const confirm = useConfirm();
  const filled = rows.filter((r) => !blank(r));

  useEffect(() => { latest.current = rows; });
  useEffect(() => {
    if (!version) return undefined;
    const at = version;
    const t = setTimeout(async () => {
      const sent = latest.current.filter((r) => !blank(r));
      if (!sent.length) { setChecking(false); return; }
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

  // Closing the browser tab with unsaved rows asks first.
  const dirty = filled.length > 0;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const recheck = () => { edits.current += 1; setChecking(true); setVersion(edits.current); };
  const change = (id, field, value) => { setRows((now) => now.map((r) => (r.id === id ? { ...r, [field]: value } : r))); recheck(); };
  const remove = (id) => { setRows((now) => now.filter((r) => r.id !== id)); recheck(); };
  const addRow = () => setRows((now) => [...now, fresh()]);
  const upload = async (file) => {
    if (!file) return;
    setReading(true); setError('');
    try {
      const res = await fetch(`/api/calendar/events/import/read?year=${year}&school=${school}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The file could not be read.');
      const read = out.rows.map((r) => fresh(r));
      setRows((now) => [...now.filter((r) => !blank(r)), ...read]);
      recheck();
    } catch (e) { setError(e.message); } finally { setReading(false); }
  };
  const back = async () => {
    if (dirty && !(await confirm({ title: 'Leave without saving?', body: `The ${filled.length} row${filled.length === 1 ? '' : 's'} on this page will be lost.`, ok: 'Leave', danger: true }))) return;
    onBack();
  };

  const going = rows.filter(included);
  const wrong = rows.filter(bad).length;
  const doubles = filled.filter((r) => r.duplicate).length;
  const ready = going.length > 0 && !going.some(bad) && !checking && !busy && !reading;
  const save = async (submit) => {
    setBusy(true); setError('');
    try {
      const out = await api.post('/calendar/events/import', { schoolId: school, year, submit, rows: going.map((r) => ({ ...clean(r), allowDuplicate: r.allowDuplicate })) });
      onDone(`${out.added} event${out.added === 1 ? '' : 's'} saved${out.submitted ? ' and sent for approval' : ' as draft'}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };

  const cell = (r, n, field, label) => <Field row={r} n={n} field={field} label={label} onChange={(f, v) => change(r.id, f, v)} />;

  return (
    <div className="cal cal-add">
      <header className="cal-addhead">
        <button type="button" className="btn sm" onClick={back}>‹ Back to the calendar</button>
        <div><h1>Add events</h1><p>{schoolName} · Academic year {year}</p></div>
      </header>

      <div className="cal-addbar">
        <button type="button" className="btn p" disabled={reading} onClick={() => picker.current?.click()}><Icon name="upload" />{reading ? 'Reading…' : 'Upload Excel'}</button>
        <input ref={picker} type="file" accept=".xlsx" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        <a className="btn" href={`/api/calendar/events/template.xlsx?year=${year}&school=${school}`}><Icon name="down" />Download Excel template</a>
        <button type="button" className="btn" onClick={addRow}><Icon name="plus" />Add row</button>
        {onMore && <button type="button" className="btn" onClick={onMore}>One event with more options</button>}
        <p className="cal-sum" role="status">
          <b>{filled.length} event{filled.length === 1 ? '' : 's'}</b>
          {wrong > 0 && <span className="warn">{wrong} with mistakes</span>}
          {doubles > 0 && <span className="warn">{doubles} possible duplicate{doubles === 1 ? '' : 's'}</span>}
          {checking && <span>Checking…</span>}
        </p>
      </div>
      <p className="small muted">Type in the table or upload an Excel file. Audience is Parents, Students, Teachers or Staff (empty means everyone). Leave the times empty for a whole day.</p>

      <div className="cal-card cal-tablecard">
        <table className="cal-table">
          <colgroup><col className="c-n" /><col className="c-title" /><col className="c-cat" /><col className="c-date" /><col className="c-time" /><col className="c-aud" /><col className="c-x" /></colgroup>
          <thead><tr><th>#</th><th>Event and description</th><th>Category and term</th><th>Start and end date</th><th>Time</th><th>Audience and venue</th><th><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const n = i + 1;
              return (
                <tr key={r.id} className={bad(r) ? 'bad' : !blank(r) && r.duplicate && !r.allowDuplicate ? 'skip' : ''}>
                  <td className="c-n">{n}</td>
                  <td data-label="Event">
                    {cell(r, n, 'title', 'Event title')}{cell(r, n, 'note', 'Description')}
                    {!blank(r) && r.duplicate && (
                      <label className="checkline"><input type="checkbox" checked={r.allowDuplicate} onChange={(e) => setRows((now) => now.map((x) => (x.id === r.id ? { ...x, allowDuplicate: e.target.checked } : x)))} />
                        {r.duplicate === 'file' ? 'Written twice.' : 'Already on the calendar.'} Save anyway</label>
                    )}
                  </td>
                  <td data-label="Category">{cell(r, n, 'category', 'Category')}{cell(r, n, 'term', 'Term')}</td>
                  <td data-label="Dates">{cell(r, n, 'startsOn', 'Start date')}{cell(r, n, 'endsOn', 'End date')}</td>
                  <td data-label="Time">{cell(r, n, 'startTime', 'Start time')}{cell(r, n, 'endTime', 'End time')}</td>
                  <td data-label="Audience, venue">{cell(r, n, 'audience', 'Target audience')}{cell(r, n, 'place', 'Venue')}</td>
                  <td className="c-x"><button type="button" className="btn sm" onClick={() => remove(r.id)} aria-label={`Remove row ${n}`}><Icon name="trash" /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button type="button" className="btn sm" onClick={addRow}><Icon name="plus" />Add row</button>
      </div>

      <ErrorNote error={error} />
      <div className="cal-addfoot">
        <span className="small muted">Nothing is published until the Assistant Director approves the calendar.</span>
        <button type="button" className="btn" disabled={!ready} onClick={() => save(false)}>Save {going.length || ''} as draft</button>
        <button type="button" className="btn p" disabled={!ready} onClick={() => save(true)}>Save and send for approval</button>
      </div>
    </div>
  );
}
