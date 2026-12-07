// Teaching dashboard of a teacher. Only the classes, subjects and students given to this person.
// Lessons are recorded per class level (for example P6); the streams (Blue, Green) are ticked inside the form.
import OwnTopics from '../components/owntopics';
import { PlanBar } from '../components/plan';
import { ReportBar, useReportPeriod } from '../components/teachingreport';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLive } from '../live';
import { Empty, ErrorNote, Icon, Loading, Modal, Panel, useToast } from '../components/ui';

export const Bar = ({ pct, tone }) => (
  <div style={{ background: 'var(--line, #e5e7eb)', borderRadius: 6, height: 8, minWidth: 80 }} title={pct == null ? 'No syllabus loaded' : `${pct}%`}>
    <div style={{ width: `${pct || 0}%`, height: 8, borderRadius: 6, background: tone || (pct >= 70 ? 'var(--ok, #16a34a)' : pct >= 40 ? 'var(--warn, #d97706)' : 'var(--bad, #dc2626)') }} />
  </div>
);
const dayText = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '—');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// "P6 GREEN" in level P6 -> "GREEN"
const streamOf = (name, level) => (name || '').replace(new RegExp(`^${level}\\s*`), '').trim() || 'All';

export function useMyTeaching() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get('/teaching/me').then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useLive(['teaching', 'academic', 'class'], load);
  return { d, error, load };
}

// One row per class level and subject. The streams stay inside the row.
export function groupAssignments(assignments) {
  const map = new Map();
  for (const a of assignments) {
    const k = `${a.level}:${a.subjectId}`;
    if (!map.has(k)) map.set(k, { key: k, level: a.level, subjectId: a.subjectId, subject: a.subject, streams: [], students: 0, percents: [], lastLesson: null });
    const g = map.get(k);
    g.streams.push({ classId: a.classId, stream: streamOf(a.className, a.level), students: a.students });
    g.students += a.students;
    if (a.percent != null) g.percents.push(a.percent);
    if (a.lastLesson && (!g.lastLesson || a.lastLesson > g.lastLesson)) g.lastLesson = a.lastLesson;
  }
  return [...map.values()].map((g) => ({ ...g, percent: g.percents.length ? Math.round(g.percents.reduce((x, y) => x + y, 0) / g.percents.length) : null }));
}

// Timetable lessons joined per class level, subject and period: one row with all its streams.
function groupLessons(list, levelOf) {
  const map = new Map();
  for (const l of list) {
    const level = levelOf.get(l.classId) || '';
    const k = `${l.day}|${level}|${l.subjectId}|${l.period}`;
    if (!map.has(k)) map.set(k, { key: k, day: l.day, level, subjectId: l.subjectId, subject: l.subject, period: l.period, room: l.room, streams: [] });
    map.get(k).streams.push({ classId: l.classId, stream: streamOf(l.className, level), written: !!l.written });
  }
  return [...map.values()].map((r) => ({ ...r, writtenCount: r.streams.filter((s) => s.written).length, allWritten: r.streams.every((s) => s.written) }));
}

const statGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 14 };
const statCard = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--r)', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 };
const statLabel = { fontSize: 12, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.06em' };
const statValue = { fontSize: 26, fontWeight: 600, fontVariantNumeric: 'tabular-nums' };
const statSub = { fontSize: 12.5, color: 'var(--muted)' };
function Stat({ label, value, sub, warn }) {
  return (
    <div style={{ ...statCard, borderColor: warn ? 'var(--warn, #d97706)' : undefined }}>
      <span style={statLabel}>{label}</span>
      <span style={statValue}>{value}</span>
      <span style={statSub}>{sub}</span>
    </div>
  );
}

function Streams({ streams, showWritten }) {
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {streams.map((s) => <span key={s.classId} className={`pill ${showWritten && s.written ? 'ok' : ''}`}>{s.stream}{showWritten && s.written ? ' ✓' : ''}</span>)}
    </span>
  );
}

