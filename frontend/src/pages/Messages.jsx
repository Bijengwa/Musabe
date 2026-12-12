// Messages to parents, ready for WhatsApp (2026-12-08). Backend: routes/messages.js (migration 081).
// Write once (from a template or new) for the whole school, some classes or chosen pupils. It goes to the parents app,
// and then it is copied / shared into the school's WhatsApp groups, or opened in a WhatsApp chat with each parent.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, useToast } from '../components/ui';
import PupilPick from '../components/pupilpick';

const qs = (...parts) => { const s = parts.filter(Boolean).join('&'); return s ? `?${s}` : ''; };
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) : '');
const WORDS = { en: 'your child', sw: 'mtoto wako' };
const SHARE = { copy: 'Copied', group: 'Shared to WhatsApp', parent: 'Opened a chat with a parent' };
// The same words as the server (routes/messages.js fill()).
function fill(body, { child = '', cls = '', school = '' }, lang = 'en') {
  let t = String(body || '');
  if (!cls) t = t.replace(/\s*\(\{class\}\)/g, '');
  return t.replace(/\{child\}/g, child || WORDS[lang] || WORDS.en).replace(/\{class\}/g, cls).replace(/\{school\}/g, school)
    .replace(/[ \t]{2,}/g, ' ').replace(/ ([.,])/g, '$1').trim();
}
const holesOf = (body) => [...new Set(String(body || '').match(/\[[^\]\n]{1,40}\]/g) || [])];

function useSchoolPart() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? `school=${scope || schools[0]?.id || ''}` : '';
}
const schoolIdOf = (part) => (part ? Number(part.split('=')[1]) : undefined);

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}

export default function Messages() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path=":id" element={<MessagePage />} />
    </Routes>
  );
}

function Home() {
  const { can } = useAuth();
  const write = can('messages', 'f');
  const [tab, setTab] = useState(write ? 'new' : 'sent');
  const part = useSchoolPart();
  return (
    <>
      <PageHead title="Messages to parents" sub="Write a message once. It goes to the parents app, and it is ready to share into the school's WhatsApp groups or to each parent on WhatsApp." />
      <Tabs value={tab} onChange={setTab} tabs={[...(write ? [['new', 'Write a message']] : []), ['sent', 'Sent messages'], ['templates', 'Templates']]} />
      {part === 'school=' ? <Empty>Choose a school first (top of the page).</Empty>
        : tab === 'new' ? <Compose part={part} /> : tab === 'sent' ? <Sent part={part} /> : <Templates part={part} write={write} />}
    </>
  );
}

