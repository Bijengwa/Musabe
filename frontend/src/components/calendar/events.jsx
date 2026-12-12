// One calendar item, and the form to add or change an event: each is a page of its own. Only the "are you sure" questions are dialogs.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import { ErrorNote, Modal, useConfirm, useToast } from '../ui';
import { APPROVAL, AUDIENCE, CATEGORIES, LEVELS, STATUS, audienceText, categoryName, longDay, statusOf, times } from './model';

const over = (node) => createPortal(node, document.body);

// Quick starts: they only fill the form, which can then be changed. Nothing is saved until Save.
const TEMPLATES = [
  ['Examination set', { title: 'Set examinations', category: 'academic', audience: ['students', 'teachers'] }],
  ['Mock examination', { title: 'Mock examinations', category: 'academic', audience: ['students', 'teachers', 'parents'] }],
  ['Opening day', { title: 'Opening day', category: 'term', audience: ['students', 'teachers', 'parents'] }],
  ["Parents' visiting day", { title: "Parents' visiting day", category: 'parents', startTime: '09:00', endTime: '15:00', audience: ['parents', 'students', 'teachers'] }],
  ["Parents' meeting", { title: "Parents' meeting", category: 'parents', startTime: '09:00', endTime: '12:00', audience: ['parents', 'teachers'] }],
  ['Sports day', { title: 'Sports day', category: 'sports', audience: ['students', 'teachers', 'parents'] }],
  ['Graduation', { title: 'Graduation', category: 'ceremony', startTime: '09:00', endTime: '14:00', audience: ['parents', 'students', 'teachers'] }],
  ['Staff meeting', { title: 'Staff meeting', category: 'staff', startTime: '14:00', endTime: '16:00', audience: ['teachers', 'staff'] }],
  ['Admission interviews', { title: 'Admission interviews', category: 'admission', startTime: '08:00', endTime: '13:00', audience: ['teachers'] }],
];