function LessonTable({ rows, actLabel, onAct }) {
  return (
    <div className="tw"><table>
      <thead><tr><th>Day</th><th>Period</th><th>Class</th><th>Subject</th><th>Streams</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.key}>
          <td>{dayText(r.day)}</td><td>{r.period}</td><td><b>{r.level}</b></td><td>{r.subject}</td>
          <td><Streams streams={r.streams} showWritten /></td>
          <td>{r.allWritten ? <span className="pill ok">Recorded</span> : r.writtenCount ? <span className="pill warn">{r.writtenCount} of {r.streams.length} recorded</span> : <span className="pill">Not recorded</span>}</td>
          <td>{!r.allWritten && <button className="btn sm p" onClick={() => onAct(r)}>{actLabel}</button>}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

// ---------- record a lesson (one class level, ticked streams) ----------
// What can be done in one lesson (2026-11-29): more than one thing can be ticked, with these rules:
// - Test stands alone.
// - When absent, only work that needs no teacher can be left (quiz, discussion, homework).
// - A topic taught goes with quiz, discussion, homework, revision, practical.
const LEFT_WORK = ['quiz', 'discussion', 'homework'];
const kindBlocked = (k, chosen) => {
  if (chosen.includes(k)) return '';
  if (chosen.includes('test')) return 'A test stands alone';
  if (k === 'test' && chosen.length) return 'A test stands alone';
  if (chosen.includes('absent') && !LEFT_WORK.includes(k)) return 'Needs you in the room';
  if (k === 'absent' && chosen.some((c) => !LEFT_WORK.includes(c))) return 'You cannot be absent and do this';
  return '';
};
const checkRow = { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 8, textAlign: 'left', cursor: 'pointer' };
const checkBox = { width: 'auto', margin: 0, flex: 'none' };

export function LessonForm({ d, preset, onClose, onSaved }) {
  const toast = useToast();
  const groups = useMemo(() => groupAssignments(d.assignments), [d.assignments]);
  const first = groups.find((g) => g.level === preset?.level && g.subjectId === preset?.subjectId) || groups[0];
  const [groupKey, setGroupKey] = useState(first?.key || '');
  const [picked, setPicked] = useState(() => new Set((first?.streams || []).map((s) => s.classId)));
  const [f, setF] = useState({ day: preset?.day || d.today, period: preset?.period || '', topicId: '', mainTopic: '', subTopic: '', topicDone: false, understanding: '', absentReason: '', schoolTestId: '' });
  const [kinds, setKinds] = useState(['taught']);
  const [file, setFile] = useState(null);
  const [topics, setTopics] = useState([]);
  const [topicsReady, setTopicsReady] = useState(false);
  const [own, setOwn] = useState([]);
  const [busy, setBusy] = useState(false);
  const [capNote, setCapNote] = useState(false);
  const group = groups.find((g) => g.key === groupKey);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  // Streams already recorded for this day and period (today's timetable is the only one loaded here).
  const done = new Set(d.todayLessons.filter((l) => l.written && group && l.subjectId === group.subjectId && f.day === d.today && l.period === Number(f.period)).map((l) => l.classId));
  const firstClass = group?.streams[0]?.classId;
  useEffect(() => {
    if (!firstClass || !group) return;
    setTopicsReady(false);
    api.get(`/teaching/class/${firstClass}/subject/${group.subjectId}`)
      .then((x) => { setTopics(x.topics || []); setOwn(x.own || []); }).catch(() => { setTopics([]); setOwn([]); }).finally(() => setTopicsReady(true));
  }, [firstClass, group?.subjectId]);
  const changeGroup = (k) => {
    const g = groups.find((x) => x.key === k);
    setGroupKey(k); setPicked(new Set((g?.streams || []).map((s) => s.classId)));
    setF((x) => ({ ...x, topicId: '', mainTopic: '', subTopic: '', topicDone: false }));
  };
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleKind = (k) => setKinds((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));
  const absent = kinds.includes('absent');
  const taught = kinds.includes('taught');
  const isTest = kinds.includes('test');
  const noSyllabus = topicsReady && topics.length === 0;
  // The percentage can never go above 100: the number is cut as it is typed.
  const setUnderstanding = (raw) => {
    const digits = String(raw).replace(/\D/g, '').slice(0, 3);
    if (digits === '') { setCapNote(false); return set('understanding', ''); }
    const n = Math.min(100, Number(digits));
    setCapNote(Number(digits) > 100);
    set('understanding', String(n));
  };
  const upload = async (fl) => {
    const r = await fetch('/api/teaching/files', { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(fl.name).slice(0, 200) }, body: fl });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'The file could not be saved.');
    return j.id;
  };
  const pickFile = (fl) => {
    if (!fl) return setFile(null);
    if (!/\.(pdf|docx)$/i.test(fl.name)) { toast.error('Only PDF or Word (.docx) files are accepted.'); return setFile(null); }
    if (fl.size > 1.5 * 1024 * 1024) { toast.error('The file is too big. Keep it under 1.5 MB.'); return setFile(null); }
    setFile(fl);
  };
  const submit = async (e) => {
    e.preventDefault();
    const ids = (group?.streams || []).map((s) => s.classId).filter((id) => picked.has(id) && !done.has(id));
    if (!kinds.length) return toast.error('Choose what happened in the lesson.');
    if (!ids.length) return toast.error('Choose at least one stream.');
    if (!absent && !f.topicId && noSyllabus && f.mainTopic.trim().length < 3) return toast.error('This subject has no syllabus topics. Write the main topic you taught.');
    if (f.subTopic.trim() && !f.mainTopic.trim()) return toast.error('Write the main topic as well as the sub topic.');
    if (taught && !file) return toast.error('Upload the summary of what you taught (PDF or Word file).');
    setBusy(true);
    try {
      const fileId = file ? await upload(file) : null;
      for (const classId of ids) {
        await api.post('/teaching/lessons', { ...f, kinds, fileId, classId, subjectId: group.subjectId, period: f.period ? Number(f.period) : null, topicId: f.topicId ? Number(f.topicId) : null,
          understanding: f.understanding === '' ? null : Number(f.understanding), schoolTestId: f.schoolTestId ? Number(f.schoolTestId) : null });
      }
      toast.success(ids.length === 1 ? 'Lesson recorded' : `Lesson recorded for ${ids.length} streams`); onSaved();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Record a lesson" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="lesson-form" disabled={busy || !group}>{busy ? 'Saving…' : 'Save lesson'}</button></>}>
      <form id="lesson-form" className="stack" onSubmit={submit}>
        <div className="fg">
          <label>Class and subject
            <select required value={groupKey} onChange={(e) => changeGroup(e.target.value)}>
              {groups.map((g) => <option key={g.key} value={g.key}>{g.level} · {g.subject}</option>)}
            </select>
          </label>
          <label>Day<input type="date" required value={f.day} max={d.today} onChange={(e) => set('day', e.target.value)} /></label>
          <label>Period (from your timetable)<input type="number" min="1" max="14" value={f.period} onChange={(e) => set('period', e.target.value)} placeholder="optional" /></label>
        </div>
        {group && (
          <div>
            <div className="small muted" style={{ marginBottom: 6 }}>Streams this lesson was taught to</div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {group.streams.map((s) => {
                const isDone = done.has(s.classId);
                return (
                  <label key={s.classId} style={{ ...checkRow, border: '1px solid var(--line)', borderRadius: 8, padding: '6px 10px', opacity: isDone ? 0.6 : 1 }}>
                    <input type="checkbox" style={checkBox} disabled={isDone} checked={!isDone && picked.has(s.classId)} onChange={() => toggle(s.classId)} />
                    <span>{s.stream}</span>
                    {isDone && <span className="pill ok">Already recorded</span>}
                  </label>
                );
              })}
            </div>
          </div>
        )}
        <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="small muted" style={{ padding: 0, marginBottom: 6 }}>What happened? (tick one or more)</legend>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6 }}>
            {Object.entries(d.kinds).map(([k, l]) => {
              const why = kindBlocked(k, kinds);
              return (
                <label key={k} style={{ ...checkRow, opacity: why ? 0.45 : 1, cursor: why ? 'not-allowed' : 'pointer' }} title={why}>
                  <input type="checkbox" style={checkBox} disabled={!!why} checked={kinds.includes(k)} onChange={() => toggleKind(k)} />
                  <span>{l}</span>
                </label>
              );
            })}
          </div>
          {absent && <p className="small muted" style={{ margin: '6px 0 0' }}>You were absent. You can leave a quiz, a discussion or homework for the class. A topic, revision, a practical or a test needs you in the room.</p>}
          {isTest && <p className="small muted" style={{ margin: '6px 0 0' }}>A test stands alone. Other choices are switched off.</p>}
        </fieldset>
        {absent && (
          <label>Why were you absent?<input required value={f.absentReason} onChange={(e) => set('absentReason', e.target.value)} placeholder="Sick, permission, meeting ..." /></label>
        )}
        {!absent && (
          <>
            <label>Syllabus topic
              <select value={f.topicId} onChange={(e) => set('topicId', e.target.value)}>
                <option value="">— none / my own topic —</option>
                {topics.map((t) => <option key={t.id} value={t.id}>{t.done ? '✓ ' : ''}{t.no ? `${t.no} ` : ''}{t.text.slice(0, 90)}</option>)}
              </select>
            </label>
            {!f.topicId && (
              <div className="fg">
                <label>{noSyllabus ? 'Main topic' : 'Your own main topic (if not in the list)'}
                  <input list="own-main" value={f.mainTopic} maxLength={120} required={noSyllabus} onChange={(e) => set('mainTopic', e.target.value)} placeholder={noSyllabus ? 'e.g. Parts of a computer' : 'optional'} />
                  <datalist id="own-main">{own.map((m) => <option key={m.main} value={m.main} />)}</datalist>
                </label>
                <label>Sub topic (optional)
                  <input list="own-sub" value={f.subTopic} maxLength={160} onChange={(e) => set('subTopic', e.target.value)} placeholder="e.g. The keyboard" />
                  <datalist id="own-sub">{(own.find((m) => m.main.toLowerCase() === f.mainTopic.trim().toLowerCase())?.subs || []).map((s2) => <option key={s2.sub} value={s2.sub} />)}</datalist>
                </label>
                {noSyllabus && <span className="small muted" style={{ gridColumn: '1 / -1' }}>This subject has no syllabus yet. The topics you write here build its topic list: main topic, then sub topics.</span>}
              </div>
            )}
          </>
        )}
        {taught && (
          <label>Summary of what you taught (PDF or Word .docx, up to 1.5 MB)
            <input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => pickFile(e.target.files[0])} />
            {file && <span className="small muted">{file.name} · {Math.round(file.size / 1024)} KB</span>}
          </label>
        )}
        {!absent && (
          <>
            <div className="fg">
              <label>How well did the class understand? (0–100)
                <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={3} value={f.understanding} onChange={(e) => setUnderstanding(e.target.value)} placeholder="0 to 100" />
                {capNote && <span className="small" style={{ color: 'var(--warn, #d97706)' }}>The most you can write is 100.</span>}
              </label>
              {isTest && d.tests.length > 0 && (
                <label>School test<select value={f.schoolTestId} onChange={(e) => set('schoolTestId', e.target.value)}><option value="">— not a school test —</option>{d.tests.map((t) => <option key={t.id} value={t.id}>{t.title} ({t.endDay && t.endDay !== t.day ? `${dayText(t.day)} to ${dayText(t.endDay)}` : dayText(t.day)})</option>)}</select></label>
              )}
            </div>
            {!noSyllabus && <label style={checkRow}><input type="checkbox" style={checkBox} disabled={!f.topicId} checked={f.topicDone} onChange={(e) => set('topicDone', e.target.checked)} /><span>This topic is finished (mark it done)</span></label>}
          </>
        )}
      </form>
    </Modal>
  );
}

