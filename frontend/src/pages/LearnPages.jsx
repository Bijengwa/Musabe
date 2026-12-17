// The six academic screens that used to say "later": year, class, students to watch,
// exam marks (no new paper is created here), question bank, support plans.
// Primary and both secondaries use the same screens. The question bank only saves a question
// that is tagged to a syllabus topic (and, when chosen, a subtopic).
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, PageHead, Panel, SkeletonTable, useToast } from '../components/ui';
import MessageIcon from '../components/MessageIcon';
import { useAcademicYear } from '../academicYear';

function useSchool() {
  const { user, can } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  const school = user.scope === 'all' ? (scope || schools[0]?.id || '') : String(user.school?.id || '');
  return { school: school ? String(school) : '', user, can };
}

function YearFilters({ year, setYear, term, setTerm }) {
  return (
    <div className="filters">
      <label>Year <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value) || year)} style={{ width: 90 }} /></label>
      {setTerm && <label>Term <select value={term} onChange={(e) => setTerm(Number(e.target.value))}><option value={1}>Term 1</option><option value={2}>Term 2</option></select></label>}
    </div>
  );
}

export function YearProgress() {
  const { school, user } = useSchool();
  const [year, setYear] = useState(null);
  useAcademicYear(school, year, setYear);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const toast = useToast();
  const load = useCallback(() => {
    if (!school || !year) return;
    api.get(`/learn/year?school=${school}&year=${year}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
  }, [school, year]);
  useEffect(() => { load(); }, [load]);
  const announce = async (e) => {
    e.preventDefault();
    try {
      await api.post('/learn/announcements', { schoolId: Number(school), title, body });
      setTitle(''); setBody(''); toast('Parents of this school can see the announcement');
    } catch (err) { toast(err.message); }
  };
  const canAnnounce = ['head', 'second', 'sadmin', 'super', 'director'].includes(user.role);
  return (
    <>
      <PageHead title="Year progress" sub="Lessons, released results and open support plans for the year. The same screen for primary and secondary." />
      <YearFilters year={year} setYear={setYear} />
      <ErrorNote error={error} />
      {!d ? <SkeletonTable rows={3} columns={4} /> : (
        <Panel flush>
          <div className="tw"><table>
            <thead><tr><th>Term</th><th>Lessons written</th><th>Released papers</th><th>Average</th><th>Students with marks</th></tr></thead>
            <tbody>{d.terms.map((t) => <tr key={t.term}><td>Term {t.term}</td><td>{t.lessons}</td><td>{t.papers}</td><td>{t.average == null ? '—' : `${t.average}%`}</td><td>{t.studentsWithMarks}</td></tr>)}</tbody>
          </table></div>
          <p className="muted" style={{ padding: 12 }}>Support plans still open: {d.supportOpen}</p>
        </Panel>
      )}
      {canAnnounce && (
        <Panel title="Announcement to parents">
          <form className="stack" onSubmit={announce}>
            <label>Title <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} /></label>
            <label>Message <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} required maxLength={500} /></label>
            <button className="btn p"><MessageIcon size={16} /> Send to the parents' app</button>
          </form>
        </Panel>
      )}
    </>
  );
}

export function ClassProgress() {
  const { school } = useSchool();
  const [year, setYear] = useState(null);
  useAcademicYear(school, year, setYear);
  const [term, setTerm] = useState(1);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!school || !year) return;
    api.get(`/learn/classes?school=${school}&year=${year}&term=${term}`).then((x) => { setRows(x.classes); setError(''); }).catch((e) => setError(e.message));
  }, [school, year, term]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageHead title="Class progress" sub="Every class in the school, primary and secondary: students, lessons and the average of released results." />
      <YearFilters year={year} setYear={setYear} term={term} setTerm={setTerm} />
      <ErrorNote error={error} />
      <Panel flush>{!rows ? <SkeletonTable rows={6} columns={5} /> : !rows.length ? <Empty>No classes yet.</Empty> : (
        <div className="tw"><table>
          <thead><tr><th>Class</th><th>Level</th><th>Students</th><th>Lessons</th><th>Released papers</th><th>Average</th></tr></thead>
          <tbody>{rows.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.level || '—'}</td><td>{c.students}</td><td>{c.lessons}</td><td>{c.papers}</td><td>{c.average == null ? '—' : `${c.average}%`}</td></tr>)}</tbody>
        </table></div>
      )}</Panel>
    </>
  );
}

export function StudentsToWatch() {
  const { school } = useSchool();
  const [year, setYear] = useState(null);
  useAcademicYear(school, year, setYear);
  const [term, setTerm] = useState(1);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!school || !year) return;
    api.get(`/learn/watch?school=${school}&year=${year}&term=${term}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
  }, [school, year, term]);
  useEffect(() => { load(); }, [load]);
  const table = (rows, extra) => !rows?.length ? <Empty>None in this list.</Empty> : (
    <div className="tw"><table>
      <thead><tr><th>Student</th><th>Class</th><th>{extra}</th><th>Why</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.name}<div className="small muted">{r.admissionNo}</div></td><td>{r.className || '—'}</td><td>{r.average != null ? `${r.average}%` : r.days}</td><td>{r.why}</td></tr>)}</tbody>
    </table></div>
  );
  return (
    <>
      <PageHead title="Students to watch" sub="Released average below 50, or absent three times in the last 21 days. Primary and secondary." />
      <YearFilters year={year} setYear={setYear} term={term} setTerm={setTerm} />
      <ErrorNote error={error} />
      {!d ? <SkeletonTable rows={4} columns={4} /> : (
        <>
          <Panel title="Results" flush>{table(d.low, 'Average')}</Panel>
          <Panel title="Attendance" flush>{table(d.absent, 'Days absent')}</Panel>
        </>
      )}
    </>
  );
}

