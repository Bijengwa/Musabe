// Prefects (2026-12-08): the school's prefect posts, who holds them (by year and term), and the elections. Votes are cast on
// printed ballot papers; the totals are typed in and sent to the Head Master, who approves the winners. Appointed posts
// (no election) are added by the Discipline Master. A post is ended with a reason, never deleted.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, useToast } from '../components/ui';
import PupilPick from '../components/pupilpick';

const STATUS_TONE = { draft: 'info', counted: 'warn', approved: 'ok', cancelled: '' };
const SEX_OF = { M: 'boy', F: 'girl' };
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };
const sexNote = (post) => (p) => (post && post.sex !== 'any' && SEX_OF[p.sex] && `${SEX_OF[p.sex]}s` !== post.sex ? `For ${post.sex} only` : '');

function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}
const schoolIdOf = (part) => (part ? Number(part.split('=')[1]) : undefined);
function useMeta(part) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/prefects/meta${qs(part)}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  useEffect(() => { load(); }, [load]);
  useLive(['prefect'], load);
  return [meta, error, load];
}

export default function Prefects() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="election/:id" element={<ElectionPage />} />
    </Routes>
  );
}

function Home() {
  const part = useSchoolPart();
  const [meta, metaError, reloadMeta] = useMeta(part);
  const [sp, setSp] = useSearchParams();
  const tab = ['elections', 'posts'].includes(sp.get('tab')) ? sp.get('tab') : 'prefects';
  return (
    <>
      <PageHead title="Prefects" sub="The prefect posts, who holds them, and the elections. The Head Master approves the results of an election." />
      <ErrorNote error={metaError} />
      {!meta ? (metaError ? null : <Loading />) : (
        <>
          <Tabs tabs={[['prefects', 'Prefects'], ['elections', 'Elections'], ['posts', 'Posts', meta.posts.filter((p) => p.active).length]]} value={tab} onChange={(t) => setSp({ tab: t }, { replace: true })} />
          {tab === 'prefects' && <Holders meta={meta} part={part} reloadMeta={reloadMeta} />}
          {tab === 'elections' && <Elections meta={meta} part={part} />}
          {tab === 'posts' && <Posts meta={meta} part={part} reload={reloadMeta} />}
        </>
      )}
    </>
  );
}