// ---------- Write and send ----------
function Compose({ part }) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [f, setF] = useState({ audience: 'classes', classIds: [], pupils: [], templateId: '', title: '', body: '', lang: 'en', toApp: true });
  const [count, setCount] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const toast = useToast();
  const navigate = useNavigate();
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const schoolId = schoolIdOf(part);

  useEffect(() => { api.get(`/messages/meta${qs(part)}`).then((x) => { setMeta(x); setError(''); }).catch((e) => setError(e.message)); }, [part]);

  const target = useMemo(() => ({ schoolId, audience: f.audience, classIds: f.classIds, studentIds: f.pupils.map((p) => p.id) }), [schoolId, f.audience, f.classIds, f.pupils]);
  const empty = (target.audience === 'classes' && !target.classIds.length) || (target.audience === 'pupils' && !target.studentIds.length);
  useEffect(() => {
    if (empty) return undefined;
    let live = true;
    const t = setTimeout(() => api.post('/messages/count', target).then((x) => live && setCount(x)).catch(() => live && setCount(null)), 300);
    return () => { live = false; clearTimeout(t); };
  }, [target, empty]);

  if (error) return <ErrorNote error={error} />;
  if (!meta) return <Loading rows={4} />;

  const byLevel = meta.classes.reduce((m, c) => m.set(c.level, [...(m.get(c.level) || []), c]), new Map());
  const toggle = (id) => set('classIds', f.classIds.includes(id) ? f.classIds.filter((x) => x !== id) : [...f.classIds, id]);
  const pickTemplate = (id) => {
    const t = meta.templates.find((x) => String(x.id) === String(id));
    setF((x) => ({ ...x, templateId: id, ...(t ? { title: t.title, body: t.body, lang: t.lang } : {}) }));
  };
  const insert = (word) => set('body', `${f.body}${f.body && !/\s$/.test(f.body) ? ' ' : ''}${word}`);
  const holes = holesOf(f.body);
  const oneClass = f.audience === 'classes' && f.classIds.length === 1 ? meta.classes.find((c) => c.id === f.classIds[0])?.label : '';
  const school = meta.school.shortName;
  const sample = f.audience === 'pupils' && f.pupils[0] ? f.pupils[0] : { name: 'ASHA JUMA', className: oneClass || meta.classes[0]?.label || 'P 4 A' };
  const shown = empty ? null : count;
  const ready = !empty && f.title.trim().length >= 3 && f.body.trim().length >= 10 && !holes.length && shown?.children > 0;

  const send = async () => {
    setBusy(true); setSendError('');
    try {
      const r = await api.post('/messages', { ...target, title: f.title, body: f.body, lang: f.lang, toApp: f.toApp, templateId: f.templateId || undefined });
      toast('Message sent'); navigate(`/messages/${r.id}`);
    } catch (e) { setSendError(e.message); setBusy(false); }
  };

  return (
    <div className="grid2" style={{ alignItems: 'start' }}>
      <Panel title="1. Who is it for?">
        <div className="stack">
          <div className="seg" role="group" aria-label="Who the message is for">
            {[['school', 'The whole school'], ['classes', 'Classes'], ['pupils', 'Chosen pupils']].map(([k, l]) => (
              <button key={k} type="button" className={f.audience === k ? 'on' : ''} aria-pressed={f.audience === k} onClick={() => set('audience', k)}>{l}</button>))}
          </div>
          {f.audience === 'classes' && (!meta.classes.length ? <Empty>This school has no classes yet.</Empty> : (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn sm" onClick={() => set('classIds', meta.classes.map((c) => c.id))}>All classes</button>
                <button type="button" className="btn sm" onClick={() => set('classIds', [])} disabled={!f.classIds.length}>None</button>
              </div>
              {[...byLevel].map(([level, list]) => (
                <div key={level} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="small muted" style={{ minWidth: 40 }}>{level}</span>
                  {list.map((c) => (
                    <label key={c.id} className="checkline" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }}>
                      <input type="checkbox" checked={f.classIds.includes(c.id)} onChange={() => toggle(c.id)} /> {c.label} <span className="small muted">({c.pupils})</span>
                    </label>))}
                </div>))}
            </div>))}
          {f.audience === 'pupils' && (
            <>
              <PupilPick url="/messages/pupils" school={part} label="Add a pupil" autoFocus={false}
                note={(p) => (f.pupils.some((x) => x.id === p.id) ? 'Chosen' : '')} onPick={(p) => set('pupils', [...f.pupils, p])} />
              {f.pupils.length > 0 && (
                <ul className="list-plain">{f.pupils.map((p) => (
                  <li key={p.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                    <span><b>{p.name}</b> <span className="small muted">{p.className}</span></span>
                    <button type="button" className="btn sm" aria-label={`Remove ${p.name}`} onClick={() => set('pupils', f.pupils.filter((x) => x.id !== p.id))}>Remove</button>
                  </li>))}</ul>)}
            </>)}
          {empty ? <p className="small muted" style={{ margin: 0 }}>{f.audience === 'classes' ? 'Tick one class or more.' : 'Add the pupils whose parents get the message.'}</p>
            : shown && (
              <dl className="facts">
                <dt>Pupils</dt><dd><b>{shown.children}</b></dd>
                <dt>With a parent phone</dt><dd><b>{shown.withPhone}</b>{shown.withPhone < shown.children && <span className="small muted"> · {shown.children - shown.withPhone} get it only in the app or the group</span>}</dd>
                <dt>Parent phones</dt><dd><b>{shown.phones}</b></dd>
              </dl>)}
        </div>
      </Panel>

      <Panel title="2. The message">
        <div className="stack">
          <label>Start from a template
            <select value={f.templateId} onChange={(e) => pickTemplate(e.target.value)}>
              <option value="">— Write a new message —</option>
              {Object.entries(meta.categories).map(([k, l]) => {
                const list = meta.templates.filter((t) => t.category === k);
                return list.length ? <optgroup key={k} label={l}>{list.map((t) => <option key={t.id} value={t.id}>{t.title} ({meta.langs[t.lang]})</option>)}</optgroup> : null;
              })}
            </select>
          </label>
          <div className="fg">
            <label>Title (shown in the parents app)<input value={f.title} maxLength={120} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Parents meeting" /></label>
            <label>Language<select value={f.lang} onChange={(e) => set('lang', e.target.value)}>{Object.entries(meta.langs).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          </div>
          <label>Message
            <textarea rows={7} value={f.body} maxLength={1000} onChange={(e) => set('body', e.target.value)} placeholder="Dear parent, …" />
          </label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small muted">Add:</span>
            <button type="button" className="btn sm" onClick={() => insert('{child}')}>Child's name</button>
            <button type="button" className="btn sm" onClick={() => insert('({class})')}>Class</button>
            <button type="button" className="btn sm" onClick={() => insert('{school}')}>School</button>
            <span className="small muted" style={{ marginLeft: 'auto' }}>{f.body.length} / 1000</span>
          </div>
          {holes.length > 0 && <div className="warnbox">Fill in the parts in brackets before sending: {holes.join(', ')}</div>}
          <label className="checkline"><input type="checkbox" checked={f.toApp} onChange={(e) => set('toApp', e.target.checked)} /> Also send it to the parents app (each family sees it with their child's name)</label>
        </div>
      </Panel>

      {f.body.trim() && (
        <Panel title="3. How it will look">
          <div className="stack">
            <div><div className="small muted">In a WhatsApp group</div><div className="pre" style={{ whiteSpace: 'pre-wrap' }}>{fill(f.body, { cls: oneClass, school }, f.lang)}</div></div>
            <div><div className="small muted">To one family (app and WhatsApp chat), e.g. {sample.name}</div><div className="pre" style={{ whiteSpace: 'pre-wrap' }}>{fill(f.body, { child: sample.name, cls: sample.className, school }, f.lang)}</div></div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn p" disabled={!ready} onClick={() => setConfirm(true)}><Icon name="chat" /> Send</button>
            </div>
          </div>
        </Panel>)}

      {confirm && (
        <Modal title="Send this message?" onClose={() => !busy && setConfirm(false)}
          footer={<><button className="btn" onClick={() => setConfirm(false)} disabled={busy}>Back</button><Btn className="p" busy={busy} onClick={send}>Send</Btn></>}>
          <div className="stack">
            <p style={{ margin: 0 }}><b>{f.title}</b> to the parents of <b>{shown?.children}</b> pupil{shown?.children === 1 ? '' : 's'}{f.toApp ? ', in the parents app' : ''}.</p>
            <p className="small muted" style={{ margin: 0 }}>A message that was sent cannot be changed or taken back. After sending, you can copy it or share it into the WhatsApp groups, and open a chat with each parent.</p>
            <ErrorNote error={sendError} />
          </div>
        </Modal>)}
    </div>
  );
}

// ---------- The log ----------
function Sent({ part }) {
  const [d, setD] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const load = useCallback(() => api.get(`/messages${qs(part, `page=${page}`)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [part, page]);
  useEffect(() => { load(); }, [load]);
  useLive(['pmsg'], load);
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading rows={6} />;
  if (!d.messages.length && page === 1) return <Empty title="No message sent yet">Messages sent to parents are listed here, with what was shared on WhatsApp.</Empty>;
  return (
    <Panel flush title="Sent messages" sub="Newest first. Open one to share it on WhatsApp.">
      <div className="tw"><table className="stafftable"><thead><tr><th>Sent</th><th>Message</th><th>For</th><th className="r">Pupils</th><th>WhatsApp</th></tr></thead>
        <tbody>{d.messages.map((m) => (
          <tr key={m.id} className="clickrow" onClick={() => navigate(`/messages/${m.id}`)}>
            <td className="small">{when(m.at)}<div className="muted">{m.by}</div></td>
            <td><Link to={`/messages/${m.id}`} onClick={(e) => e.stopPropagation()}><b>{m.title}</b></Link><div className="small muted" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.body}</div></td>
            <td className="small">{m.audienceLabel}</td>
            <td className="r">{m.children}{!m.toApp && <div className="small muted">not in the app</div>}</td>
            <td className="small">{m.groupShares ? <span className="pill sm ok">Shared {m.groupShares}×</span> : <span className="pill sm warn">Not shared</span>}{m.parentShares > 0 && <div className="muted">{m.parentShares} parent chat{m.parentShares > 1 ? 's' : ''}</div>}</td>
          </tr>))}</tbody></table></div>
      {(page > 1 || d.more) && (
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end', padding: 12 }}>
          <button className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          <button className="btn sm" disabled={!d.more} onClick={() => setPage(page + 1)}>Older</button>
        </div>)}
    </Panel>
  );
}

// ---------- One message ----------
function MessagePage() {
  const { id } = useParams();
  const [m, setM] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [onlyLeft, setOnlyLeft] = useState(false);
  const toast = useToast();
  const load = useCallback(() => api.get(`/messages/${id}`).then((x) => { setM(x); setError(''); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useLive(['pmsg'], load);
  const log = (body) => { if (m?.canShare) api.post(`/messages/${id}/shared`, body).then(load).catch((e) => toast.error(e.message)); };
  if (error) return <><PageHead title="Message to parents" /><ErrorNote error={error} /></>;
  if (!m) return <Loading rows={6} />;
  const phones = m.pupils.reduce((n, p) => n + p.parents.length, 0);
  const opened = m.pupils.reduce((n, p) => n + p.parents.filter((g) => g.shared).length, 0);
  const noPhone = m.pupils.filter((p) => !p.parents.length).length;
  const text = q.trim().toLowerCase();
  const list = m.pupils.filter((p) => (!text || p.name.toLowerCase().includes(text) || p.admissionNo?.toLowerCase().includes(text) || p.className.toLowerCase().includes(text))
    && (!onlyLeft || p.parents.some((g) => !g.shared)));
  const copy = async () => { if (await copyText(m.groupText)) { toast('Copied. Paste it in the WhatsApp group.'); log({ kind: 'copy' }); } else toast.error('Could not copy. Select the text and copy it.'); };

  return (
    <>
      <PageHead title={m.title} sub={`Sent ${when(m.at)} by ${m.by} · ${m.audienceLabel}`}>
        <Link className="btn" to="/messages"><Icon name="list" /> All messages</Link>
        <ExcelButton href={`/api/messages/${m.id}/export.xlsx`} label="Parents (Excel)" />
      </PageHead>
      <div className="kpis">
        <Kpi label="Pupils" value={m.children} sub={m.toApp ? 'got it in the parents app' : 'not sent to the app'} />
        <Kpi label="Parent phones" value={phones} sub={noPhone ? `${noPhone} pupil${noPhone > 1 ? 's' : ''} with no phone` : 'every pupil has one'} tone={noPhone ? 'warn' : ''} />
        <Kpi label="WhatsApp chats opened" value={`${opened} of ${phones}`} />
        <Kpi label="Shared to groups" value={m.shares.filter((s) => s.kind !== 'parent').length} />
      </div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <Panel title="For the WhatsApp groups" sub="Copy it, or share it: WhatsApp asks which group or person to send it to.">
          <div className="stack">
            <div className="pre" style={{ whiteSpace: 'pre-wrap' }}>{m.groupText}</div>
            {m.canShare && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button className="btn" onClick={copy}><Icon name="file" /> Copy the text</button>
                <a className="btn p" href={m.groupLink} target="_blank" rel="noreferrer" onClick={() => log({ kind: 'group' })}><Icon name="chat" /> Share on WhatsApp</a>
              </div>)}
          </div>
        </Panel>
        <Panel flush title="What was shared" sub="Every copy and share, with who did it.">
          {!m.shares.length ? <Empty>Not shared on WhatsApp yet.</Empty> : (
            <ul className="list-plain" style={{ padding: '8px 16px', maxHeight: 260, overflow: 'auto' }}>{m.shares.map((s) => (
              <li key={s.id} className="small"><b>{SHARE[s.kind]}</b>{s.kind === 'parent' && <> · {s.phone}{s.pupil ? ` (${s.pupil})` : ''}</>} <span className="muted">· {s.by} · {when(s.at)}</span></li>))}</ul>)}
        </Panel>
      </div>
      <Panel flush title="Each family on WhatsApp" sub="Open a chat with a parent: the message is ready with the child's name. Press send in WhatsApp."
        right={<div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <label className="checkline small"><input type="checkbox" checked={onlyLeft} onChange={(e) => setOnlyLeft(e.target.checked)} /> Only not opened</label>
          <input aria-label="Find a pupil" placeholder="Find a pupil or class" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
        </div>}>
        {!list.length ? <Empty>{m.pupils.length ? 'Nobody matches.' : 'No pupil.'}</Empty> : (
          <div className="tw"><table className="stafftable"><thead><tr><th>Pupil</th><th>Class</th><th>Parents</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/students/${p.id}`}><b>{p.name}</b></Link><div className="small muted">{p.admissionNo}</div></td>
                <td className="mono">{p.className}</td>
                <td>{!p.parents.length ? <span className="pill sm warn">No phone on the record</span> : p.parents.map((g) => (
                  <div key={g.phone} className="row small" style={{ gap: 8, alignItems: 'center', padding: '2px 0' }}>
                    <span style={{ minWidth: 190 }}>{g.name} <span className="muted">({g.relationship})</span> · <a href={`tel:${g.phone}`}>{g.phone}</a></span>
                    {!g.whatsapp ? <span className="muted">not a mobile number</span> : m.canShare
                      ? <a className={`btn sm${g.shared ? '' : ' p'}`} href={g.whatsapp} target="_blank" rel="noreferrer" onClick={() => log({ kind: 'parent', studentId: p.id, phone: g.phone })}>
                        <Icon name="chat" /> {g.shared ? 'Opened · again' : 'WhatsApp'}</a>
                      : g.shared && <span className="pill sm ok">Opened</span>}
                  </div>))}</td>
              </tr>))}</tbody></table></div>)}
      </Panel>
    </>
  );
}