export function ExamMarks() {
  const { school, user } = useSchool();
  const [papers, setPapers] = useState(null);
  const [error, setError] = useState('');
  const toast = useToast();
  const load = useCallback(() => {
    if (!school) return;
    api.get(`/academic/papers?school=${school}`).then((d) => { setPapers(d.papers || []); setError(''); }).catch((e) => setError(e.message));
  }, [school]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, ok) => { try { await api.post(path, ok == null ? {} : { approve: ok, note: ok ? '' : 'Please correct' }); toast('Saved'); load(); } catch (e) { toast(e.message); } };
  const leaders = ['head', 'acad', 'super', 'director'].includes(user.role);
  return (
    <>
      <PageHead title="Exam sets and marks" sub="Mark papers that are already in the system, then a leader releases them. A new paper is created under Teaching & Academics. Releasing results tells each parent." />
      <ErrorNote error={error} />
      <Panel flush>{!papers ? <SkeletonTable rows={5} columns={6} /> : !papers.length ? <Empty>No exam papers yet. When a paper exists, marks are uploaded here. New papers are not created on this screen.</Empty> : (
        <div className="tw"><table>
          <thead><tr><th>Title</th><th>Class</th><th>Subject</th><th>Term</th><th>Status</th><th /></tr></thead>
          <tbody>{papers.map((p) => (
            <tr key={p.id}>
              <td>{p.title}</td><td>{p.className}</td><td>{p.subject}</td><td>{p.term}</td><td>{p.status}</td>
              <td>
                <a className="btn sm" href={`/api/academic/papers/${p.id}/template.xlsx`}>Excel</a>
                {p.status === 'submitted' && leaders && <button className="btn sm" onClick={() => act(`/academic/papers/${p.id}/review`, true)}>Approve</button>}
                {p.status === 'submitted' && ['head', 'super', 'director', 'acad'].includes(user.role) && <button className="btn sm p" onClick={() => act(`/academic/papers/${p.id}/release`)}>Release</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}</Panel>
    </>
  );
}

export function QuestionBank() {
  const { school, can } = useSchool();
  const [rows, setRows] = useState(null);
  const [level, setLevel] = useState('P4');
  const [subject, setSubject] = useState('');
  const [stem, setStem] = useState('');
  const [find, setFind] = useState('');
  const [topics, setTopics] = useState([]);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState('');
  const toast = useToast();
  const load = useCallback(() => {
    if (!school) return;
    api.get(`/learn/questions?school=${school}`).then((d) => setRows(d.questions)).catch((e) => setError(e.message));
  }, [school]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setTimeout(() => {
      api.get(`/learn/syllabus?level=${encodeURIComponent(level)}&q=${encodeURIComponent(find)}`).then((d) => setTopics(d.topics || [])).catch(() => setTopics([]));
    }, 200);
    return () => clearTimeout(t);
  }, [level, find]);
  const toggle = (topic, item) => {
    const key = `${topic.id}:${item?.id || 0}`;
    setPicked((list) => list.some((x) => x.key === key) ? list.filter((x) => x.key !== key) : [...list, { key, topicId: topic.id, itemId: item?.id || null, label: `${topic.no || ''} ${topic.text}${item ? ` — ${item.text}` : ''}` }]);
  };
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post('/learn/questions', { schoolId: Number(school), level, subject, stem, kind: 'short', topics: picked.map((p) => ({ topicId: p.topicId, itemId: p.itemId })) });
      setStem(''); setPicked([]); toast('Question saved'); load();
    } catch (err) { toast(err.message); }
  };
  return (
    <>
      <PageHead title="Question bank" sub="Every question is tagged to one or more syllabus topics. A subtopic is a learning activity under that topic. This screen does not create an exam paper." />
      <ErrorNote error={error} />
      {can('bank', 'f') && (
        <Panel title="Add a question">
          <form className="stack" onSubmit={save}>
            <div className="fg">
              <label>Level <input value={level} onChange={(e) => setLevel(e.target.value.toUpperCase())} placeholder="P4 or F2" required /></label>
              <label>Subject <input value={subject} onChange={(e) => setSubject(e.target.value)} required /></label>
            </div>
            <label>Question <textarea rows={4} value={stem} onChange={(e) => setStem(e.target.value)} required /></label>
            <label>Find a topic <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Words from the syllabus" /></label>
            <div className="stack">
              {picked.map((p) => <span key={p.key} className="pill ok">{p.label} <button type="button" onClick={() => setPicked((list) => list.filter((x) => x.key !== p.key))}>×</button></span>)}
              {!topics.length && <p className="muted">No syllabus topics for this level yet. Academics staff load a syllabus before questions can be tagged.</p>}
              {topics.map((t) => (
                <div key={t.id}>
                  <button type="button" className="btn sm" onClick={() => toggle(t, null)}>{t.level} {t.no} {t.text}</button>
                  {t.items.slice(0, 6).map((it) => <button type="button" key={it.id} className="btn sm" onClick={() => toggle(t, it)}>{it.text}</button>)}
                </div>
              ))}
            </div>
            <button className="btn p" disabled={!picked.length}>Save question</button>
          </form>
        </Panel>
      )}
      <Panel title="Saved questions" flush>{!rows ? <SkeletonTable rows={4} columns={3} /> : !rows.length ? <Empty>No questions yet.</Empty> : (
        <div className="tw"><table>
          <thead><tr><th>Level</th><th>Subject</th><th>Question</th><th>Topics</th></tr></thead>
          <tbody>{rows.map((q) => <tr key={q.id}><td>{q.level}</td><td>{q.subject}</td><td>{q.stem}</td><td>{q.topics.map((t) => `${t.no || ''} ${t.topic}${t.subtopic ? ` / ${t.subtopic}` : ''}`).join('; ')}</td></tr>)}</tbody>
        </table></div>
      )}</Panel>
    </>
  );
}

export function SupportPlans() {
  const { school, user } = useSchool();
  const [rows, setRows] = useState(null);
  const [canWrite, setCanWrite] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [concern, setConcern] = useState('');
  const [plan, setPlan] = useState('');
  const [error, setError] = useState('');
  const toast = useToast();
  const load = useCallback(() => {
    if (!school) return;
    api.get(`/learn/support?school=${school}`).then((d) => { setRows(d.plans); setCanWrite(d.canWrite); setError(''); }).catch((e) => setError(e.message));
  }, [school]);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post('/learn/support', { schoolId: Number(school), studentId: Number(studentId), concern, plan });
      setConcern(''); setPlan(''); setStudentId(''); toast('Support plan saved'); load();
    } catch (err) { toast(err.message); }
  };
  const close = async (id) => { try { await api.post(`/learn/support/${id}/close`, {}); load(); } catch (e) { toast(e.message); } };
  return (
    <>
      <PageHead title="Support plans" sub="What the school will do for a student who needs help. Used in every school." />
      <ErrorNote error={error} />
      {canWrite && (
        <Panel title="New plan">
          <form className="stack" onSubmit={save}>
            <label>Student id <input value={studentId} onChange={(e) => setStudentId(e.target.value)} inputMode="numeric" required /></label>
            <label>Concern <input value={concern} onChange={(e) => setConcern(e.target.value)} required /></label>
            <label>What we will do <textarea rows={3} value={plan} onChange={(e) => setPlan(e.target.value)} required /></label>
            <button className="btn p">Save</button>
          </form>
          {user.role === 'teacher' && <p className="muted">Teachers look at plans. The Academic Master, Discipline Master or Head writes them.</p>}
        </Panel>
      )}
      <Panel flush>{!rows ? <SkeletonTable rows={4} columns={4} /> : !rows.length ? <Empty>No support plans yet.</Empty> : (
        <div className="tw"><table>
          <thead><tr><th>Student</th><th>Concern</th><th>Plan</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td>{p.name}<div className="small muted">{p.className} {p.admissionNo}</div></td><td>{p.concern}</td><td>{p.plan}</td><td>{p.status}</td><td>{p.status === 'open' && canWrite && <button className="btn sm" onClick={() => close(p.id)}>Close</button>}</td></tr>)}</tbody>
        </table></div>
      )}</Panel>
    </>
  );
}