// ---------- one student in one subject: where he or she studied, and what is covered (2026-11-29) ----------
// A student can move from one stream to another. The topics are read against the stream the student was in at the time,
// so the teacher sees what must be caught up, and can show that the student is now covered.
const STATUS = { studied: ['ok', 'Studied'], caught_up: ['ok', 'Caught up'], catch_up: ['warn', 'Catch up'], open: ['', 'Not yet taught'] };
function StudentTrack({ student, subjectId, onClose }) {
  const toast = useToast();
  const [x, setX] = useState(null);
  const [busy, setBusy] = useState(0);
  const load = useCallback(() => api.get(`/teaching/student/${student.id}/subject/${subjectId}`).then(setX).catch((e) => setX({ error: e.message })), [student.id, subjectId]);
  useEffect(() => { load(); }, [load]);
  const cover = async (t) => {
    setBusy(t.id);
    try { await api.post('/teaching/student-cover', { studentId: student.id, subjectId, topicId: t.id }); toast.success('Marked as covered for this student'); await load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(0); }
  };
  return (
    <Modal title={student.full_name} wide onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {!x ? <Loading rows={5} columns={3} /> : x.error ? <ErrorNote error={x.error} /> : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>{x.subject} · {x.student.className} · Term {x.term.term}, {x.term.year}</p>
          <h4 style={{ margin: '0 0 6px' }}>Streams this term</h4>
          <p style={{ margin: '0 0 10px' }}>{x.streams.length ? x.streams.map((s) => `${s.stream} (${dayText(s.from)}${s.to ? ` – ${dayText(s.to)}` : ' – now'})`).join('  →  ') : 'No class history yet.'}</p>
          {x.moves.map((m) => (
            <div key={m.day} className="small" style={{ margin: '0 0 10px' }}>
              <b>Moved {m.from} → {m.to} on {dayText(m.day)}.</b>{' '}
              {m.behind > 0 && <span>{m.to} was ahead by {m.behind} topic{m.behind === 1 ? '' : 's'}: {m.catchUp.map((c) => c.no || c.text.slice(0, 40)).join(', ')}. The student must catch up. </span>}
              {m.ahead > 0 && <span>{m.from} had covered {m.ahead} topic{m.ahead === 1 ? '' : 's'} that {m.to} has not: {m.seeAgain.map((c) => c.no || c.text.slice(0, 40)).join(', ')}. The student will see them again. </span>}
              {!m.behind && !m.ahead && <span>Both streams were at the same point.</span>}
            </div>
          ))}
          <h4 style={{ margin: '14px 0 6px' }}>Syllabus for this student</h4>
          {!x.topics.length ? <Empty>No syllabus is loaded for this subject yet.</Empty> : (
            <div className="tw"><table><thead><tr><th>No.</th><th>Topic</th><th>Status</th></tr></thead>
              <tbody>{x.topics.map((t) => {
                const [tone, text] = STATUS[t.status];
                return (
                  <tr key={t.id}><td>{t.no || ''}</td><td>{t.text}</td>
                    <td><span className="row" style={{ gap: 8 }}><span className={`pill ${tone}`}>{text}</span>{t.where && t.status === 'studied' ? <span className="small muted">{t.where}</span> : null}
                      {t.status === 'catch_up' && <button className="btn sm" disabled={busy === t.id} onClick={() => cover(t)}>{busy === t.id ? 'Saving…' : 'Mark covered'}</button>}</span></td></tr>
                );
              })}</tbody></table></div>
          )}
        </>
      )}
    </Modal>
  );
}

