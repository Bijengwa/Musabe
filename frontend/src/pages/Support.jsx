// Support plans (2026-12-08): for a pupil who needs help: the problem, the goal, what the school and the parent will do,
// the teacher in charge and helpers, review dates, a diary of progress notes, messages to the parents app, the outcome.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, useToast } from '../components/ui';

const TREND_TONE = { better: 'ok', same: 'warn', worse: 'bad' };
const NOTE_TONE = { open: 'info', progress: '', review: 'info', meeting: '', parent: 'ok', change: 'warn', close: '' };
const OUT_TONE = { met: 'ok', better: 'info', not_met: 'bad', left: '', mistake: '' };
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };

function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}
function useMeta(part) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { if (part === 'school=') return; api.get(`/support/meta${qs(part)}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  return [meta, error];
}

export default function Support() {
  return (
    <Routes>
      <Route index element={<SupportHome />} />
      <Route path="new" element={<NewPlan />} />
      <Route path=":id" element={<PlanPage />} />
    </Routes>
  );
}

// ---------- The list ----------
function SupportHome() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [f, setF] = useState({ status: 'open', class: '', reason: '', q: '', mine: false, due: false });
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const query = qs(part, ...Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v === true ? 1 : v)}`));
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/support${query}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [query, part]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['support'], load);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const c = d?.counts;
  return (
    <>
      <PageHead title="Support plans" sub="For a pupil who needs help: the problem, the goal, who helps, the review dates and what happened. Open one from Students to watch or here." />
      <ErrorNote error={metaError || error} />
      {c && (
        <div className="kpis">
          <Kpi label="Open plans" value={c.open} />
          <Kpi label="Review due" value={c.due} tone={c.due ? 'warn' : ''} sub={c.due ? 'review date has come' : 'none waiting'} />
          <Kpi label="Closed this year" value={c.closedThisYear} />
          <Kpi label="Goal met" value={c.closedThisYear ? `${Math.round((c.met / c.closedThisYear) * 100)}%` : '—'} sub={c.closedThisYear ? `${c.met} met, ${c.better} better` : 'no plan closed yet'} tone={c.closedThisYear ? 'ok' : ''} />
        </div>
      )}
      {meta && (
        <div className="toolbar">
          <div className="seg" role="group" aria-label="Plans to show">{[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(([k, t]) => <button key={k} type="button" className={f.status === k ? 'on' : ''} aria-pressed={f.status === k} onClick={() => set('status', k)}>{t}</button>)}</div>
          <select aria-label="Class" value={f.class} onChange={(e) => set('class', e.target.value)}><option value="">All classes</option>{meta.classes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
          <select aria-label="Why" value={f.reason} onChange={(e) => set('reason', e.target.value)}><option value="">Any reason</option>{Object.entries(meta.reasons).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <input aria-label="Search" placeholder="Pupil name or number" value={f.q} onChange={(e) => set('q', e.target.value)} />
          <label className="checkline"><input type="checkbox" style={{ width: 'auto' }} checked={f.mine} onChange={(e) => set('mine', e.target.checked)} /> Plans I am on</label>
          <label className="checkline"><input type="checkbox" style={{ width: 'auto' }} checked={f.due} onChange={(e) => set('due', e.target.checked)} /> Review due</label>
          <ExcelButton href={`/api/support/export.xlsx${query}`} />
          {meta.canWrite && <Link className="btn p" to="new"><Icon name="plus" /> Open a plan</Link>}
        </div>
      )}
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.plans.length ? (
          <Empty icon="heart" title={f.status === 'open' && !f.q && !f.class && !f.reason && !f.mine && !f.due ? 'No open support plan' : 'No plan matches'}
            steps={meta?.canWrite ? ['Look at Students to watch: pupils with low marks, a fall or many absences.', 'Open a plan: the problem, the goal, what the school and the parent will do.', 'Write progress notes and review it on the date set. Close it with the outcome.'] : undefined} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Pupil</th><th>Class</th><th>Why</th><th>Goal</th><th>Teacher in charge</th><th>Next review</th><th>Last trend</th><th className="n">Notes</th></tr></thead>
            <tbody>{d.plans.map((p) => (
              <tr key={p.id} className="clickrow" tabIndex={0} onClick={() => navigate(String(p.id))} onKeyDown={(e) => { if (e.key === 'Enter') navigate(String(p.id)); }}>
                <td className="stick"><Link to={String(p.id)} onClick={(e) => e.stopPropagation()}><b>{p.student}</b></Link><div className="small muted">{p.admissionNo}{p.mine ? ' · you are on it' : ''}</div></td>
                <td className="nowrap">{p.className || '—'}</td>
                <td><div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{p.reasonLabels.map((r) => <span key={r} className="pill">{r}</span>)}</div></td>
                <td style={{ minWidth: 220 }}>{p.goal}</td>
                <td className="nowrap">{p.lead}{p.helpers.length ? <div className="small muted">+ {p.helpers.length} helper{p.helpers.length > 1 ? 's' : ''}</div> : null}</td>
                <td className="nowrap">{p.status === 'open' ? <span style={{ color: p.due ? 'var(--bad)' : undefined, fontWeight: p.due ? 600 : undefined }}>{dmy(p.reviewOn)}{p.due ? ' · due' : ''}</span> : <span className={`pill ${OUT_TONE[p.outcome]}`}>{p.outcomeLabel}</span>}</td>
                <td>{p.lastTrend ? <span className={`pill ${TREND_TONE[p.lastTrend]}`}>{meta?.trends[p.lastTrend]}</span> : <span className="muted">—</span>}</td>
                <td className="n">{p.notes}</td>
              </tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </>
  );
}

// ---------- Open a plan / change it ----------
function NewPlan() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [pupil, setPupil] = useState(null);
  const [pupilError, setPupilError] = useState('');
  const wanted = sp.get('student');
  // Coming from Students to watch: the pupil is chosen already.
  useEffect(() => {
    if (!wanted || part === 'school=') return;
    api.get(`/support/pupils${qs(part, `id=${encodeURIComponent(wanted)}`)}`).then((x) => {
      const s = x.pupils[0];
      if (!s) setPupilError('This pupil cannot be chosen here (not active, or not in a class you teach). Choose the pupil below.');
      else if (s.openPlan) setPupilError(`${s.name} already has an open support plan.`);
      else setPupil(s);
    }).catch((e) => setPupilError(e.message));
  }, [wanted, part]);
  if (!meta) return <>{metaError ? <ErrorNote error={metaError} /> : <Loading />}</>;
  if (!meta.canWrite) return <Panel><Empty icon="lock" title="You can only look at support plans" /></Panel>;
  return (
    <>
      <PageHead title="Open a support plan" sub="Write it with the pupil's teachers. Keep it short and clear: what you see, what should change, who does what, when you will look again." />
      <p className="small"><Link to="..">← All support plans</Link></p>
      <ErrorNote error={pupilError} />
      <PlanForm meta={meta} part={part} pupil={pupil} setPupil={setPupil} reasons={(sp.get('why') || '').split(',').filter((r) => meta.reasons[r])}
        onSaved={(id) => { toast('Support plan opened'); navigate(`../${id}`, { replace: true }); }} />
    </>
  );
}

function PupilPick({ part, onPick }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setList(null); return undefined; }
    const t = setTimeout(() => api.get(`/support/pupils${qs(part, `q=${encodeURIComponent(q.trim())}`)}`).then((x) => setList(x.pupils)).catch(() => setList([])), 250);
    return () => clearTimeout(t);
  }, [q, part]);
  return (
    <div className="stack">
      <label>Pupil<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type the pupil's name or admission number" autoFocus /></label>
      {list && (!list.length ? <p className="small muted">No pupil found{q ? ' in the classes you may see' : ''}.</p> : (
        <div className="stack" style={{ gap: 4 }}>{list.map((p) => (
          <button key={p.id} type="button" className="btn" style={{ justifyContent: 'space-between' }} disabled={!!p.openPlan} onClick={() => onPick(p)}>
            <span><b>{p.name}</b> <span className="muted">{p.admissionNo} · {p.className || 'no class'}</span></span>
            {p.openPlan ? <span className="small">has an open plan</span> : <span className="small">Choose</span>}
          </button>
        ))}</div>
      ))}
    </div>
  );
}

function PlanForm({ meta, part, pupil, setPupil, reasons = [], plan, onSaved, onCancel }) {
  const me = meta.staff.find((u) => u.id === meta.me);
  const [f, setF] = useState(plan ? { reasons: plan.reasons, problem: plan.problem, goal: plan.goal, actions: plan.actions, parentPart: plan.parentPart || '', leadId: String(plan.leadId),
    helpers: plan.helpers.map((h) => h.id), reviewOn: plan.reviewOn, reason: '' }
    : { reasons, problem: '', goal: '', actions: '', parentPart: '', leadId: me ? String(me.id) : '', helpers: [], startsOn: meta.today, reviewOn: addDays(meta.today, 14), tellParent: false, parentMessage: '' });
  const [who, setWho] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const lead = meta.staff.find((u) => String(u.id) === f.leadId);
  const message = useMemo(() => (pupil ? `${pupil.name} has a support plan at school. Goal: ${f.goal || '...'}${f.parentPart ? ` We ask you: ${f.parentPart}` : ''} Teacher in charge: ${lead?.name || '...'}. We will look at it again on ${dmy(f.reviewOn)}.` : ''), [pupil, f.goal, f.parentPart, lead, f.reviewOn]);
  const staff = meta.staff.filter((u) => String(u.id) !== f.leadId && (!who || u.name.toLowerCase().includes(who.toLowerCase())));
  const save = async (e) => {
    e.preventDefault(); setError('');
    if (!plan && !pupil) { setError('Choose the pupil first.'); return; }
    if (!f.reasons.length) { setError('Choose why the pupil needs help.'); return; }
    setBusy(true);
    const body = { ...f, leadId: Number(f.leadId), schoolId: part ? Number(part.split('=')[1]) : undefined };
    if (!plan) { body.studentId = pupil.id; body.parentMessage = f.tellParent ? (f.parentMessage || message) : ''; }
    try {
      if (plan) { const r = await api.put(`/support/${plan.id}`, body); onSaved(r.changed); } else { const r = await api.post('/support', body); onSaved(r.id); }
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={save}>
      {!plan && (
        <Panel title="1. The pupil">
          {pupil ? (
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}><div><b>{pupil.name}</b> <span className="muted">{pupil.admissionNo}{pupil.className ? ` · ${pupil.className}` : ''}</span></div>
              <button type="button" className="btn sm" onClick={() => setPupil(null)}>Change the pupil</button></div>
          ) : <PupilPick part={part} onPick={setPupil} />}
        </Panel>
      )}
      <Panel title={plan ? 'The plan' : '2. The plan'}>
        <div className="stack">
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small" style={{ marginBottom: 6 }}>Why does the pupil need help? (one or more)</legend>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{Object.entries(meta.reasons).map(([k, t]) => {
              const on = f.reasons.includes(k);
              return <button key={k} type="button" className={`btn sm${on ? ' p' : ''}`} aria-pressed={on} onClick={() => set('reasons', on ? f.reasons.filter((r) => r !== k) : [...f.reasons, k])}>{on && <Icon name="check" />} {t}</button>;
            })}</div>
          </fieldset>
          <label>The problem: what you see<textarea rows={3} value={f.problem} onChange={(e) => set('problem', e.target.value)} required minLength={10} maxLength={2000} placeholder="Example: Below 40% in Mathematics and English this term; absent 4 days in March without permission." /></label>
          <label>The goal: what should be better, and by when<textarea rows={2} value={f.goal} onChange={(e) => set('goal', e.target.value)} required minLength={5} maxLength={1000} placeholder="Example: Above 50% in Mathematics by the end of term; no absence without permission." /></label>
          <label>What the school will do<textarea rows={3} value={f.actions} onChange={(e) => set('actions', e.target.value)} required minLength={5} maxLength={3000} placeholder="Example: Extra Mathematics on Tuesday and Thursday after classes; the class teacher checks homework every day; talk with the pupil every Friday." /></label>
          <label>What the parent is asked to do (optional)<textarea rows={2} value={f.parentPart} onChange={(e) => set('parentPart', e.target.value)} maxLength={1000} placeholder="Example: Check homework every evening and make sure the pupil comes to school every day." /></label>
        </div>
      </Panel>
      <Panel title={plan ? 'People and dates' : '3. People and dates'}>
        <div className="stack">
          <div className="fg">
            <label>Teacher in charge<select value={f.leadId} onChange={(e) => setF({ ...f, leadId: e.target.value, helpers: f.helpers.filter((h) => String(h) !== e.target.value) })} required><option value="">Choose</option>{meta.staff.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}</select></label>
            {!plan && <label>Starts on<input type="date" value={f.startsOn} max={addDays(meta.today, 31)} onChange={(e) => set('startsOn', e.target.value)} required /></label>}
            <label>Next review<input type="date" value={f.reviewOn} min={plan ? meta.today : f.startsOn} onChange={(e) => set('reviewOn', e.target.value)} required /></label>
          </div>
          <div>
            <div className="small" style={{ marginBottom: 6 }}>Helpers (other teachers, the matron, the Discipline Master ...): {f.helpers.length ? f.helpers.map((id) => meta.staff.find((u) => u.id === id)?.name).filter(Boolean).join(', ') : 'none'}</div>
            {meta.staff.length > 8 && <input aria-label="Find a helper" placeholder="Find a staff member" value={who} onChange={(e) => setWho(e.target.value)} style={{ maxWidth: 320, marginBottom: 6 }} />}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: '2px 12px', maxHeight: 220, overflow: 'auto' }}>
              {staff.map((u) => (
                <label key={u.id} className="checkline">
                  <input type="checkbox" style={{ width: 'auto' }} checked={f.helpers.includes(u.id)} onChange={(e) => set('helpers', e.target.checked ? [...f.helpers, u.id] : f.helpers.filter((h) => h !== u.id))} /> {u.name} <span className="muted">{u.role}</span>
                </label>
              ))}
            </div>
          </div>
          {plan && <label>Why the change (optional, goes in the diary)<input value={f.reason} onChange={(e) => set('reason', e.target.value)} maxLength={300} /></label>}
        </div>
      </Panel>
      {!plan && (
        <Panel title="4. Tell the parent (optional)">
          <div className="stack">
            <label className="checkline"><input type="checkbox" style={{ width: 'auto' }} checked={f.tellParent} onChange={(e) => setF({ ...f, tellParent: e.target.checked, parentMessage: f.parentMessage || message })} /> Send a message to the parent in the parents app</label>
            {f.tellParent && <label>Message<textarea rows={4} value={f.parentMessage} onChange={(e) => set('parentMessage', e.target.value)} maxLength={500} required minLength={10} /><span className="small muted">{f.parentMessage.length} / 500. Health and family matters are better said in a meeting.</span></label>}
          </div>
        </Panel>
      )}
      <ErrorNote error={error} />
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        {onCancel ? <button type="button" className="btn" onClick={onCancel}>Cancel</button> : <Link className="btn" to="..">Cancel</Link>}
        <Btn className="p" busy={busy}>{plan ? 'Save the changes' : 'Open the plan'}</Btn>
      </div>
    </form>
  );
}

