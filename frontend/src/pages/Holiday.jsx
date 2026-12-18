// Holiday packages (2026-12-08): the work pupils take home for a holiday. Teachers write the work of their own classes and
// subjects (typed, and/or a PDF / Word file) and send it; the Academic Master approves or returns it, gives the package
// out (the parents are told in the parents app), prints a booklet per class, and closes it when marking is done.
// After the holiday the teacher ticks who brought the work back and writes the marks.
import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, useToast } from '../components/ui';

const STATUS_TONE = { draft: 'info', given: 'ok', closed: '', cancelled: '' };
const WORK_TONE = { draft: '', sent: 'warn', approved: 'ok', returned: 'bad', withdrawn: '' };
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };
const kb = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : '');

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
  useEffect(() => { if (part === 'school=') return; api.get(`/holiday/meta${qs(part)}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  return [meta, error];
}

export default function Holiday() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path=":id" element={<PackagePage />} />
      <Route path="work/:wid" element={<MarksPage />} />
    </Routes>
  );
}

// ---------- The packages ----------
function Home() {
  const part = useSchoolPart();
  const [meta, metaError] = useMeta(part);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/holiday${qs(part)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);
  useEffect(() => { load(); }, [load]);
  useLive(['hpack'], load);
  const open = d?.packages.find((p) => ['draft', 'given'].includes(p.status));
  return (
    <>
      <PageHead title="Holiday packages" sub="Work the pupils take home for the holiday, class by class and subject by subject. Marked when it comes back.">
        {meta?.office && <button className="btn p" onClick={() => setAdding(true)}><Icon name="plus" /> New package</button>}
      </PageHead>
      <ErrorNote error={error || metaError} />
      {open && (
        <div className="kpis">
          <Kpi label={open.title} value={open.statusLabel} sub={open.status === 'draft' ? `to give out ${dmy(open.givenOn)}` : `back on ${dmy(open.dueOn)}`} />
          <Kpi label="Work approved" value={`${open.approved} of ${open.works}`} tone={open.approved < open.works ? 'warn' : ''} sub={open.waiting ? `${open.waiting} waiting for the Academic Master` : 'subjects'} />
          {open.status === 'given' && <Kpi label="Brought back" value={open.back} sub={`${open.marked} marked`} />}
        </div>
      )}
      <Panel flush>
        {!d ? (error ? null : <Loading />) : !d.packages.length ? (
          <Empty icon="book" title="No holiday package yet"
            steps={meta?.office ? ['Press New package: the holiday, the day it is given out and the day it comes back.', 'The teachers write the work of their subjects and send it to you.', 'Approve the work, give the package out, print the booklets.', 'After the holiday the teachers write the marks; close the package.'] : ['The Academic Master starts the package of the holiday.', 'Then write the work of your classes and subjects here.']} />
        ) : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Package</th><th>Given out</th><th>Back on</th><th className="n">Work</th><th className="n">Brought back</th><th>Status</th></tr></thead>
            <tbody>{d.packages.map((p) => (
              <tr key={p.id} className="clickrow" tabIndex={0} onClick={() => navigate(String(p.id))} onKeyDown={(e) => { if (e.key === 'Enter') navigate(String(p.id)); }}>
                <td><Link to={String(p.id)} onClick={(e) => e.stopPropagation()}><b>{p.title}</b></Link><div className="small muted">After term {p.term}, {p.year}</div></td>
                <td className="nowrap">{dmy(p.givenOn)}</td><td className="nowrap">{dmy(p.dueOn)}</td>
                <td className="n">{p.approved} / {p.works}{p.waiting ? <div className="small" style={{ color: 'var(--warn)' }}>{p.waiting} to check</div> : null}</td>
                <td className="n">{p.status === 'draft' ? '—' : `${p.back} (${p.marked} marked)`}</td>
                <td><span className={`pill ${STATUS_TONE[p.status]}`}>{p.statusLabel}</span></td>
              </tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {adding && meta && <PackageForm meta={meta} part={part} onClose={() => setAdding(false)} onDone={(id) => navigate(String(id))} />}
    </>
  );
}

function PackageForm({ meta, part, p, onClose, onDone }) {
  const s = meta.suggest;
  const [f, setF] = useState(p ? { title: p.title, year: p.year, term: p.term, givenOn: p.givenOn, dueOn: p.dueOn, note: p.note || '' } : { title: s.title, year: s.year, term: s.term, givenOn: s.givenOn, dueOn: s.dueOn, note: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const given = p && p.status === 'given';
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    const body = { ...f, year: Number(f.year), term: Number(f.term), schoolId: schoolIdOf(part) };
    try { if (p) { await api.put(`/holiday/${p.id}`, body); onDone(p.id); } else { const r = await api.post('/holiday', body); onDone(r.id); } } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={p ? 'Change the package' : 'New holiday package'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fpkg" busy={busy}>{p ? 'Save' : 'Create'}</Btn></>}>
      <form id="fpkg" className="stack" onSubmit={save}>
        <label>Title<input value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={3} maxLength={120} autoFocus /></label>
        <div className="fg">
          <label>After term<select value={f.term} onChange={(e) => set('term', e.target.value)} disabled={given}><option value={1}>Term 1</option><option value={2}>Term 2</option></select></label>
          <label>Year<input type="number" min={2000} max={2100} value={f.year} onChange={(e) => set('year', e.target.value)} disabled={given} required /></label>
        </div>
        <div className="fg">
          <label>Given out on<input type="date" value={f.givenOn} onChange={(e) => set('givenOn', e.target.value)} disabled={given} required /></label>
          <label>Back on<input type="date" value={f.dueOn} min={f.givenOn} onChange={(e) => set('dueOn', e.target.value)} required /></label>
        </div>
        {!p && <p className="small muted" style={{ margin: 0 }}>{s.fromCalendar ? 'The dates come from the school calendar (the last day of the term and the first day of the next). Change them if needed.' : 'The term dates are not in the school calendar yet: check the two dates.'}</p>}
        <label>A word to the pupils and parents (optional)<textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={1000} placeholder="Example: Do the work neatly in an exercise book; the parent signs each page." /></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// ---------- One package ----------
function PackagePage() {
  const { id } = useParams();
  const part = useSchoolPart();
  const [meta] = useMeta(part);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [cls, setCls] = useState('');
  const toast = useToast();
  const navigate = useNavigate();
  const load = useCallback(() => { if (part === 'school=') return; api.get(`/holiday/${id}${qs(part)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)); }, [id, part]);
  useEffect(() => { load(); }, [load]);
  useLive(['hpack'], load);
  const back = <p className="small"><Link to="/holiday">← Holiday packages</Link></p>;
  if (!d || !meta) return <>{error ? <>{back}<ErrorNote error={error} /></> : <Loading />}</>;
  const p = d.package;
  const live = d.works.filter((w) => w.status !== 'withdrawn');
  const gone = d.works.filter((w) => w.status === 'withdrawn');
  const notReady = live.filter((w) => w.status !== 'approved').length;
  const done = (msg) => { setModal(null); toast(msg); load(); };
  const printClass = cls || String(d.classes[0]?.id || live[0]?.classId || '');
  const classOptions = d.classes.length ? d.classes : [...new Map(live.map((w) => [w.classId, { id: w.classId, label: w.className }])).values()];
  const after = p.status !== 'draft';
  return (
    <>
      <PageHead title={p.title} sub={`After term ${p.term}, ${p.year} · given out ${dmy(p.givenOn)} · back on ${dmy(p.dueOn)}`}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {d.canEdit && <button className="btn" onClick={() => setModal({ kind: 'edit' })}><Icon name="edit" /> Change</button>}
          {d.office && p.status === 'draft' && <button className="btn p" onClick={() => setModal({ kind: 'give' })} disabled={!live.some((w) => w.status === 'approved')} title={live.some((w) => w.status === 'approved') ? undefined : 'Approve some work first'}><Icon name="check" /> Give out</button>}
          {d.office && p.status === 'given' && <button className="btn" onClick={() => setModal({ kind: 'close' })}>Close (marking finished)</button>}
          {d.office && p.status === 'draft' && <button className="btn" onClick={() => setModal({ kind: 'cancel' })}>Cancel</button>}
          {after && d.canExportMarks && <ExcelButton href={`/api/holiday/${p.id}/export.xlsx${qs(part)}`} label="Marks (Excel)" />}
        </div>
      </PageHead>
      {back}
      <p><span className={`pill ${STATUS_TONE[p.status]}`}>{p.statusLabel}</span>
        {p.givenBy && <span className="small muted"> · Given out by {p.givenBy}</span>}{p.closedBy && <span className="small muted"> · Closed by {p.closedBy}</span>}</p>
      {p.cancelReason && <div className="warnbox">Cancelled: {p.cancelReason}</div>}
      {p.note && <p className="small pre" style={{ marginTop: 0 }}>{p.note}</p>}

      {classOptions.length > 0 && (
        <div className="toolbar">
          <span className="small">Booklet to print:</span>
          <select aria-label="Class for the booklet" value={printClass} onChange={(e) => setCls(e.target.value)}>{classOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <a className="btn" href={`/api/holiday/${p.id}/print.html${qs(part, `class=${printClass}`)}`} target="_blank" rel="noreferrer"><Icon name="file" /> Print the booklet</a>
          {p.status === 'draft' && <span className="small muted">Before it is given out the booklet is marked DRAFT.</span>}
        </div>
      )}

      {d.missing.length > 0 && (
        <Panel title="Still to write" sub={d.office ? 'Classes and subjects with no work yet.' : 'Your classes and subjects with no work yet.'}>
          <ul className="list-plain">{d.missing.map((m) => (
            <li key={`${m.classId}:${m.subjectId}`} className="row" style={{ justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
              <span><b>{m.subject}</b> · {m.className}{m.teacher ? <span className="muted"> · {m.teacher}</span> : d.office ? <span className="muted"> · no teacher</span> : null}</span>
              {m.canAdd && <button className="btn sm" onClick={() => setModal({ kind: 'work', pair: m })}><Icon name="plus" /> Write the work</button>}
            </li>
          ))}</ul>
        </Panel>
      )}

      <Panel flush title="The work" sub={after ? 'Open a work to tick who brought it back and write the marks.' : notReady ? `${notReady} not approved yet.` : undefined}>
        {!live.length ? <Empty icon="book" title="No work yet" steps={p.status === 'draft' ? ['Each teacher writes the work of his/her class and subject (typed or a PDF / Word file).', 'Send it to the Academic Master to approve.'] : undefined} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Class</th><th>Subject</th><th>Teacher</th><th>The work</th><th className="n">Out of</th>{after ? <><th className="n">Back</th><th className="n">Average</th></> : <th>Status</th>}<th /></tr></thead>
            <tbody>{live.map((w) => (
              <tr key={w.id}>
                <td className="nowrap">{w.className}</td><td><b>{w.subject}</b></td><td>{w.teacher}</td>
                <td style={{ maxWidth: 340 }}>
                  {w.instructions && <div className="small" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{w.instructions}</div>}
                  {w.fileId && <a className="small" href={`/api/holiday/files/${w.fileId}`} download><Icon name="file" /> {w.fileName} <span className="muted">{kb(w.fileSize)}</span></a>}
                  {w.status === 'returned' && w.reviewNote && <div className="small" style={{ color: 'var(--bad)' }}>Returned: {w.reviewNote}</div>}
                </td>
                <td className="n">{w.outOf ?? '—'}</td>
                {after ? <><td className="n">{w.canSeeMarks ? <>{w.back} / {w.pupils}<div className="small muted">{w.marked} marked</div></> : '—'}</td><td className="n">{w.canSeeMarks ? (w.average ?? '—') : '—'}</td></>
                  : <td><span className={`pill ${WORK_TONE[w.status]}`}>{w.statusLabel}</span></td>}
                <td className="nowrap">
                  <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                    {w.canReview && <button className="btn sm p" onClick={() => setModal({ kind: 'review', w })}>Check</button>}
                    {w.canEdit && <button className="btn sm" onClick={() => setModal({ kind: 'work', w })}><Icon name="edit" /> {w.status === 'sent' ? 'Change' : 'Edit'}</button>}
                    {d.office && p.status === 'draft' && w.status === 'approved' && <button className="btn sm" onClick={() => setModal({ kind: 'review', w })}>Return</button>}
                    {w.canWithdraw && <button className="btn sm" onClick={() => setModal({ kind: 'withdraw', w })}>Withdraw</button>}
                    {after && w.canSeeMarks && <button className={`btn sm${w.canMark ? ' p' : ''}`} onClick={() => navigate(`../work/${w.id}`)}>{w.canMark ? 'Marks' : 'See marks'}</button>}
                  </div>
                </td>
              </tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {gone.length > 0 && <p className="small muted">Withdrawn: {gone.map((w) => `${w.subject}, ${w.className} (${w.reviewNote})`).join('; ')}.</p>}

      {modal?.kind === 'edit' && <PackageForm meta={meta} part={part} p={p} onClose={() => setModal(null)} onDone={() => done('Package saved')} />}
      {modal?.kind === 'work' && <WorkForm pkg={p} w={modal.w} pair={modal.pair} office={d.office} part={part} onClose={() => setModal(null)} onDone={(m) => done(m)} />}
      {modal?.kind === 'review' && <ReviewForm w={modal.w} onClose={() => setModal(null)} onDone={(m) => done(m)} />}
      {modal?.kind === 'withdraw' && <TextForm title={`Withdraw: ${modal.w.subject}, ${modal.w.className}`} label="Why is it withdrawn?" button="Withdraw"
        run={(reason) => api.post(`/holiday/works/${modal.w.id}/withdraw`, { reason })} onClose={() => setModal(null)} onDone={() => done('Work withdrawn')} />}
      {modal?.kind === 'give' && <GiveForm p={p} live={live} notReady={notReady} part={part} onClose={() => setModal(null)} onDone={(m) => done(m)} />}
      {modal?.kind === 'close' && <TextForm title="Close the package" sub="Close it when the teachers have finished the marks. After that the marks cannot change." optional label="Note (optional)" button="Close the package"
        run={() => api.post(`/holiday/${p.id}/close`, { schoolId: schoolIdOf(part) })} onClose={() => setModal(null)} onDone={() => done('Package closed')} />}
      {modal?.kind === 'cancel' && <TextForm title="Cancel the package" label="Why is it cancelled?" button="Cancel the package"
        run={(reason) => api.post(`/holiday/${p.id}/cancel`, { reason, schoolId: schoolIdOf(part) })} onClose={() => setModal(null)} onDone={() => done('Package cancelled')} />}
    </>
  );
}

function WorkForm({ pkg, w, pair, office, part, onClose, onDone }) {
  const [f, setF] = useState({ instructions: w?.instructions || '', outOf: w?.outOf ?? '' });
  const [file, setFile] = useState(w?.fileId ? { id: w.fileId, name: w.fileName, size: w.fileSize } : null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const pick = async (fl) => {
    setError('');
    if (!fl) return;
    if (!/\.(pdf|docx)$/i.test(fl.name)) { setError('Only PDF or Word (.docx) files are accepted.'); return; }
    if (fl.size > 1.5 * 1024 * 1024) { setError('The file is too big. Keep it under 1.5 MB.'); return; }
    setBusy('file');
    try {
      const r = await fetch('/api/holiday/files', { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(fl.name).slice(0, 200) }, body: fl });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The file could not be saved.');
      setFile({ id: j.id, name: j.name, size: j.size });
    } catch (err) { setError(err.message); }
    setBusy('');
  };
  const save = async (send) => {
    setError(''); setBusy(send ? 'send' : 'save');
    const body = { instructions: f.instructions, outOf: f.outOf === '' ? null : f.outOf, fileId: file?.id || null, send, schoolId: schoolIdOf(part) };
    try {
      const r = w ? await api.put(`/holiday/works/${w.id}`, body) : await api.post(`/holiday/${pkg.id}/works`, { ...body, classId: pair.classId, subjectId: pair.subjectId });
      onDone(r.status === 'approved' ? 'Work approved' : r.status === 'sent' ? 'Sent to the Academic Master' : 'Draft saved');
    } catch (err) { setError(err.message); setBusy(''); }
  };
  const subject = w ? `${w.subject}, ${w.className}` : `${pair.subject}, ${pair.className}`;
  return (
    <Modal wide title={`Holiday work: ${subject}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <Btn busy={busy === 'save'} disabled={!!busy} onClick={() => save(false)}>Save draft</Btn>
      <Btn className="p" busy={busy === 'send'} disabled={!!busy} onClick={() => save(true)}>{office ? 'Approve' : 'Send to the Academic Master'}</Btn></>}>
      <div className="stack">
        {w?.status === 'returned' && w.reviewNote && <div className="warnbox">Returned by {w.reviewer}: {w.reviewNote}</div>}
        <label>The work (what the pupils must do)<textarea rows={9} value={f.instructions} onChange={(e) => set('instructions', e.target.value)} maxLength={8000}
          placeholder={'Example:\n1. Read chapter 4 and answer questions 1 to 10.\n2. Draw a flowering plant and name its parts.\n3. Collect three kinds of leaves and stick them in your book.'} /></label>
        <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {file ? <span className="small"><Icon name="file" /> <b>{file.name}</b> <span className="muted">{kb(file.size)}</span> <button type="button" className="btn sm" onClick={() => setFile(null)}>Remove</button></span>
            : <label className="small" style={{ margin: 0 }}>Or a file (PDF or Word, up to 1.5 MB)<input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => pick(e.target.files[0])} disabled={busy === 'file'} /></label>}
          {busy === 'file' && <span className="small muted">Checking the file…</span>}
        </div>
        <label style={{ maxWidth: 220 }}>Marks out of (optional)<input inputMode="decimal" value={f.outOf} onChange={(e) => set('outOf', e.target.value.replace(/[^\d.,]/g, ''))} placeholder="e.g. 20" /></label>
        <p className="small muted" style={{ margin: 0 }}>{office ? 'Your own work is approved when you press Approve.' : 'The Academic Master checks it. You can change it until it is approved.'}</p>
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

function ReviewForm({ w, onClose, onDone }) {
  const [note, setNote] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const run = async (approve) => {
    setError(''); setBusy(approve ? 'ok' : 'back');
    try { await api.post(`/holiday/works/${w.id}/review`, { approve, note }); onDone(approve ? 'Work approved' : 'Returned to the teacher'); } catch (err) { setError(err.message); setBusy(''); }
  };
  return (
    <Modal wide title={`Check: ${w.subject}, ${w.className}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <Btn busy={busy === 'back'} disabled={!!busy} onClick={() => run(false)}>Return to the teacher</Btn>
      {w.status !== 'approved' && <Btn className="p" busy={busy === 'ok'} disabled={!!busy} onClick={() => run(true)}>Approve</Btn>}</>}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>By {w.teacher}{w.outOf ? ` · out of ${w.outOf} marks` : ''}</p>
        {w.instructions ? <div className="pre" style={{ maxHeight: 320, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 8, padding: 10 }}>{w.instructions}</div> : null}
        {w.fileId && <a href={`/api/holiday/files/${w.fileId}`} download><Icon name="file" /> Download {w.fileName}</a>}
        <label>Note to the teacher{w.status === 'approved' ? '' : ' (needed to return it)'}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></label>
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

function GiveForm({ p, live, notReady, part, onClose, onDone }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const ok = live.filter((w) => w.status === 'approved');
  const classes = new Set(ok.map((w) => w.classId)).size;
  const go = async () => {
    setError(''); setBusy(true);
    try { const r = await api.post(`/holiday/${p.id}/give`, { leaveOut: notReady > 0, schoolId: schoolIdOf(part) }); onDone(`Given out: ${r.works} works, the parents of ${r.pupils} pupils told`); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title="Give out the package" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" busy={busy} onClick={go}>Give out</Btn></>}>
      <div className="stack">
        <p style={{ margin: 0 }}><b>{ok.length}</b> approved work{ok.length === 1 ? '' : 's'} in <b>{classes}</b> class{classes === 1 ? '' : 'es'} go out. The parents of each pupil get a message in the parents app with the subjects and the day to bring the work back ({dmy(p.dueOn)}).</p>
        {notReady > 0 && <div className="warnbox">{notReady} work{notReady > 1 ? 's are' : ' is'} not approved and will be left out (withdrawn).</div>}
        <p className="small muted" style={{ margin: 0 }}>After this the work cannot change.</p>
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

function TextForm({ title, sub, label, button, optional, run, onClose, onDone }) {
  const [t, setT] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await run(t); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="ftext" busy={busy}>{button}</Btn></>}>
      <form id="ftext" className="stack" onSubmit={save}>
        {sub && <p className="small" style={{ margin: 0 }}>{sub}</p>}
        {!optional && <label>{label}<textarea rows={2} value={t} onChange={(e) => setT(e.target.value)} required minLength={3} maxLength={300} autoFocus /></label>}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// ---------- Marks of one work ----------
function MarksPage() {
  const { wid } = useParams();
  const [d, setD] = useState(null);
  const [rows, setRows] = useState({});
  const [error, setError] = useState(''); const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const load = useCallback(() => api.get(`/holiday/works/${wid}/marks`).then((x) => {
    setD(x); setError('');
    setRows(Object.fromEntries(x.pupils.map((p) => [p.id, { returned: p.returned, mark: p.mark == null ? '' : String(p.mark), comment: p.comment }])));
  }).catch((e) => setError(e.message)), [wid]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <>{error ? <><p className="small"><Link to="/holiday">← Holiday packages</Link></p><ErrorNote error={error} /></> : <Loading />}</>;
  const w = d.work; const can = w.canMark;
  const set = (id, k, v) => setRows((r) => ({ ...r, [id]: { ...r[id], [k]: v, ...(k === 'returned' && !v ? { mark: '' } : {}) } }));
  const changed = d.pupils.filter((p) => { const r = rows[p.id]; return r && (r.returned !== p.returned || r.mark !== (p.mark == null ? '' : String(p.mark)) || r.comment !== p.comment); });
  const save = async () => {
    setSaveError(''); setBusy(true);
    try {
      const r = await api.put(`/holiday/works/${wid}/marks`, { marks: changed.map((p) => ({ studentId: p.id, returned: rows[p.id].returned, mark: rows[p.id].mark, comment: rows[p.id].comment })) });
      toast(r.changed ? `Saved: ${r.changed} pupil${r.changed > 1 ? 's' : ''}` : 'Nothing changed'); await load();
    } catch (err) { setSaveError(err.message); }
    setBusy(false);
  };
  const back = Object.values(rows).filter((r) => r.returned).length;
  const marks = Object.values(rows).filter((r) => r.returned && r.mark !== '').map((r) => Number(r.mark.replace(',', '.')));
  const avg = marks.length ? Math.round((marks.reduce((a, b) => a + b, 0) / marks.length) * 100) / 100 : null;
  return (
    <>
      <PageHead title={`${w.subject}, ${w.className}`} sub={`${d.package.title} · by ${w.teacher} · back on ${dmy(d.package.dueOn)}${w.outOf ? ` · out of ${w.outOf}` : ''}`} />
      <p className="small"><Link to={`/holiday/${d.package.id}`}>← {d.package.title}</Link></p>
      {!can && <div className="warnbox" role="status">{d.package.status === 'closed' ? 'The package is closed: the marks are final.' : 'Only the teacher of this subject or the Academic Master writes these marks.'}</div>}
      <div className="kpis">
        <Kpi label="Brought back" value={`${back} of ${d.pupils.length}`} tone={back < d.pupils.length ? 'warn' : ''} />
        <Kpi label="Marked" value={marks.length} />
        <Kpi label="Average" value={avg ?? '—'} sub={w.outOf ? `out of ${w.outOf}` : undefined} />
      </div>
      {can && <div className="toolbar"><button className="btn sm" onClick={() => setRows((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v, returned: true }])))}>Tick all as brought back</button>
        <span className="small muted">A mark can have decimals (e.g. 7.5). Leave the mark empty if the work is not marked with a number.</span></div>}
      <Panel flush>
        {!d.pupils.length ? <Empty icon="users" title="No pupil in this class" /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Pupil</th><th>Brought back</th><th className="n" style={{ width: 130 }}>Mark</th><th>Comment</th></tr></thead>
            <tbody>{d.pupils.map((p) => { const r = rows[p.id] || {}; return (
              <tr key={p.id} style={p.inClass ? undefined : { opacity: 0.7 }}>
                <td className="stick"><b>{p.name}</b><div className="small muted">{p.admissionNo}{p.inClass ? '' : ' · no longer in this class'}</div></td>
                <td><label className="checkline"><input type="checkbox" checked={!!r.returned} disabled={!can} onChange={(e) => set(p.id, 'returned', e.target.checked)} /> {r.returned ? 'Yes' : 'Not yet'}</label></td>
                <td className="n"><input inputMode="decimal" aria-label={`Mark for ${p.name}`} value={r.mark ?? ''} disabled={!can || !r.returned} onChange={(e) => set(p.id, 'mark', e.target.value.replace(/[^\d.,]/g, ''))} style={{ width: 100, textAlign: 'right' }} /></td>
                <td><input aria-label={`Comment for ${p.name}`} value={r.comment ?? ''} disabled={!can} maxLength={200} onChange={(e) => set(p.id, 'comment', e.target.value)} style={{ width: '100%' }} /></td>
              </tr>); })}</tbody></table></div>
        )}
      </Panel>
      {can && <>
        <ErrorNote error={saveError} />
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
          <span className="small muted" style={{ alignSelf: 'center' }}>{changed.length ? `${changed.length} not saved` : 'All saved'}</span>
          <Btn className="p" busy={busy} disabled={!changed.length} onClick={save}>Save the marks</Btn>
        </div></>}
    </>
  );
}