// ---------- one class level + subject: students and syllabus of one stream at a time ----------
function GroupDetail({ g, onClose, onWrite }) {
  const [stream, setStream] = useState(g.streams[0]?.classId);
  const [stu, setStu] = useState(null);
  const [x, setX] = useState(null);
  const [tab, setTab] = useState('topics');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setX(null);
    api.get(`/teaching/class/${stream}/subject/${g.subjectId}`).then(setX).catch(() => setX({ error: true }));
  }, [stream, g.subjectId, tick]);
  return (
    <Modal title={`${g.level} · ${g.subject}`} wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn p" onClick={onWrite}>Record a lesson</button></>}>
      {g.streams.length > 1 && (
        <div className="seg" style={{ marginBottom: 10 }}>{g.streams.map((s) => <button key={s.classId} className={stream === s.classId ? 'on' : ''} onClick={() => setStream(s.classId)}>{s.stream}</button>)}</div>
      )}
      {!x ? <p className="muted">Loading…</p> : x.error ? <Empty>This class could not be opened.</Empty> : (
        <>
          <div className="seg" style={{ marginBottom: 10 }}>{[['topics', (x.total ? `Syllabus (${x.done}/${x.total})` : `Topics (${(x.own || []).length})`)], ['students', `Students (${x.students.length})`], ['lessons', 'Lessons recorded']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
          {tab === 'topics' && !x.topics.length && <PlanBar subjectId={g.subjectId} onChanged={() => setTick((n) => n + 1)} />}
          {tab === 'topics' && (!x.topics.length ? (x.own?.length ? <><p className="small muted" style={{ marginTop: 0 }}>No syllabus is loaded for this subject. These topics come from the lessons you wrote.</p><OwnTopics own={x.own} /></> : <Empty>No syllabus is loaded yet. Write the main topic and sub topic when you record a lesson, and they will be listed here.</Empty>) : (
            <div className="tw"><table><thead><tr><th>No.</th><th>Topic</th><th>Periods</th><th>Done</th></tr></thead>
              <tbody>{x.topics.map((t) => <tr key={t.id}><td>{t.no || ''}</td><td>{t.text}</td><td className="n">{t.periods || ''}</td><td>{t.done ? <span className="pill ok">Done</span> : ''}</td></tr>)}</tbody></table></div>
          ))}
          {tab === 'topics' && x.topics.length > 0 && x.own?.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Other topics you taught</h4><OwnTopics own={x.own} /></>}
          {tab === 'students' && (
            <div className="tw"><table><thead><tr><th>S/N</th><th>Admission no.</th><th>Name</th><th>Sex</th></tr></thead>
              <tbody>{x.students.map((s, i) => <tr key={s.id} onClick={() => setStu(s)} style={{ cursor: 'pointer' }}><td>{i + 1}</td><td>{s.admission_no}</td><td>{s.full_name}</td><td>{s.sex}</td></tr>)}</tbody></table></div>
          )}
          {tab === 'lessons' && (!x.lessons.length ? <Empty>No lesson recorded yet.</Empty> : (
            <div className="tw"><table><thead><tr><th>Day</th><th>What</th><th>Topic / notes</th><th>Summary</th></tr></thead>
              <tbody>{x.lessons.map((l) => <tr key={l.id}><td>{dayText(l.day)}</td><td>{l.kindLabel}{l.done ? ' · topic done' : ''}</td><td>{l.absentReason || l.topic || l.title || '—'}</td><td>{l.fileId ? <a className="linkbtn" href={`/api/teaching/files/${l.fileId}`} download>Download</a> : ''}</td></tr>)}</tbody></table></div>
          ))}
        </>
      )}
      {stu && <StudentTrack student={stu} subjectId={g.subjectId} onClose={() => setStu(null)} />}
    </Modal>
  );
}

// The teaching dashboard (also used on the Home page with compact).
export function TeacherHome({ compact }) {
  const { d, error, load } = useMyTeaching();
  const [write, setWrite] = useState(null);
  const [open, setOpen] = useState(null);
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Panel><p className="muted" style={{ margin: 0 }}>Loading…</p></Panel>;
  const groups = groupAssignments(d.assignments);
  const levelOf = new Map(d.assignments.map((a) => [a.classId, a.level]));
  const today = groupLessons(d.todayLessons, levelOf);
  const missed = groupLessons(d.missing, levelOf);
  const levels = [...new Set(groups.map((g) => g.level))];
  const students = d.classes.reduce((a, c) => a + c.students, 0);
  const toComplete = missed.length + today.filter((r) => !r.allWritten).length;
  const p = d.progress;
  const pick = (r) => setWrite({ level: r.level, subjectId: r.subjectId, day: r.day, period: r.period });
  return (
    <>
      {d.term.notOpen && <p className="small muted">Term {d.term.term} opens on {dayText(d.term.opensOn)}.</p>}
      <div style={statGrid}>
        <Stat label="My classes" value={levels.length} sub={`${plural(groups.length, 'subject')} · ${plural(d.classes.length, 'stream')}`} />
        <Stat label="Total students" value={students} sub="in all my streams" />
        <Stat label="Lessons to complete" value={toComplete} sub="today and the last 7 days" warn={toComplete > 0} />
        <Stat label={`Term ${d.term.term} syllabus`} value={p.topics ? `${Math.round((p.topicsDone / p.topics) * 100)}%` : '—'} sub={`${p.topicsDone} of ${p.topics} topics done`} />
      </div>
      {d.tests.length > 0 && (
        <Panel title="School tests" sub="Decided by the Academic Master">
          {d.tests.map((t) => <p key={t.id} style={{ margin: '4px 0' }}><b>{t.title}</b> · {t.kind === 'exam' ? 'Exam' : 'Test'} · {t.level} · {t.endDay && t.endDay !== t.day ? `${dayText(t.day)} to ${dayText(t.endDay)}` : dayText(t.day)}{t.note ? ` · ${t.note}` : ''}</p>)}
        </Panel>
      )}
      <Panel title="Today's timetable" sub={dayText(d.today)} right={<button className="btn p sm" disabled={!d.assignments.length} onClick={() => setWrite({})}><Icon name="plus" />Record a lesson</button>}>
        {!today.length ? <p className="muted" style={{ margin: 0 }}>No lesson on your timetable today.</p> : <LessonTable rows={today} actLabel="Record" onAct={pick} />}
      </Panel>
      {missed.length > 0 && (
        <Panel title="Lessons to complete" sub="On your timetable but not recorded. Record them now as compensation.">
          <LessonTable rows={missed} actLabel="Compensate" onAct={pick} />
        </Panel>
      )}
      {!compact && (
        <>
          <Panel title="My classes & subjects" sub="One row per class level. The streams are shown inside the row. Click a row to open it.">
            {!groups.length ? <Empty>No subject has been given to you yet. The Academic Master gives subjects to teachers.</Empty> : (
              <div className="tw"><table><thead><tr><th>Class</th><th>Subject</th><th>Streams</th><th className="n">Students</th><th>Syllabus done</th><th>Last lesson</th></tr></thead>
                <tbody>{groups.map((g) => (
                  <tr key={g.key} onClick={() => setOpen(g)} style={{ cursor: 'pointer' }}>
                    <td><b>{g.level}</b></td><td>{g.subject}</td>
                    <td><Streams streams={g.streams} /></td>
                    <td className="n">{g.students}</td>
                    <td><div className="row" style={{ gap: 8 }}><Bar pct={g.percent} /><span className="small">{g.percent == null ? '—' : `${g.percent}%`}</span></div></td>
                    <td>{dayText(g.lastLesson)}</td>
                  </tr>
                ))}</tbody></table></div>
            )}
          </Panel>
          {levels.length > 0 && (
            <Panel title="Subject teachers" sub="Who teaches each subject of my classes. My subjects are marked You.">
              {levels.map((lv) => {
                const cls = d.classes.find((c) => c.level === lv);
                return (
                  <div key={lv} style={{ marginBottom: 14 }}>
                    <b>{lv}</b>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8, marginTop: 6 }}>
                      {(cls?.team || []).map((t) => (
                        <div key={t.subject} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', background: t.me ? 'var(--ok-soft, #e8f5ee)' : undefined }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{t.subject}{t.me ? ' · You' : ''}</div>
                          <div className="small muted">{t.me ? 'You' : t.teacher || 'No teacher yet'}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </Panel>
          )}
          <Panel title="My teaching summary" sub={`${p.lessons} lessons recorded in Term ${d.term.term}`}>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {Object.entries(p.byKind).map(([k, n]) => <span key={k} className="pill">{d.kinds[k]}: {n}</span>)}
              {!p.lessons && <span className="muted">No lesson recorded yet this term.</span>}
            </div>
            {p.months.length > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{p.months.map((m) => `${m.month}: ${m.n}`).join(' · ')}</p>}
            <MyReport term={d.term} />
          </Panel>
        </>
      )}
      {compact && <p className="small"><Link to="/teaching">Open my teaching dashboard →</Link></p>}
      {write && <LessonForm d={d} preset={write.level ? write : null} onClose={() => setWrite(null)} onSaved={() => { setWrite(null); load(); }} />}
      {open && <GroupDetail g={open} onClose={() => setOpen(null)} onWrite={() => { setWrite({ level: open.level, subjectId: open.subjectId }); setOpen(null); }} />}
    </>
  );
}

// Download my lessons, absences and syllabus covered for a period (Excel or print).
function MyReport({ term }) {
  const [period, setPeriod] = useReportPeriod(term.opensOn, term.closesOn);
  return <div style={{ marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 6 }}><ReportBar path="me" period={period} setPeriod={setPeriod} label="My teaching report" /></div>;
}

export default function MyTeaching() {
  return <TeacherHome />;
}
