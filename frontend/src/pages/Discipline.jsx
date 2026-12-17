// Discipline office (2026-12-08): teachers report cases; the Discipline Master (with the Second Master and the Head Master)
// looks into each case, decides the action, tells the parent, follows up and closes it. Suspensions and expulsions decided
// by others wait for the Head Master. The register: all cases, and pupil by pupil.
import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, useToast } from '../components/ui';
import PupilPick from '../components/pupilpick';

const SEV_TONE = { minor: '', serious: 'warn', major: 'bad' };
const STATUS_TONE = { open: 'info', waiting: 'warn', decided: 'ok', closed: '', dismissed: '' };
const NOTE_TONE = { report: 'info', decision: 'ok', head: 'warn', parent: 'ok', dismiss: '', close: '', change: 'warn', note: '', follow: 'info' };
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
  useEffect(() => { if (part === 'school=') return; api.get(`/discipline/meta${qs(part)}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  return [meta, error];
}

export default function Discipline() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<ReportCase />} />
      <Route path=":id" element={<CasePage />} />
    </Routes>
  );
}

// ---------- The list and the register ----------
function Home() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'pupils' ? 'pupils' : 'cases';
  const register = meta && (meta.office || !meta.canReport);
  return (
    <>
      <PageHead title="Discipline office" sub={meta && !register ? 'Report a case to the Discipline Master. You see the cases you reported and what was decided.' : 'Cases reported by the teachers: look into them, decide, tell the parent, follow up and close. Nothing is deleted.'}>
        {meta?.canReport && <Link className="btn p" to="new"><Icon name="plus" /> Report a case</Link>}
      </PageHead>
      <ErrorNote error={metaError} />
      {register && <Tabs tabs={[['cases', 'Cases'], ['pupils', 'Pupil by pupil']]} value={tab} onChange={(t) => setSp({ tab: t }, { replace: true })} />}
      {!meta ? (metaError ? null : <Loading />) : tab === 'pupils' && register ? <Pupils meta={meta} part={part} /> : <Cases meta={meta} part={part} />}
    </>
  );
}

function Filters({ meta, f, set, statuses = true }) {
  return (
    <div className="toolbar">
      {statuses && <div className="seg" role="group" aria-label="Cases to show">{[['active', 'Not finished'], ['closed', 'Closed'], ['dismissed', 'Dismissed'], ['all', 'All']].map(([k, t]) => (
        <button key={k} type="button" className={f.status === k ? 'on' : ''} aria-pressed={f.status === k} onClick={() => set('status', k)}>{t}</button>))}</div>}
      <select aria-label="Class" value={f.class} onChange={(e) => set('class', e.target.value)}><option value="">All classes</option>{meta.classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
      <select aria-label="Kind" value={f.category} onChange={(e) => set('category', e.target.value)}><option value="">All kinds</option>{Object.entries(meta.categories).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <select aria-label="How serious" value={f.severity} onChange={(e) => set('severity', e.target.value)}><option value="">Any</option>{Object.entries(meta.severity).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <input type="date" aria-label="From" value={f.from} max={f.to || meta.today} onChange={(e) => set('from', e.target.value)} />
      <input type="date" aria-label="To" value={f.to} min={f.from} max={meta.today} onChange={(e) => set('to', e.target.value)} />
      <input aria-label="Search" placeholder="Pupil, number" value={f.q} onChange={(e) => set('q', e.target.value)} />
    </div>
  );
}
const queryOf = (part, f) => qs(part, ...Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v === true ? 1 : v)}`));

function Cases({ meta, part }) {
  const [f, setF] = useState({ status: 'active', class: '', category: '', severity: '', from: '', to: '', q: '', follow: false });
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const query = queryOf(part, f);
  const load = useCallback(() => api.get(`/discipline${query}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [query]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['discipline'], load);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const c = d?.counts;
  return (
    <>
      {c && meta.office && (
        <div className="kpis">
          <Kpi label="Open cases" value={c.open} sub="to look into" tone={c.open ? 'warn' : ''} />
          <Kpi label="Waiting for the Head Master" value={c.waiting} tone={c.waiting ? 'warn' : ''} sub="suspension / expulsion" />
          <Kpi label="Follow-up due" value={c.follow} tone={c.follow ? 'warn' : ''} />
          <Kpi label="This month" value={c.month} sub={`${c.serious} serious or major`} />
        </div>
      )}
      <Filters meta={meta} f={f} set={set} />
      <div className="toolbar" style={{ marginTop: 0 }}>
        {meta.office && <label className="checkline"><input type="checkbox" checked={f.follow} onChange={(e) => set('follow', e.target.checked)} /> Follow-up due only</label>}
        <ExcelButton href={`/api/discipline/export.xlsx${query}`} />
      </div>
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.cases.length ? (
          <Empty icon="shield" title="No case here" steps={meta.canReport ? ['Press Report a case: the pupil, the day and place, what happened, the witnesses.', 'The Discipline Master looks into it and decides.', 'You see the decision here.'] : undefined} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Number</th><th>Day</th><th className="stick">Pupil</th><th>Class</th><th>Kind</th><th>How serious</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>{d.cases.map((x) => (
              <tr key={x.id} className="clickrow" tabIndex={0} onClick={() => navigate(String(x.id))} onKeyDown={(e) => { if (e.key === 'Enter') navigate(String(x.id)); }}>
                <td className="nowrap"><Link to={String(x.id)} onClick={(e) => e.stopPropagation()}>{x.number}</Link></td><td className="nowrap">{dmy(x.happenedOn)}</td>
                <td className="stick"><b>{x.student}</b><div className="small muted">{x.admissionNo}</div></td><td className="nowrap">{x.className || '—'}</td>
                <td>{x.categoryLabel}</td><td><span className={`pill ${SEV_TONE[x.severity]}`}>{x.severityLabel}</span></td>
                <td><span className={`pill ${STATUS_TONE[x.status]}`}>{x.statusLabel}</span>{x.followDue && <div className="small" style={{ color: 'var(--bad)' }}>Follow-up due {dmy(x.followUpOn)}</div>}</td>
                <td>{x.actionLabel || <span className="muted">—</span>}{x.suspensionDays ? <div className="small muted">{x.suspensionDays} day{x.suspensionDays > 1 ? 's' : ''} from {dmy(x.suspensionFrom)}</div> : null}</td>
              </tr>
            ))}</tbody></table>{d.more && <p className="small muted" style={{ padding: 8 }}>Showing the newest 1000. Choose dates or a class, or use Excel.</p>}</div>
        )}
      </Panel>
    </>
  );
}

function Pupils({ meta, part }) {
  const [f, setF] = useState({ class: '', category: '', severity: '', from: `${meta.today.slice(0, 4)}-01-01`, to: meta.today, q: '' });
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const query = queryOf(part, f);
  const load = useCallback(() => api.get(`/discipline/pupils-register${query}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [query]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['discipline'], load);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <>
      <Filters meta={meta} f={f} set={set} statuses={false} />
      <ErrorNote error={error} />
      <Panel flush title="Pupil by pupil" sub="Cases in the dates chosen, not counting dismissed ones. Most serious first.">
        {!d ? (error ? null : <Loading />) : !d.pupils.length ? <Empty icon="check" title="No pupil with a case in these dates" /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Pupil</th><th>Class</th><th className="n">Cases</th><th className="n">Minor</th><th className="n">Serious</th><th className="n">Major</th><th className="n">Suspensions</th><th>Last case</th></tr></thead>
            <tbody>{d.pupils.map((p) => (
              <tr key={p.studentId}><td className="stick"><b>{p.student}</b><div className="small muted">{p.admissionNo}</div></td><td className="nowrap">{p.className || '—'}</td>
                <td className="n"><b>{p.cases}</b></td><td className="n">{p.minor || ''}</td><td className="n" style={{ color: p.serious ? 'var(--warn)' : undefined }}>{p.serious || ''}</td>
                <td className="n" style={{ color: p.major ? 'var(--bad)' : undefined }}>{p.major || ''}</td><td className="n">{p.suspensions || ''}</td>
                <td className="nowrap">{dmy(p.last)}<div className="small muted">{p.lastCategory}</div></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
    </>
  );
}

// ---------- Report a case ----------
function ReportCase() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const navigate = useNavigate();
  const toast = useToast();
  const [pupil, setPupil] = useState(null);
  const [f, setF] = useState({ happenedOn: '', place: '', category: '', severity: 'minor', what: '', witnesses: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  if (!meta) return <>{metaError ? <ErrorNote error={metaError} /> : <Loading />}</>;
  if (!meta.canReport) return <Panel><Empty icon="lock" title="You can only look at the discipline cases" /></Panel>;
  const save = async (e) => {
    e.preventDefault(); setError('');
    if (!pupil) { setError('Choose the pupil first.'); return; }
    setBusy(true);
    try {
      const r = await api.post('/discipline', { ...f, happenedOn: f.happenedOn || meta.today, studentId: pupil.id, schoolId: part ? Number(part.split('=')[1]) : undefined });
      toast(`Case ${r.number} reported`); navigate(`../${r.id}`, { replace: true });
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <>
      <PageHead title="Report a discipline case" sub="Write only what you saw or were told, with the names of those who saw it. The Discipline Master decides the action." />
      <p className="small"><Link to="..">← Discipline office</Link></p>
      <form className="stack" onSubmit={save}>
        <Panel title="The pupil">
          {pupil ? (
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}><div><b>{pupil.name}</b> <span className="muted">{pupil.admissionNo}{pupil.className ? ` · ${pupil.className}` : ''}</span></div>
              <button type="button" className="btn sm" onClick={() => setPupil(null)}>Change the pupil</button></div>
          ) : <PupilPick url="/discipline/pupils" school={part} onPick={setPupil} />}
        </Panel>
        <Panel title="What happened">
          <div className="stack">
            <div className="fg">
              <label>Day<input type="date" value={f.happenedOn || meta.today} max={meta.today} min={addDays(meta.today, -366)} onChange={(e) => set('happenedOn', e.target.value)} required /></label>
              <label>Place (optional)<input value={f.place} onChange={(e) => set('place', e.target.value)} maxLength={120} placeholder="Example: Dormitory, P6 class, dining hall" /></label>
              <label>Kind<select value={f.category} onChange={(e) => set('category', e.target.value)} required><option value="">Choose</option>{Object.entries(meta.categories).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
            </div>
            <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="small">How serious:</span>
              <div className="seg" role="group" aria-label="How serious">{Object.entries(meta.severity).map(([k, t]) => <button key={k} type="button" className={f.severity === k ? 'on' : ''} aria-pressed={f.severity === k} onClick={() => set('severity', k)}>{t}</button>)}</div>
            </div>
            <label>What happened<textarea rows={4} value={f.what} onChange={(e) => set('what', e.target.value)} required minLength={10} maxLength={3000} placeholder="Example: At 8 pm in the dormitory he fought with another pupil over a bucket; the other pupil's lip was cut." /></label>
            <label>Witnesses (optional)<input value={f.witnesses} onChange={(e) => set('witnesses', e.target.value)} maxLength={1000} placeholder="Names of pupils or staff who saw it" /></label>
          </div>
        </Panel>
        <ErrorNote error={error} />
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><Link className="btn" to="..">Cancel</Link><Btn className="p" busy={busy}>Report the case</Btn></div>
      </form>
    </>
  );
}

// ---------- One case ----------
function CasePage() {
  const { id } = useParams();
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const { can } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const load = useCallback(() => api.get(`/discipline/${id}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useLive(['discipline'], load);
  if (!d || !meta) return <>{error || metaError ? <><p className="small"><Link to="..">← Discipline office</Link></p><ErrorNote error={error || metaError} /></> : <Loading />}</>;
  const c = d.case;
  const done = (msg) => { setModal(null); toast(msg); load(); };
  return (
    <>
      <PageHead title={`${c.number}: ${c.student}`} sub={`${c.className || 'No class'} · ${c.categoryLabel} · ${dmy(c.happenedOn)}`}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <a className="btn" href={`/api/discipline/${c.id}/print.html`} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a>
          {c.canHead && <><button className="btn p" onClick={() => setModal('approve')}><Icon name="check" /> Approve the decision</button><button className="btn" onClick={() => setModal('return')}>Send back</button></>}
          {c.canRun && <>
            {['open', 'decided'].includes(c.status) && <button className={`btn${c.status === 'open' ? ' p' : ''}`} onClick={() => setModal('decide')}><Icon name="check" /> {c.status === 'open' ? 'Decide' : 'Change the decision'}</button>}
            <button className="btn" onClick={() => setModal('parent')}><Icon name="chat" /> Parent told</button>
            {c.status === 'decided' && <button className="btn p" onClick={() => setModal('close')}>Close the case</button>}
            {['open', 'waiting'].includes(c.status) && <button className="btn" onClick={() => setModal('dismiss')}>Dismiss</button>}
            <button className="btn" onClick={() => setModal('change')}><Icon name="edit" /> Correct</button></>}
        </div>
      </PageHead>
      <p className="small"><Link to="..">← Discipline office</Link></p>
      {c.status === 'waiting' && <div className="warnbox" role="status">{c.canHead ? 'This decision waits for you: approve it or send it back with a note.' : 'This decision waits for the Head Master.'}</div>}
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Panel title="The case" right={<span className={`pill ${STATUS_TONE[c.status]}`}>{c.statusLabel}</span>}>
            <dl className="facts">
              <dt>Pupil</dt><dd><b>{c.student}</b> <span className="muted">{c.admissionNo}</span></dd>
              <dt>Day and place</dt><dd>{dmy(c.happenedOn)}{c.place ? `, ${c.place}` : ''}</dd>
              <dt>Kind</dt><dd>{c.categoryLabel} <span className={`pill ${SEV_TONE[c.severity]}`}>{c.severityLabel}</span></dd>
              <dt>What happened</dt><dd className="pre">{c.what}</dd>
              <dt>Witnesses</dt><dd className="pre">{c.witnesses || <span className="muted">None written</span>}</dd>
              <dt>Reported by</dt><dd>{c.reporter}, {when(c.reportedAt)}</dd>
            </dl>
          </Panel>
          <Panel title="Decision">
            {!c.action ? <p className="small muted" style={{ margin: 0 }}>Not decided yet.</p> : (
              <dl className="facts">
                <dt>Action</dt><dd><b>{c.actionLabel}</b>{c.suspensionDays ? ` · ${c.suspensionDays} day${c.suspensionDays > 1 ? 's' : ''}, ${dmy(c.suspensionFrom)} to ${dmy(c.suspensionTo)}` : ''}</dd>
                <dt>Details</dt><dd className="pre">{c.actionNote}</dd>
                <dt>Decided by</dt><dd>{c.decidedBy}{c.headBy && c.headBy !== c.decidedBy ? `; approved by ${c.headBy}` : ''}</dd>
                {c.followUpOn && <><dt>Follow up</dt><dd style={{ color: c.followDue ? 'var(--bad)' : undefined }}>{dmy(c.followUpOn)}{c.followDue ? ' · due' : ''}</dd></>}
                <dt>Parent told</dt><dd>{c.parentToldLabel ? `${c.parentToldLabel}, ${dmy(c.parentToldOn)}` : <span className="muted">Not yet</span>}</dd>
                {c.closeNote && <><dt>{c.status === 'dismissed' ? 'Dismissed' : 'Closed'}</dt><dd className="pre">{c.closeNote}<div className="small muted">{c.closedBy}</div></dd></>}
              </dl>
            )}
            {!c.action && c.closeNote && <p className="pre small" style={{ margin: '8px 0 0' }}><b>Dismissed:</b> {c.closeNote}</p>}
          </Panel>
          {d.guardians.length > 0 && (
            <Panel title="Parents">
              <ul className="list-plain">{d.guardians.map((g, i) => <li key={i}><b>{g.name}</b> <span className="muted">({g.relationship})</span> · <a href={`tel:${g.phone}`}>{g.phone}</a></li>)}</ul>
            </Panel>
          )}
          {(d.others.length > 0 || can('support')) && (
            <Panel title="This pupil">
              {d.others.length > 0 ? <ul className="list-plain">{d.others.map((o) => <li key={o.id}><Link to={`../${o.id}`}>{o.number}</Link> · {dmy(o.day)} · {o.category} <span className={`pill ${SEV_TONE[o.severity]}`}>{o.severity}</span> <span className="muted">· {o.status}{o.action ? `, ${o.action}` : ''}</span></li>)}</ul> : <p className="small muted" style={{ margin: 0 }}>No other case.</p>}
              {can('support') && <p className="small" style={{ margin: '8px 0 0' }}>{d.supportPlan ? <Link to={`/support/${d.supportPlan}`}>Open the support plan →</Link> : can('support', 'f') ? <Link to={`/support/new?student=${c.studentId}&why=behaviour`}>Start a support plan →</Link> : 'No support plan.'}</p>}
            </Panel>
          )}
        </div>
        <div className="stack">
          {(c.canRun || (c.mine && c.status === 'open')) && <NoteBox c={c} onSaved={() => { toast('Note saved'); load(); }} />}
          <Panel title="Diary" sub="Every step stays as written.">
            <ol className="list-plain">{d.notes.map((n) => (
              <li key={n.id} style={{ borderLeft: '3px solid var(--line)', paddingLeft: 10, marginBottom: 12 }}>
                <div className="small"><span className={`pill ${NOTE_TONE[n.kind]}`}>{n.kindLabel}</span> <span className="muted">{n.by} · {when(n.at)}</span></div>
                <div className="pre" style={{ marginTop: 4 }}>{n.text}</div>
              </li>
            ))}</ol>
          </Panel>
        </div>
      </div>
      {modal === 'decide' && <DecideForm c={c} meta={meta} onClose={() => setModal(null)} onDone={(s) => done(s === 'waiting' ? 'Sent to the Head Master' : 'Decision saved')} />}
      {modal === 'parent' && <ParentForm c={c} meta={meta} onClose={() => setModal(null)} onDone={() => done('Saved')} />}
      {modal === 'close' && <TextForm title="Close the case" label="How did it end?" placeholder="Example: Punishment done; no new case since." run={(t) => api.post(`/discipline/${c.id}/close`, { note: t })} onClose={() => setModal(null)} onDone={() => done('Case closed')} />}
      {modal === 'dismiss' && <TextForm title="Dismiss the case" label="Why is it dismissed?" placeholder="Example: Not proven; the pupil was in class at that time." run={(t) => api.post(`/discipline/${c.id}/dismiss`, { note: t })} onClose={() => setModal(null)} onDone={() => done('Case dismissed')} />}
      {modal === 'approve' && <TextForm title="Approve the decision" label={`${c.actionLabel}: a note (optional)`} optional run={(t) => api.post(`/discipline/${c.id}/head`, { approve: true, note: t })} onClose={() => setModal(null)} onDone={() => done('Approved')} />}
      {modal === 'return' && <TextForm title="Send the decision back" label="What should change?" run={(t) => api.post(`/discipline/${c.id}/head`, { approve: false, note: t })} onClose={() => setModal(null)} onDone={() => done('Sent back')} />}
      {modal === 'change' && <ChangeForm c={c} meta={meta} onClose={() => setModal(null)} onDone={(ch) => done(ch ? 'Case corrected' : 'Nothing changed')} />}
    </>
  );
}

function NoteBox({ c, onSaved }) {
  const [text, setText] = useState(''); const [follow, setFollow] = useState(false);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await api.post(`/discipline/${c.id}/notes`, { text, followUp: follow }); setText(''); setFollow(false); onSaved(); } catch (err) { setError(err.message); } setBusy(false); };
  return (
    <Panel title="Write in the diary">
      <form className="stack" onSubmit={save}>
        <label>{c.status === 'open' ? 'What you found (statements, what the pupil said ...)' : 'Note'}<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} required minLength={3} maxLength={3000} /></label>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          {c.status === 'decided' ? <label className="checkline"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> This is the follow-up</label> : <span />}
          <Btn className="p" busy={busy}>Save the note</Btn>
        </div>
        <ErrorNote error={error} />
      </form>
    </Panel>
  );
}

function DecideForm({ c, meta, onClose, onDone }) {
  const [f, setF] = useState({ action: c.action || '', note: c.action ? c.actionNote || '' : '', suspensionDays: c.suspensionDays || 3, suspensionFrom: c.suspensionFrom || addDays(meta.today, 1), followUpOn: c.followUpOn || '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const waits = meta.headOnly.includes(f.action) && !meta.isHead;
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try { const r = await api.post(`/discipline/${c.id}/decide`, { ...f, suspensionDays: Number(f.suspensionDays), followUpOn: f.followUpOn || null }); onDone(r.status); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal wide title="Decide the action" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fdec" busy={busy}>{waits ? 'Send to the Head Master' : 'Save the decision'}</Btn></>}>
      <form id="fdec" className="stack" onSubmit={save}>
        <label>Action<select value={f.action} onChange={(e) => set('action', e.target.value)} required><option value="">Choose</option>{Object.entries(meta.actions).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        {f.action === 'suspension' && <div className="fg">
          <label>Days<input type="number" min={1} max={90} value={f.suspensionDays} onChange={(e) => set('suspensionDays', e.target.value)} required /></label>
          <label>From<input type="date" value={f.suspensionFrom} min={addDays(meta.today, -30)} onChange={(e) => set('suspensionFrom', e.target.value)} required /></label>
        </div>}
        <label>Details<textarea rows={3} value={f.note} onChange={(e) => set('note', e.target.value)} required minLength={3} maxLength={2000}
          placeholder={f.action === 'punishment' ? 'Example: Slash grass behind the dining hall, 2 afternoons; the duty teacher checks.' : f.action === 'none' ? 'Why there is no action' : 'What, how long, who checks it'} /></label>
        <label>Follow up on (optional)<input type="date" value={f.followUpOn} min={meta.today} onChange={(e) => set('followUpOn', e.target.value)} style={{ maxWidth: 200 }} /></label>
        {waits && <div className="warnbox" role="status">A {f.action} needs the Head Master: it will wait for his/her approval.</div>}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function ParentForm({ c, meta, onClose, onDone }) {
  const [f, setF] = useState({ how: 'meeting', on: meta.today, text: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const app = f.how === 'app';
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await api.post(`/discipline/${c.id}/parent`, f); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  const pick = (how) => setF({ ...f, how, text: how === 'app' && !f.text ? `${c.student}: ${c.categoryLabel.toLowerCase()} on ${dmy(c.happenedOn)}.${c.actionLabel ? ` Action: ${c.actionLabel}${c.suspensionDays ? `, ${c.suspensionDays} days from ${dmy(c.suspensionFrom)}` : ''}.` : ''} Please come to school to see the Discipline Master.` : f.text });
  return (
    <Modal title="The parent was told" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fpar" busy={busy}>{app ? 'Send' : 'Save'}</Btn></>}>
      <form id="fpar" className="stack" onSubmit={save}>
        <div className="seg" role="group" aria-label="How">{Object.entries(meta.told).map(([k, t]) => <button key={k} type="button" className={f.how === k ? 'on' : ''} aria-pressed={f.how === k} onClick={() => pick(k)}>{t}</button>)}</div>
        {!app && <label>Day<input type="date" value={f.on} max={meta.today} min={c.happenedOn} onChange={(e) => set('on', e.target.value)} style={{ maxWidth: 200 }} /></label>}
        <label>{app ? 'Message to the parents app' : 'What was said'}<textarea rows={4} value={f.text} onChange={(e) => set('text', e.target.value)} required minLength={app ? 10 : 3} maxLength={app ? 500 : 2000} />
          {app && <span className="small muted">{f.text.length} / 500</span>}</label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function ChangeForm({ c, meta, onClose, onDone }) {
  const [f, setF] = useState({ happenedOn: c.happenedOn, place: c.place || '', category: c.category, severity: c.severity, what: c.what, witnesses: c.witnesses || '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { const r = await api.put(`/discipline/${c.id}`, f); onDone(r.changed); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal wide title="Correct the case" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fchg" busy={busy}>Save</Btn></>}>
      <form id="fchg" className="stack" onSubmit={save}>
        <div className="fg">
          <label>Day<input type="date" value={f.happenedOn} max={meta.today} onChange={(e) => set('happenedOn', e.target.value)} required /></label>
          <label>Place<input value={f.place} onChange={(e) => set('place', e.target.value)} maxLength={120} /></label>
          <label>Kind<select value={f.category} onChange={(e) => set('category', e.target.value)}>{Object.entries(meta.categories).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label>How serious<select value={f.severity} onChange={(e) => set('severity', e.target.value)}>{Object.entries(meta.severity).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        </div>
        <label>What happened<textarea rows={4} value={f.what} onChange={(e) => set('what', e.target.value)} required minLength={10} maxLength={3000} /></label>
        <label>Witnesses<input value={f.witnesses} onChange={(e) => set('witnesses', e.target.value)} maxLength={1000} /></label>
        <p className="small muted" style={{ margin: 0 }}>The change is written in the diary.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function TextForm({ title, label, placeholder, optional, run, onClose, onDone }) {
  const [t, setT] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await run(t); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="ftext" busy={busy}>Save</Btn></>}>
      <form id="ftext" className="stack" onSubmit={save}><label>{label}<textarea rows={3} value={t} onChange={(e) => setT(e.target.value)} required={!optional} minLength={optional ? 0 : 3} maxLength={2000} placeholder={placeholder} autoFocus /></label><ErrorNote error={error} /></form>
    </Modal>
  );
}