// ---------- Who holds the posts ----------
function Holders({ meta, part, reloadMeta }) {
  const [when, setWhen] = useState({ year: '', term: '' });
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const query = qs(part, when.year && `year=${when.year}`, when.year && when.term && `term=${when.term}`);
  const load = useCallback(() => api.get(`/prefects${query}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [query]);
  useEffect(() => { load(); }, [load]);
  useLive(['prefect'], load);
  const years = [...new Set([meta.now.year, ...meta.years])].sort((a, b) => b - a);
  const active = meta.posts.filter((p) => p.active);
  const seats = active.reduce((n, p) => n + p.seats, 0); const held = active.reduce((n, p) => n + p.holders, 0);
  const done = (msg) => { setModal(null); toast(msg); load(); reloadMeta(); };
  return (
    <>
      {!when.year && (
        <div className="kpis">
          <Kpi label="Prefects now" value={held} sub={`${active.length} post${active.length === 1 ? '' : 's'}`} />
          <Kpi label="Empty seats" value={Math.max(seats - held, 0)} tone={seats > held ? 'warn' : ''} sub={`of ${seats}`} />
          <Kpi label="This term" value={`Term ${meta.now.term}`} sub={String(meta.now.year)} />
        </div>
      )}
      <div className="toolbar">
        <select aria-label="Year" value={when.year} onChange={(e) => setWhen({ year: e.target.value, term: '' })}><option value="">Now</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        {when.year && <select aria-label="Term" value={when.term} onChange={(e) => setWhen({ ...when, term: e.target.value })}><option value="">Both terms</option><option value="1">Term 1</option><option value="2">Term 2</option></select>}
        <ExcelButton href={`/api/prefects/export.xlsx${query}`} />
        {meta.office && <button className="btn p" onClick={() => setModal({ kind: 'appoint' })} disabled={!active.length} title={active.length ? undefined : 'Add a post first'}><Icon name="plus" /> Appoint a prefect</button>}
      </div>
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.prefects.length ? (
          <Empty icon="users" title={when.year ? 'No prefect in this year' : 'No prefect now'}
            steps={meta.office ? ['Add the posts (Posts tab): Head Prefect, Dormitory Prefect, Class Monitor ...', 'Hold an election (Elections tab), or appoint a prefect here.', 'The Head Master approves the election results.'] : undefined} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Post</th><th className="stick">Pupil</th><th>Class</th><th>Year</th><th>How</th><th>From</th>{when.year && <th>Ended</th>}{meta.office && !when.year && <th />}</tr></thead>
            <tbody>{d.prefects.map((p) => (
              <tr key={p.id}><td><b>{p.post}</b></td><td className="stick">{p.student}<div className="small muted">{p.admissionNo}</div></td><td className="nowrap">{p.className || '—'}</td>
                <td className="nowrap">{p.year}, term {p.term}</td><td>{p.how === 'elected' ? <><span className="pill ok">Elected</span>{p.election && <div className="small muted">{p.election}</div>}</> : <span className="pill">Appointed</span>}</td>
                <td className="nowrap">{dmy(p.startedOn)}</td>
                {when.year && <td>{p.endedOn ? <>{dmy(p.endedOn)}<div className="small muted">{p.endReason}</div></> : <span className="pill info">Still holds it</span>}</td>}
                {meta.office && !when.year && <td><button className="btn sm" onClick={() => setModal({ kind: 'end', p })}>End</button></td>}
              </tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {modal?.kind === 'appoint' && <Appoint meta={meta} part={part} onClose={() => setModal(null)} onDone={() => done('Prefect appointed')} />}
      {modal?.kind === 'end' && <EndPost p={modal.p} part={part} onClose={() => setModal(null)} onDone={() => done('Post ended')} />}
    </>
  );
}

function Appoint({ meta, part, onClose, onDone }) {
  const posts = meta.posts.filter((p) => p.active);
  const [postId, setPostId] = useState(String((posts.find((p) => p.holders < p.seats) || posts[0])?.id || ''));
  const [pupil, setPupil] = useState(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const post = posts.find((p) => String(p.id) === postId);
  const full = post && post.holders >= post.seats;
  const save = async () => {
    setError('');
    if (!pupil) { setError('Choose the pupil.'); return; }
    setBusy(true);
    try { await api.post('/prefects', { postId: Number(postId), studentId: pupil.id, schoolId: schoolIdOf(part) }); onDone(); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title="Appoint a prefect" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" busy={busy} disabled={!pupil || full} onClick={save}>Appoint</Btn></>}>
      <div className="stack">
        <label>Post<select value={postId} onChange={(e) => { setPostId(e.target.value); setPupil(null); }}>{posts.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.holders} of {p.seats}{p.sex !== 'any' ? `, ${p.sex}` : ''})</option>)}</select></label>
        {full && <div className="warnbox" role="status">All the seats of {post.name} are taken. End one first (Prefects list), or add seats (Posts tab).</div>}
        {pupil ? (
          <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}><div><b>{pupil.name}</b> <span className="muted">{pupil.admissionNo} · {pupil.className || 'no class'}</span></div>
            <button type="button" className="btn sm" onClick={() => setPupil(null)}>Change</button></div>
        ) : <PupilPick url="/prefects/pupils" school={part} onPick={setPupil} note={sexNote(post)} />}
        <p className="small muted" style={{ margin: 0 }}>For this term: term {meta.now.term}, {meta.now.year}.</p>
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

const END_REASONS = ['End of the year', 'Left the school', 'Removed for discipline', 'Resigned', 'Finished school (Form IV / Std VII)'];
function EndPost({ p, part, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await api.post(`/prefects/${p.id}/end`, { reason, schoolId: schoolIdOf(part) }); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={`End: ${p.student}, ${p.post}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fend" busy={busy}>End the post</Btn></>}>
      <form id="fend" className="stack" onSubmit={save}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{END_REASONS.map((r) => <button key={r} type="button" className={`btn sm${reason === r ? ' p' : ''}`} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
        <label>Why it ends<input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={200} /></label>
        <p className="small muted" style={{ margin: 0 }}>It stays in the list of past prefects.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// ---------- Elections ----------
function Elections({ meta, part }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const load = useCallback(() => api.get(`/prefects/elections${qs(part)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [part]);
  useEffect(() => { load(); }, [load]);
  useLive(['prefect'], load);
  return (
    <>
      {meta.office && <div className="toolbar"><button className="btn p" onClick={() => setAdding(true)} disabled={!meta.posts.some((p) => p.active)} title={meta.posts.some((p) => p.active) ? undefined : 'Add the posts first'}><Icon name="plus" /> New election</button></div>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.elections.length ? (
          <Empty icon="flag" title="No election yet" steps={meta.office ? ['Press New election: the title and the day of the vote.', 'Add the candidates for each post, then print the ballot papers.', 'After the vote, type the totals and send them to the Head Master.'] : undefined} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Election</th><th>Day of the vote</th><th>For</th><th className="n">Candidates</th><th className="n">Voted</th><th>Status</th></tr></thead>
            <tbody>{d.elections.map((e) => (
              <tr key={e.id} className="clickrow" tabIndex={0} onClick={() => navigate(`election/${e.id}`)} onKeyDown={(k) => { if (k.key === 'Enter') navigate(`election/${e.id}`); }}>
                <td><Link to={`election/${e.id}`} onClick={(x) => x.stopPropagation()}><b>{e.title}</b></Link></td><td className="nowrap">{dmy(e.heldOn)}</td><td className="nowrap">{e.year}, term {e.term}</td>
                <td className="n">{e.candidates}</td><td className="n">{e.voters ?? '—'}</td><td><span className={`pill ${STATUS_TONE[e.status]}`}>{e.statusLabel}</span></td>
              </tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {adding && <NewElection meta={meta} part={part} onClose={() => setAdding(false)} onDone={(id) => navigate(`election/${id}`)} />}
    </>
  );
}

function NewElection({ meta, part, onClose, onDone }) {
  const y = Number(meta.today.slice(0, 4));
  const [f, setF] = useState({ title: `Prefect elections ${meta.now.term === 2 ? y + 1 : y}`, heldOn: meta.today, year: meta.now.term === 2 ? y + 1 : y, term: meta.now.term === 2 ? 1 : 2, note: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { const r = await api.post('/prefects/elections', { ...f, year: Number(f.year), term: Number(f.term), schoolId: schoolIdOf(part) }); onDone(r.id); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title="New election" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fel" busy={busy}>Create</Btn></>}>
      <form id="fel" className="stack" onSubmit={save}>
        <label>Title<input value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={3} maxLength={120} autoFocus /></label>
        <div className="fg">
          <label>Day of the vote<input type="date" value={f.heldOn} min={`${y - 1}-01-01`} max={`${y + 1}-12-31`} onChange={(e) => set('heldOn', e.target.value)} required /></label>
          <label>Prefects for the year<input type="number" min={2000} max={2100} value={f.year} onChange={(e) => set('year', e.target.value)} required /></label>
          <label>Term<select value={f.term} onChange={(e) => set('term', e.target.value)}><option value={1}>Term 1</option><option value={2}>Term 2</option></select></label>
        </div>
        <label>Note (optional)<input value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={500} placeholder="Example: Forms I to III vote; Form IV does not." /></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function ElectionPage() {
  const { id } = useParams();
  const part = useSchoolPart();
  const [meta] = useMeta(part);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const load = useCallback(() => api.get(`/prefects/elections/${id}${qs(part)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [id, part]);
  useEffect(() => { if (part !== 'school=') load(); }, [load, part]);
  useLive(['prefect'], load);
  const back = <p className="small"><Link to="/prefects?tab=elections">← Elections</Link></p>;
  if (!d || !meta) return <>{error ? <>{back}<ErrorNote error={error} /></> : <Loading />}</>;
  const e = d.election;
  const done = (msg) => { setModal(null); toast(msg); load(); };
  const print = (ballot) => `/api/prefects/elections/${e.id}/print.html${qs(part, ballot && 'ballot=1')}`;
  const live = d.candidates.filter((k) => !k.withdrawn);
  return (
    <>
      <PageHead title={e.title} sub={`Vote on ${dmy(e.heldOn)} · prefects for ${e.year}, term ${e.term}`}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {live.length > 0 && e.status === 'draft' && <a className="btn" href={print(true)} target="_blank" rel="noreferrer"><Icon name="file" /> Ballot paper</a>}
          {live.length > 0 && <a className="btn" href={print(false)} target="_blank" rel="noreferrer"><Icon name="file" /> Results</a>}
          {d.canApprove && <><button className="btn p" onClick={() => setModal('approve')}><Icon name="check" /> Approve the results</button><button className="btn" onClick={() => setModal('return')}>Send back</button></>}
          {d.canCancel && <button className="btn" onClick={() => setModal('cancel')}>Cancel the election</button>}
        </div>
      </PageHead>
      {back}
      <p><span className={`pill ${STATUS_TONE[e.status]}`}>{e.statusLabel}</span>
        {e.countedBy && <span className="small muted"> · Counted by {e.countedBy}</span>}{e.approvedBy && <span className="small muted"> · Approved by {e.approvedBy}</span>}</p>
      {e.note && <div className={e.note.includes('Sent back') && e.status === 'draft' ? 'warnbox' : 'small muted'} style={{ whiteSpace: 'pre-line', marginBottom: 12 }}>{e.note}</div>}
      {e.status === 'counted' && !d.canApprove && <div className="warnbox" role="status">The results wait for the Head Master.</div>}
      {d.canEdit ? <VoteSheet d={d} meta={meta} part={part} onSaved={(msg) => { toast(msg); load(); }} onAdd={() => setModal('add')} reload={load} /> : <ResultsView d={d} />}
      {modal === 'add' && <AddCandidate e={e} meta={meta} part={part} onClose={() => setModal(null)} onDone={() => done('Candidate added')} />}
      {modal === 'approve' && <NoteForm title="Approve the results" label="Note (optional)" optional sub="The winners become the prefects. The pupils who hold these posts now will end." button="Approve"
        run={(note) => api.post(`/prefects/elections/${e.id}/approve`, { approve: true, note, schoolId: schoolIdOf(part) })} onClose={() => setModal(null)} onDone={() => done('Results approved: the new prefects are in the list')} />}
      {modal === 'return' && <NoteForm title="Send the results back" label="What is wrong?" button="Send back"
        run={(note) => api.post(`/prefects/elections/${e.id}/approve`, { approve: false, note, schoolId: schoolIdOf(part) })} onClose={() => setModal(null)} onDone={() => done('Sent back')} />}
      {modal === 'cancel' && <NoteForm title="Cancel the election" label="Why is it cancelled?" button="Cancel the election"
        run={(reason) => api.post(`/prefects/elections/${e.id}/cancel`, { reason, schoolId: schoolIdOf(part) })} onClose={() => setModal(null)} onDone={() => done('Election cancelled')} />}
    </>
  );
}

const byPost = (cands) => [...cands.reduce((m, k) => m.set(k.postId, [...(m.get(k.postId) || []), k]), new Map()).entries()];

function VoteSheet({ d, meta, part, onSaved, onAdd, reload }) {
  const e = d.election;
  const live = useMemo(() => d.candidates.filter((k) => !k.withdrawn), [d.candidates]);
  const [voters, setVoters] = useState(e.voters ?? '');
  const [spoilt, setSpoilt] = useState(e.spoilt ?? '');
  const [votes, setVotes] = useState(() => Object.fromEntries(live.map((k) => [k.id, k.votes ?? ''])));
  const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const toast = useToast();
  const vote = (k) => votes[k.id] ?? k.votes ?? '';
  const save = async (count) => {
    setError(''); setBusy(count ? 'count' : 'save');
    try { await api.post(`/prefects/elections/${e.id}/votes`, { voters, spoilt, votes: Object.fromEntries(live.map((k) => [k.id, vote(k)])), count, schoolId: schoolIdOf(part) }); onSaved(count ? 'Results sent to the Head Master' : 'Votes saved'); } catch (err) { setError(err.message); }
    setBusy('');
  };
  const withdraw = async (k) => {
    try { await api.post(`/prefects/elections/${e.id}/candidates/${k.id}/withdraw`, { schoolId: schoolIdOf(part) }); toast(`${k.student} withdrawn`); reload(); } catch (err) { setError(err.message); }
  };
  const seatsOf = (postId) => meta.posts.find((p) => p.id === postId)?.seats || 1;
  const leaders = (list, seats) => {
    const n = list.map((k) => (vote(k) === '' ? null : Number(vote(k))));
    if (n.some((v) => v == null)) return new Set();
    const sorted = [...n].sort((a, b) => b - a);
    return new Set(list.filter((_, i) => n[i] >= sorted[seats - 1] && n[i] > (sorted[seats] ?? -1)).map((k) => k.id));
  };
  return (
    <div className="stack">
      <div className="toolbar" style={{ marginTop: 0 }}>
        <button className="btn p" onClick={onAdd}><Icon name="plus" /> Add a candidate</button>
        <span className="small muted">After the vote: count the papers, write the totals, save, then send to the Head Master.</span>
      </div>
      {!live.length ? <Panel><Empty icon="users" title="No candidate yet" steps={['Press Add a candidate: choose the post and the pupil.', 'Print the ballot paper when all are in.']} /></Panel> : (
        <>
          <Panel title="Ballot papers">
            <div className="fg">
              <label>How many voted<input type="number" min={0} max={100000} value={voters} onChange={(x) => setVoters(x.target.value)} /></label>
              <label>Spoilt papers<input type="number" min={0} max={100000} value={spoilt} onChange={(x) => setSpoilt(x.target.value)} /></label>
            </div>
          </Panel>
          {byPost(live).map(([postId, list]) => {
            const seats = seatsOf(postId); const lead = leaders(list, seats);
            return (
              <Panel key={postId} flush title={list[0].post} sub={`${seats} seat${seats > 1 ? 's' : ''} · ${list.length} candidate${list.length > 1 ? 's' : ''}`}>
                <div className="tw"><table className="stafftable"><thead><tr><th>Candidate</th><th>Class</th><th className="n" style={{ width: 120 }}>Votes</th><th /><th /></tr></thead>
                  <tbody>{list.map((k) => (
                    <tr key={k.id}><td><b>{k.student}</b> <span className="small muted">{k.admissionNo}</span></td><td className="nowrap">{k.className || '—'}</td>
                      <td className="n"><input type="number" min={0} max={100000} aria-label={`Votes for ${k.student}`} value={vote(k)} onChange={(x) => setVotes({ ...votes, [k.id]: x.target.value })} style={{ width: 100, textAlign: 'right' }} /></td>
                      <td>{lead.has(k.id) && <span className="pill ok">Leading</span>}</td>
                      <td><button className="btn sm" onClick={() => withdraw(k)}>Withdraw</button></td></tr>
                  ))}</tbody></table></div>
              </Panel>
            );
          })}
          <ErrorNote error={error} />
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <Btn busy={busy === 'save'} disabled={!!busy} onClick={() => save(false)}>Save the votes</Btn>
            <Btn className="p" busy={busy === 'count'} disabled={!!busy} onClick={() => save(true)}>Send to the Head Master</Btn>
          </div>
        </>
      )}
    </div>
  );
}

function ResultsView({ d }) {
  const e = d.election;
  const live = d.candidates.filter((k) => !k.withdrawn);
  if (!live.length) return <Panel><Empty icon="users" title="No candidate" /></Panel>;
  return (
    <div className="stack">
      {e.voters != null && <p className="small" style={{ margin: 0 }}>Voted: <b>{e.voters}</b> · Spoilt papers: <b>{e.spoilt ?? 0}</b></p>}
      {byPost(live).map(([postId, list]) => {
        const r = d.results.find((x) => x.postId === postId);
        return (
          <Panel key={postId} flush title={list[0].post} sub={`${r?.seats || 1} seat${(r?.seats || 1) > 1 ? 's' : ''}`} right={r?.tie ? <span className="pill bad">Tie at the last seat</span> : r?.missing ? <span className="pill warn">Votes missing</span> : null}>
            <div className="tw"><table className="stafftable"><thead><tr><th>Candidate</th><th>Class</th><th className="n">Votes</th><th>Result</th></tr></thead>
              <tbody>{[...list].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1)).map((k) => (
                <tr key={k.id}><td><b>{k.student}</b> <span className="small muted">{k.admissionNo}</span></td><td className="nowrap">{k.className || '—'}</td><td className="n">{k.votes ?? '—'}</td>
                  <td>{k.won ? <span className="pill ok">{e.status === 'approved' ? 'Elected' : 'Wins'}</span> : ''}</td></tr>
              ))}</tbody></table></div>
          </Panel>
        );
      })}
      {d.candidates.some((k) => k.withdrawn) && <p className="small muted" style={{ margin: 0 }}>Withdrew: {d.candidates.filter((k) => k.withdrawn).map((k) => `${k.student} (${k.post})`).join(', ')}.</p>}
    </div>
  );
}

function AddCandidate({ e, meta, part, onClose, onDone }) {
  const posts = meta.posts.filter((p) => p.active);
  const [postId, setPostId] = useState(String(posts[0]?.id || ''));
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const post = posts.find((p) => String(p.id) === postId);
  const pick = async (p) => {
    setError(''); setBusy(true);
    try { await api.post(`/prefects/elections/${e.id}/candidates`, { postId: Number(postId), studentId: p.id, schoolId: schoolIdOf(part) }); onDone(); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Add a candidate" onClose={onClose} footer={<button className="btn" onClick={onClose}>Back</button>}>
      <div className="stack">
        <label>Post<select value={postId} onChange={(x) => setPostId(x.target.value)}>{posts.map((p) => <option key={p.id} value={p.id}>{p.name}{p.sex !== 'any' ? ` (${p.sex})` : ''}</option>)}</select></label>
        {busy ? <Loading rows={1} columns={1} /> : <PupilPick url="/prefects/pupils" school={part} onPick={pick} note={sexNote(post)} />}
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

function NoteForm({ title, sub, label, button, optional, run, onClose, onDone }) {
  const [t, setT] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (x) => { x.preventDefault(); setError(''); setBusy(true); try { await run(t); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fnote" busy={busy}>{button}</Btn></>}>
      <form id="fnote" className="stack" onSubmit={save}>
        {sub && <p className="small" style={{ margin: 0 }}>{sub}</p>}
        <label>{label}<textarea rows={3} value={t} onChange={(x) => setT(x.target.value)} required={!optional} minLength={optional ? 0 : 3} maxLength={500} autoFocus /></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// ---------- Posts ----------
function Posts({ meta, part, reload }) {
  const [edit, setEdit] = useState(null);
  const toast = useToast();
  return (
    <>
      {meta.office && <div className="toolbar"><button className="btn p" onClick={() => setEdit({})}><Icon name="plus" /> Add a post</button></div>}
      <Panel flush>
        {!meta.posts.length ? <Empty icon="flag" title="No post yet" steps={meta.office ? ['Add each post: Head Prefect, Dormitory Prefect, Games Prefect, Class Monitor ...', 'Say how many pupils hold it and whether it is for boys, girls or any.'] : undefined} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="n">No.</th><th>Post</th><th className="n">Seats</th><th>For</th><th className="n">Held now</th><th>Duties</th>{meta.office && <th />}</tr></thead>
            <tbody>{meta.posts.map((p) => (
              <tr key={p.id} style={p.active ? undefined : { opacity: 0.6 }}><td className="n">{p.sn || ''}</td><td><b>{p.name}</b>{!p.active && <span className="pill" style={{ marginLeft: 6 }}>Off</span>}</td>
                <td className="n">{p.seats}</td><td>{p.sexLabel}</td><td className="n" style={{ color: p.active && p.holders < p.seats ? 'var(--warn)' : undefined }}>{p.holders}</td>
                <td className="small">{p.duties || <span className="muted">—</span>}</td>{meta.office && <td><button className="btn sm" onClick={() => setEdit(p)}><Icon name="edit" /> Change</button></td>}</tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {edit && <PostForm p={edit} meta={meta} part={part} onClose={() => setEdit(null)} onDone={(m) => { setEdit(null); toast(m); reload(); }} />}
    </>
  );
}

function PostForm({ p, meta, part, onClose, onDone }) {
  const isNew = !p.id;
  const [f, setF] = useState({ name: p.name || '', seats: p.seats || 1, sex: p.sex || 'any', sn: p.sn ?? (meta.posts.length + 1), duties: p.duties || '', active: p.active ?? true });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    const body = { ...f, seats: Number(f.seats), sn: Number(f.sn) || 0, schoolId: schoolIdOf(part) };
    try { if (isNew) await api.post('/prefects/posts', body); else await api.put(`/prefects/posts/${p.id}`, body); onDone(isNew ? 'Post added' : 'Post saved'); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={isNew ? 'Add a post' : `Change: ${p.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fpost" busy={busy}>Save</Btn></>}>
      <form id="fpost" className="stack" onSubmit={save}>
        <label>Name of the post<input value={f.name} onChange={(e) => set('name', e.target.value)} required minLength={3} maxLength={80} autoFocus placeholder="Example: Head Prefect" /></label>
        <div className="fg">
          <label>Seats (pupils)<input type="number" min={Math.max(1, p.holders || 0)} max={60} value={f.seats} onChange={(e) => set('seats', e.target.value)} required /></label>
          <label>For<select value={f.sex} onChange={(e) => set('sex', e.target.value)}>{Object.entries(meta.sex).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label>Order in the list<input type="number" min={0} max={999} value={f.sn} onChange={(e) => set('sn', e.target.value)} /></label>
        </div>
        <label>Duties (optional)<textarea rows={2} value={f.duties} onChange={(e) => set('duties', e.target.value)} maxLength={500} /></label>
        {!isNew && <label className="checkline"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} disabled={p.holders > 0 && f.active} /> In use{p.holders > 0 ? ' (end its prefects first to switch it off)' : ''}</label>}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