// ---------- One plan ----------
function PlanPage() {
  const { id } = useParams();
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [modal, setModal] = useState(null);   // 'parent' | 'close'
  const toast = useToast();
  const load = useCallback(() => api.get(`/support/${id}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useLive(['support'], load);
  if (!d || !meta) return <>{error || metaError ? <><p className="small"><Link to="..">← All support plans</Link></p><ErrorNote error={error || metaError} /></> : <Loading />}</>;
  const p = d.plan;
  return (
    <>
      <PageHead title={p.student} sub={`${p.className || 'No class'}${p.admissionNo ? ` · ${p.admissionNo}` : ''} · support plan opened ${dmy(p.startsOn)} by ${p.openedBy}`}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <a className="btn" href={`/api/support/${p.id}/print.html`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
          {p.canManage && !editing && <>
            <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" /> Change the plan</button>
            <button className="btn" onClick={() => setModal('parent')}><Icon name="chat" /> Tell the parent</button>
            <button className="btn p" onClick={() => setModal('close')}><Icon name="check" /> Close the plan</button></>}
        </div>
      </PageHead>
      <p className="small"><Link to="..">← All support plans</Link></p>
      <ErrorNote error={error} />
      {!p.studentActive && p.status === 'open' && <div className="warnbox" role="status">This pupil is no longer active in the school. Close the plan with the outcome "Left the school".</div>}
      {editing ? (
        <PlanForm meta={meta} part={part} plan={p} onCancel={() => setEditing(false)} onSaved={(changed) => { setEditing(false); toast(changed ? 'Plan changed' : 'Nothing changed'); load(); }} />
      ) : (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="stack">
            <Panel title="The plan" right={p.status === 'open'
              ? <span className={`pill ${p.due ? 'bad' : 'info'}`}>{p.due ? `Review due ${dmy(p.reviewOn)}` : `Next review ${dmy(p.reviewOn)}`}</span>
              : <span className={`pill ${OUT_TONE[p.outcome]}`}>Closed: {p.outcomeLabel}</span>}>
              <dl className="facts">
                <dt>Why</dt><dd><div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{p.reasonLabels.map((r) => <span key={r} className="pill">{r}</span>)}</div></dd>
                <dt>The problem</dt><dd className="pre">{p.problem}</dd>
                <dt>The goal</dt><dd className="pre"><b>{p.goal}</b></dd>
                <dt>What the school does</dt><dd className="pre">{p.actions}</dd>
                <dt>What the parent does</dt><dd className="pre">{p.parentPart || <span className="muted">Nothing asked</span>}</dd>
                <dt>Teacher in charge</dt><dd>{p.lead}</dd>
                <dt>Helpers</dt><dd>{p.helpers.length ? p.helpers.map((h) => h.name).join(', ') : <span className="muted">None</span>}</dd>
                {p.status === 'closed' && <><dt>Outcome</dt><dd className="pre">{p.outcomeNote}<div className="small muted">{p.closedBy}, {when(p.closedAt)}</div></dd></>}
              </dl>
            </Panel>
            <Panel title="Parents" sub={d.appParents ? `${d.appParents} on the parents app` : 'No parent of this pupil uses the parents app yet'}>
              {!d.guardians.length ? <p className="small muted">No guardian is recorded for this pupil. Add them on the pupil's page.</p> : (
                <ul className="list-plain">{d.guardians.map((g, i) => <li key={i}><b>{g.name}</b> <span className="muted">({g.relationship})</span> · <a href={`tel:${g.phone}`}>{g.phone}</a></li>)}</ul>
              )}
            </Panel>
            {d.others.length > 0 && (
              <Panel title="Other plans of this pupil">
                <ul className="list-plain">{d.others.map((o) => <li key={o.id}><Link to={`../${o.id}`}>{dmy(o.startsOn)}: {o.goal}</Link> <span className="muted">· {o.status === 'open' ? 'open' : o.outcome}</span></li>)}</ul>
              </Panel>
            )}
          </div>
          <div className="stack">
            {p.canNote && <NoteBox plan={p} meta={meta} onSaved={(m) => { toast(m); load(); }} />}
            <Panel title="Diary" sub="Every note stays as written.">
              <ol className="list-plain">{d.notes.map((n) => (
                <li key={n.id} style={{ borderLeft: '3px solid var(--line)', paddingLeft: 10, marginBottom: 12 }}>
                  <div className="small"><span className={`pill ${NOTE_TONE[n.kind]}`}>{n.kindLabel}</span>{n.trend && <> <span className={`pill ${TREND_TONE[n.trend]}`}>{n.trendLabel}</span></>} <span className="muted">{n.by} · {when(n.at)}</span></div>
                  <div className="pre" style={{ marginTop: 4 }}>{n.text}</div>
                </li>
              ))}</ol>
            </Panel>
          </div>
        </div>
      )}
      {modal === 'parent' && <ParentForm plan={p} appParents={d.appParents} onClose={() => setModal(null)} onDone={() => { setModal(null); toast('Sent to the parents app'); load(); }} />}
      {modal === 'close' && <CloseForm plan={p} meta={meta} onClose={() => setModal(null)} onDone={() => { setModal(null); toast('Plan closed'); load(); }} />}
    </>
  );
}

function NoteBox({ plan, meta, onSaved }) {
  const [f, setF] = useState({ kind: 'progress', trend: '', text: '', nextReview: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const review = f.kind === 'review';
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      await api.post(`/support/${plan.id}/notes`, { kind: f.kind, text: f.text, trend: f.trend || null, nextReview: review ? f.nextReview : null });
      setF({ kind: 'progress', trend: '', text: '', nextReview: '' }); onSaved('Note saved');
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <Panel title="Write in the diary">
      <form className="stack" onSubmit={save}>
        <div className="seg" role="group" aria-label="Kind of note">{[['progress', 'Progress'], ['review', 'Review'], ['meeting', 'Met / called the parent']].map(([k, t]) => (
          <button key={k} type="button" className={f.kind === k ? 'on' : ''} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k, nextReview: k === 'review' && !f.nextReview ? addDays(meta.today, 14) : f.nextReview })}>{t}</button>))}</div>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="small">The pupil is{review ? '' : ' (optional)'}:</span>
          <div className="seg" role="group" aria-label="How the pupil is doing">{Object.entries(meta.trends).map(([k, t]) => (
            <button key={k} type="button" className={f.trend === k ? 'on' : ''} aria-pressed={f.trend === k} onClick={() => set('trend', f.trend === k ? '' : k)}>{t}</button>))}</div>
        </div>
        <label>{review ? 'What you found at the review' : f.kind === 'meeting' ? 'What was said with the parent' : 'What you saw'}<textarea rows={3} value={f.text} onChange={(e) => set('text', e.target.value)} required minLength={5} maxLength={3000} /></label>
        {review && <label>Next review<input type="date" value={f.nextReview} min={meta.today} onChange={(e) => set('nextReview', e.target.value)} required style={{ maxWidth: 200 }} /><span className="small muted">If the goal is met, close the plan instead.</span></label>}
        <ErrorNote error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}><Btn className="p" busy={busy}>Save the note</Btn></div>
      </form>
    </Panel>
  );
}

function ParentForm({ plan, appParents, onClose, onDone }) {
  const [text, setText] = useState(`About ${plan.student}: `);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await api.post(`/support/${plan.id}/parent`, { text }); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title="Tell the parent" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fpar" busy={busy}>Send</Btn></>}>
      <form id="fpar" className="stack" onSubmit={save}>
        {!appParents && <div className="warnbox" role="status">No parent of this pupil uses the parents app yet. The message will wait there; call the parent as well.</div>}
        <label>Message (goes to the parents app and into the diary)<textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} required minLength={10} maxLength={500} autoFocus /><span className="small muted">{text.length} / 500</span></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function CloseForm({ plan, meta, onClose, onDone }) {
  const [outcome, setOutcome] = useState(plan.studentActive ? '' : 'left');
  const [note, setNote] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); if (!outcome) { setError('Choose the outcome.'); return; } setBusy(true); try { await api.post(`/support/${plan.id}/close`, { outcome, note }); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title="Close the support plan" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fclose" busy={busy}>Close the plan</Btn></>}>
      <form id="fclose" className="stack" onSubmit={save}>
        <p className="small">Goal: <b>{plan.goal}</b></p>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack">
          <legend className="small">Outcome</legend>
          {Object.entries(meta.outcomes).map(([k, t]) => <label key={k} className="checkline"><input type="radio" name="outcome" style={{ width: 'auto' }} checked={outcome === k} onChange={() => setOutcome(k)} /> {t}</label>)}
        </fieldset>
        <label>What happened<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} required minLength={5} maxLength={2000} placeholder="Example: Mathematics 56% in the terminal exam; no absence since April." /></label>
        <p className="small muted">A closed plan cannot be changed. If the pupil needs help again, open a new plan.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