// ---------- Templates ----------
function Templates({ part, write }) {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const toast = useToast();
  const load = useCallback(() => api.get(`/messages/templates${qs(part)}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [part]);
  useEffect(() => { load(); }, [load]);
  useLive(['pmsg'], load);
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading rows={6} />;
  const head = user.scope === 'all';
  return (
    <Panel flush title="Templates" sub="Messages to start from. Words in {curly brackets} are filled in for each family; parts in [square brackets] must be written before sending."
      right={write && <button className="btn sm p" onClick={() => setEditing({ title: '', category: 'other', lang: 'en', body: '', active: true, allSchools: false })}><Icon name="plus" /> New template</button>}>
      {!d.templates.length ? <Empty>No template yet.</Empty> : (
        <div className="tw"><table className="stafftable"><thead><tr><th>Template</th><th>Kind</th><th>Language</th><th>For</th><th /></tr></thead>
          <tbody>{d.templates.map((t) => (
            <tr key={t.id} style={t.active ? undefined : { opacity: 0.6 }}>
              <td><b>{t.title}</b>{!t.active && <span className="pill sm" style={{ marginLeft: 6 }}>Off</span>}<div className="small muted" style={{ maxWidth: 520, whiteSpace: 'pre-wrap' }}>{t.body}</div></td>
              <td className="small">{t.categoryLabel}</td>
              <td className="small">{t.lang === 'sw' ? 'Kiswahili' : 'English'}</td>
              <td className="small">{t.allSchools ? 'Every school' : 'This school'}</td>
              <td className="r">{write && (t.canEdit
                ? <button className="btn sm" onClick={() => setEditing(t)}><Icon name="edit" /> Change</button>
                : <button className="btn sm" onClick={() => setEditing({ ...t, id: undefined, allSchools: false, title: `${t.title} (our school)`.slice(0, 80) })}>Copy for this school</button>)}</td>
            </tr>))}</tbody></table></div>)}
      {editing && <TemplateForm t={editing} part={part} head={head} onClose={() => setEditing(null)} onDone={() => { setEditing(null); toast('Saved'); load(); }} />}
    </Panel>
  );
}

function TemplateForm({ t, part, head, onClose, onDone }) {
  const [f, setF] = useState({ title: t.title, category: t.category, lang: t.lang, body: t.body, active: t.active !== false, allSchools: !!t.allSchools });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      if (t.id) await api.put(`/messages/templates/${t.id}`, f);
      else await api.post('/messages/templates', { ...f, schoolId: schoolIdOf(part) });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal wide title={t.id ? 'Change the template' : 'New template'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="ftpl" busy={busy}>Save</Btn></>}>
      <form id="ftpl" className="stack" onSubmit={save}>
        <label>Name<input value={f.title} maxLength={80} onChange={(e) => set('title', e.target.value)} required /></label>
        <div className="fg">
          <label>Kind<select value={f.category} onChange={(e) => set('category', e.target.value)}>
            {[['fees', 'Fees'], ['meeting', 'Meeting'], ['calendar', 'Opening and closing'], ['results', 'Results'], ['health', 'Health'], ['other', 'Other']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
          <label>Language<select value={f.lang} onChange={(e) => set('lang', e.target.value)}><option value="en">English</option><option value="sw">Kiswahili</option></select></label>
        </div>
        <label>Text<textarea rows={7} maxLength={1000} value={f.body} onChange={(e) => set('body', e.target.value)} required /></label>
        <p className="small muted" style={{ margin: 0 }}>{'{child}'} the child's name · {'({class})'} the class · {'{school}'} the school · [day], [time]… are written by the sender each time.</p>
        {head && !t.id && <label className="checkline"><input type="checkbox" checked={f.allSchools} onChange={(e) => set('allSchools', e.target.checked)} /> For every school</label>}
        {t.id && <label className="checkline"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> In use (untick to switch it off)</label>}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