function CancelOrDelete({ item, refId, kind, onClose, onDone }) {
  const [scope, setScope] = useState('one');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cancel = kind === 'cancel';
  const go = async () => {
    setBusy(true); setError('');
    try {
      if (cancel) await api.post(`/calendar/events/${refId}/cancel`, { reason, scope });
      else await api.del(`/calendar/events/${refId}?scope=${scope}`);
      onDone(cancel ? 'Event cancelled' : 'Event deleted');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return over(
    <Modal title={`${cancel ? 'Cancel' : 'Delete'} "${item.title}"`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Keep it</button><button className={`btn ${cancel ? 'p' : 'danger-bg'}`} disabled={busy} onClick={go}>{cancel ? 'Cancel the event' : 'Delete'}</button></>}>
      <p>{cancel ? 'It stays on the calendar, marked as cancelled.' : 'It is removed from the calendar. To keep a trace, cancel it instead.'}</p>
      {item.seriesId && (
        <label>Which days?<select value={scope} onChange={(e) => setScope(e.target.value)}><option value="one">Only this day</option><option value="series">This and all later repeats</option></select></label>
      )}
      {cancel && <label>Why is it cancelled?<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} autoFocus /></label>}
      <ErrorNote error={error} />
    </Modal>,
  );
}

export function EventDetails({ item, feed, onClose, onEdit, onChanged, onProgram, onDay }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [ask, setAsk] = useState(null);
  const [error, setError] = useState('');
  // The row this person may change: of the one school shown, or any row of a shared event for the Assistant Director.
  const refId = item.refs[0]?.id;
  const may = item.kind === 'event' && (item.shared ? feed.canShare : feed.canWrite);
  const done = (message) => { toast.success(message); setAsk(null); onChanged(); onClose(); };
  const upload = async (file) => {
    if (!file) return;
    setError('');
    const res = await fetch(`/api/calendar/events/${refId}/files`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { setError(out.error || 'The file was not saved.'); return; }
    toast.success('File added'); onChanged();
  };
  const removeFile = async (f) => {
    if (!(await confirm({ title: `Remove ${f.name}?`, body: 'The file is deleted from this event.', ok: 'Remove', danger: true }))) return;
    try { await api.del(`/calendar/files/${f.id}`); onChanged(); } catch (e) { setError(e.message); }
  };
  const row = (label, value) => (value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null);
  return (
    <div className="cal cal-add">
      <header className="cal-addhead">
        <button type="button" className="btn sm" onClick={onClose}>‹ Back to the calendar</button>
        <div><h1>{item.title}</h1><p>{feed.schools[0].name}</p></div>
      </header>
      <div className="cal-card cal-formpage">
      <dl className="cal-details">
        {row('When', item.startsOn === item.endsOn ? `${longDay(item.startsOn)} · ${times(item)}` : `${longDay(item.startsOn)} to ${longDay(item.endsOn)} · ${times(item)}`)}
        {row('Category', categoryName(item))}
        {row('School', `${feed.schools[0].name}${item.shared ? ' (an event shared with other schools)' : ''}`)}
        {row('Term', item.term ? `Term ${item.term}` : '')}
        {row('For', audienceText(item))}
        {row('Venue', item.place)}
        {row('Description', item.note)}
        {row('Status', STATUS[statusOf(item, feed.today)])}
        {row('Cancelled because', item.cancelReason)}
        {row('Approval', APPROVAL[item.approval])}
        {item.kind === 'event' && row('Repeats', item.recurrence === 'weekly' ? 'Every week' : item.recurrence === 'monthly' ? 'Every month' : '')}
        {item.kind === 'event' && row('Reminder', item.remindDays ? `${item.remindDays} day${item.remindDays === 1 ? '' : 's'} before` : 'None')}
        {item.kind === 'event' && row('Parents', item.audience.length && !item.audience.includes('parents') ? 'Not shown to parents' : item.notify ? 'Shown and told' : 'Shown, not told')}
      </dl>
      {item.kind !== 'event' && <p className="small muted">{item.kind === 'exam' ? 'These days come from the exam timetable.' : 'These days come from the terms and holidays (the ••• menu → Terms and holidays).'}</p>}
      {item.kind === 'event' && (item.files.length > 0 || may) && (
        <div className="stack">
          <b>Attachments</b>
          {item.files.map((f) => (
            <div key={f.id} className="row">
              <a href={`/api/calendar/files/${f.id}`}>{f.name}</a><span className="small muted">{Math.ceil(f.size / 1024)} KB</span>
              {may && <button className="btn sm" onClick={() => removeFile(f)}>Remove</button>}
            </div>
          ))}
          {!item.files.length && <span className="small muted">No files.</span>}
          {may && <label>Add a PDF or Word file (under 1.5 MB)<input type="file" accept=".pdf,.docx" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>}
        </div>
      )}
      <ErrorNote error={error} />
        <div className="cal-addfoot">
          {may && <button className="btn danger" onClick={() => setAsk('delete')}>Delete</button>}
          {may && !item.cancelled && <button className="btn" onClick={() => setAsk('cancel')}>Cancel event</button>}
          {item.holidayId && <button className="btn" onClick={() => { onClose(); onProgram(item.holidayId); }}>Holiday program</button>}
          <button className="btn" onClick={() => { onClose(); onDay(item.startsOn); }}>See the day</button>
          {may && <button className="btn p" onClick={() => onEdit(item)}>Edit</button>}
        </div>
      </div>
      {ask && <CancelOrDelete item={item} refId={refId} kind={ask} onClose={() => setAsk(null)} onDone={done} />}
    </div>
  );
}

export function EventForm({ item, day, feed, school, onClose, onSaved }) {
  const shared = feed.canShare;
  const [f, setF] = useState(() => (item ? {
    title: item.title, category: item.category, startsOn: item.startsOn, endsOn: item.endsOn, allDay: !item.startTime, startTime: item.startTime || '08:00', endTime: item.endTime || '10:00',
    place: item.place || '', audience: item.audience, levels: item.levels, residence: item.residence || '', notify: item.notify, remindDays: item.remindDays, note: item.note || '', term: item.term || '',
    schoolIds: item.sharedWith || item.schoolIds, recurrence: 'none', until: '',
  } : {
    title: '', category: 'study', startsOn: day, endsOn: day, allDay: true, startTime: '08:00', endTime: '10:00', place: '', audience: ['parents', 'students', 'teachers'], levels: [],
    residence: '', notify: true, remindDays: 3, note: '', term: '', schoolIds: feed.allSchools.map((s) => s.id), recurrence: 'none', until: '',
  }));
  const [scope, setScope] = useState('one');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const flip = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const series = !!item?.seriesId && scope === 'series';
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    const body = { ...f, startTime: f.allDay ? null : f.startTime, endTime: f.allDay ? null : f.endTime || null, schoolId: shared ? undefined : school, schoolIds: shared ? f.schoolIds : undefined, scope };
    try {
      if (item) await api.put(`/calendar/events/${item.refs[0].id}`, body); else await api.post('/calendar/events', body);
      onSaved(item ? 'Event changed' : 'Event added');
    } catch (er) { setError(er.message); setBusy(false); }
  };
  const check = (checked, onChange, label, key) => <label key={key} className="checkline"><input type="checkbox" checked={checked} onChange={onChange} />{label}</label>;
  const title = item ? 'Edit event' : shared ? 'Add an event shared by several schools' : `Add event · ${feed.schools[0].name}`;
  const buttons = <><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="cal-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>;
  const body = (
      <form id="cal-form" className="stack" onSubmit={save}>
        {!item && <label>Start from a template<select value="" onChange={(e) => { const t = TEMPLATES[e.target.value]?.[1]; if (t) setF((x) => ({ ...x, ...t, allDay: !t.startTime })); }}>
          <option value="">Choose (optional)</option>{TEMPLATES.map(([l], i) => <option key={l} value={i}>{l}</option>)}</select></label>}
        {item?.seriesId && <label>Change which days?<select value={scope} onChange={(e) => setScope(e.target.value)}><option value="one">Only this day</option><option value="series">This and all later repeats (dates stay)</option></select></label>}
        <label>Title<input value={f.title} maxLength={120} required onChange={(e) => set('title', e.target.value)} autoFocus /></label>
        <label>Description<textarea value={f.note} maxLength={600} rows={2} onChange={(e) => set('note', e.target.value)} /></label>
        <div className="fg">
          <label>Category<select value={f.category} onChange={(e) => set('category', e.target.value)}>{Object.entries(CATEGORIES).filter(([k]) => k !== 'break').map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></label>
          <label>Venue<input value={f.place} maxLength={120} onChange={(e) => set('place', e.target.value)} /></label>
        </div>
        <div className="fg">
          <label>Start date<input type="date" required disabled={series} value={f.startsOn} onChange={(e) => setF((x) => ({ ...x, startsOn: e.target.value, endsOn: x.endsOn < e.target.value ? e.target.value : x.endsOn }))} /></label>
          <label>End date<input type="date" required disabled={series} value={f.endsOn} min={f.startsOn} onChange={(e) => set('endsOn', e.target.value)} /></label>
          {!f.allDay && <label>Start time<input type="time" required value={f.startTime} onChange={(e) => set('startTime', e.target.value)} /></label>}
          {!f.allDay && <label>End time<input type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} /></label>}
        </div>
        {check(f.allDay, (e) => set('allDay', e.target.checked), 'All-day event')}
        {shared && (
          <fieldset className="cal-set"><legend>Schools (two or more). Each school gets its own copy.</legend>
            {feed.allSchools.map((s) => check(f.schoolIds.includes(s.id), () => flip('schoolIds', s.id), s.name, s.id))}
          </fieldset>
        )}
        <fieldset className="cal-set"><legend>Target audience (none ticked means everyone)</legend>
          {AUDIENCE.map(([k, l]) => check(f.audience.includes(k), () => flip('audience', k), l, k))}
        </fieldset>
        <fieldset className="cal-set"><legend>Classes (none ticked means every class)</legend>
          {LEVELS.map((l) => check(f.levels.includes(l), () => flip('levels', l), l, l))}
        </fieldset>
        <div className="fg">
          <label>Term (optional)<select value={f.term} onChange={(e) => set('term', e.target.value)}><option value="">None</option><option value={1}>Term 1</option><option value={2}>Term 2</option></select></label>
          <label>Student group<select value={f.residence} onChange={(e) => set('residence', e.target.value)}><option value="">All pupils</option><option value="boarding">Boarding only</option><option value="day">Day pupils only</option></select></label>
          <label>Reminder<select value={f.remindDays} onChange={(e) => set('remindDays', Number(e.target.value))}><option value={0}>No reminder</option><option value={1}>1 day before</option><option value={3}>3 days before</option><option value={7}>7 days before</option><option value={14}>14 days before</option></select></label>
          {!item && <label>Repeat<select value={f.recurrence} onChange={(e) => set('recurrence', e.target.value)}><option value="none">Does not repeat</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>}
          {!item && f.recurrence !== 'none' && <label>Repeat until<input type="date" required value={f.until} min={f.startsOn} max={`${f.startsOn.slice(0, 4)}-12-31`} onChange={(e) => set('until', e.target.value)} /></label>}
        </div>
        {check(f.notify, (e) => set('notify', e.target.checked), "Tell parents in their app (only when 'Parents' or everyone is the audience)")}
        <p className="small muted">{shared ? 'An event for several institutions is published at once.' : 'The calendar of the year becomes a draft until the Assistant Director approves it.'} Attach files after saving, from the event details.</p>
        <ErrorNote error={error} />
      </form>
  );
  return (
    <div className="cal cal-add">
      <header className="cal-addhead">
        <button type="button" className="btn sm" onClick={onClose}>‹ Back</button>
        <div><h1>{title}</h1></div>
      </header>
      <div className="cal-card cal-formpage">{body}<div className="cal-addfoot">{buttons}</div></div>
    </div>
  );
}
