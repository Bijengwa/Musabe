import { IdCardPanel } from '../components/idcard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { ADMIN_ROLES, ROLE_LABELS, roleLabelFor } from '../nav';
import { Pager, SortTh, useTable } from '../components/table';
import { CopyBox, Empty, ErrorNote, ExcelButton, Icon, Loading, Modal, PageHead, Panel, PhoneInput, SchoolPill, cleanPhone, fmtPhone, fmtWhen, phoneProblem, useConfirm, useToast } from '../components/ui';

export default function Staff() {
  const { user, me, can } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null); // { kind, user?, data? }
  const [panelId, setPanelId] = useState(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (user.scope === 'all' && scope) p.set('school', scope);
    if (role) p.set('role', role);
    if (status) p.set('status', status);
    if (q.trim()) p.set('q', q.trim());
    try { setRows((await api.get(`/users?${p}`)).users); setError(''); } catch (e) { setError(e.message); }
  }, [user.scope, scope, role, status, q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useLive(['user', 'auth'], load);

  const t = useTable(rows, { pageSize: 25, getters: { name: (u) => u.fullName, gender: (u) => u.gender || '', role: (u) => u.roleLabel, seen: (u) => u.lastLoginAt || '', status: (u) => (!u.active ? 2 : u.resetRequested ? 1 : 0) } });
  const schoolOf = (id) => schools.find((s) => s.id === id);
  const canCreate = can('staff', 'f') && me.canCreate.length > 0;
  const roleOptions = useMemo(() => Object.entries(ROLE_LABELS).filter(([k]) => user.scope === 'all' || !ADMIN_ROLES.includes(k)), [user.scope]);

  const sub = user.role === 'super'
    ? 'You create administration accounts and School Admins. School Admins create the staff of their own school.'
    : user.role === 'sadmin'
      ? `Create accounts for the staff of ${user.school.name}. Each person sees only their own work.`
      : 'Staff accounts you are allowed to see.';

  const toggle = async (u) => {
    try {
      await api.patch(`/users/${u.id}`, { active: !u.active });
      toast(u.active ? `${u.fullName} is switched off and signed out` : `${u.fullName} is switched on`);
      setModal(null); load();
    } catch (e) { toast(e.message); }
  };
  const [chosenPw, setChosenPw] = useState('');
  const reset = async (u) => {
    try {
      const r = await api.post(`/users/${u.id}/reset-password`, chosenPw ? { password: chosenPw } : {});
      setModal({ kind: 'creds', data: { fullName: u.fullName, username: r.username, password: r.tempPassword || 'The password you typed', reset: true } });
      setChosenPw('');
      load();
    } catch (e) { toast(e.message); }
  };

  return (
    <>
      <PageHead title="Staff accounts" sub={sub}>
        <ExcelButton href={`/api/users/export.xlsx`} />
        {user.role === 'super' && <button className="btn" onClick={() => setModal({ kind: 'bulk' })}><Icon name="excel" /> Register from Excel</button>}
        {can('staff', 'f') && rows?.some((u) => u.canManage) && <button className="btn" onClick={() => setModal({ kind: 'many' })}><Icon name="edit" /> Edit many</button>}
        {canCreate ? <button className="btn p" onClick={() => setModal({ kind: 'new' })}><Icon name="plus" /> New account</button>
          : <span className="pill"><Icon name="eye" /> View only</span>}
      </PageHead>

      <div className="filters">
        <div className="seg">
          {[['', 'All'], ['reset', 'Asked for password'], ['temp', 'Temporary password'], ['off', 'Switched off']].map(([k, t]) => (
            <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>
          ))}
        </div>
        <select id="f-role" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {roleOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <div className="searchbox"><Icon name="search" /><input id="f-q" placeholder="Search name or username" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {rows && <span className="muted small">{rows.length} accounts</span>}
      </div>

      <ErrorNote error={error} />
      <Panel flush>
        {!rows ? <Loading /> : !rows.length ? <Empty icon="users" title="No accounts match">Try a different role, status or search word.</Empty> : (
          <div className="tw"><table className="stafftable">
            <thead><tr><SortTh t={t} k="name">Name</SortTh><SortTh t={t} k="gender">Gender</SortTh><SortTh t={t} k="role">Role</SortTh><th>Place</th><th>Username</th><SortTh t={t} k="seen">Last sign-in</SortTh><SortTh t={t} k="status">Status</SortTh></tr></thead>
            <tbody>{t.rows.map((u) => {
              const s = schoolOf(u.schoolId);
              return (
                <tr key={u.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setPanelId(u.id)} onKeyDown={(e) => { if (e.key === 'Enter') setPanelId(u.id); }}>
                  <td data-l="Name"><b>{u.fullName}</b>{u.phone ? <div className="small muted">{fmtPhone(u.phone)}</div> : <div className="small" style={{ color: 'var(--warn, #8a5a00)', fontWeight: 700 }}>No phone number: add it</div>}</td>
                  <td data-l="Gender">{genderText(u.gender)}</td>
                  <td data-l="Role">{u.roleLabel}{u.extraRoles?.length > 0 && <div className="small muted">also: {u.extraRoles.map((x) => x.label).join(', ')}</div>}</td>
                  <td data-l="Place"><SchoolPill code={s?.code} name={s?.shortName || u.schoolShort} /></td>
                  <td data-l="Username" className="muted">@{u.username}</td>
                  <td data-l="Last sign-in" className="small">{fmtWhen(u.lastLoginAt)}</td>
                  <td data-l="Status">{!u.active ? <span className="pill bad">Off</span>
                    : u.resetRequested ? <span className="pill warn">Asked for password</span>
                      : u.tempPassword ? <span className="pill info">Temporary password</span>
                        : <span className="pill ok">Active</span>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        {rows && <Pager t={t} />}
      </Panel>

      {modal?.kind === 'card' && <Modal wide title={`ID card · ${modal.user.fullName}`} onClose={() => setModal(null)} footer={<button className="btn" onClick={() => setModal(null)}>Close</button>}>
        <IdCardPanel kind="staff" id={modal.user.id} flush /></Modal>}
      {modal?.kind === 'roles' && <RolesBox u={modal.user} onClose={() => { setModal(null); load(); }} />}
      {modal?.kind === 'refuse' && <RefuseReset u={modal.user} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); toast('Request refused'); }} />}
      {modal?.kind === 'bulk' && <BulkStaff onClose={() => { setModal(null); load(); }} />}
      {modal?.kind === 'many' && <EditMany rows={rows || []} me={user} isSuper={user.role === 'super'} onChange={load} onClose={() => { setModal(null); load(); }} />}
      {modal?.kind === 'delete' && <DeleteAccount u={modal.user} onClose={() => setModal(null)} onDone={() => { setModal(null); setPanelId(null); load(); toast('Account deleted'); }} />}
      {panelId && rows?.find((x) => x.id === panelId) && <StaffPanel key={panelId} u={rows.find((x) => x.id === panelId)} canCard={can('idcards')} onClose={() => setPanelId(null)} onChange={load} openModal={(kind) => setModal({ kind, user: rows.find((x) => x.id === panelId) })} toggle={toggle} />}
      {modal?.kind === 'new' && <NewAccount onClose={() => setModal(null)} onDone={(d) => { setModal({ kind: 'creds', data: d }); load(); }} />}
      {modal?.kind === 'edit' && <EditAccount u={modal.user} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); toast('Saved'); }} />}
      {modal?.kind === 'off' && (
        <Modal title="Switch off this account?" onClose={() => setModal(null)}
          footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn p danger-bg" onClick={() => toggle(modal.user)}>Switch off</button></>}>
          <p><b>{modal.user.fullName}</b> ({modal.user.roleLabel}) will be signed out on every device and cannot sign in until the account is switched on again. Their records stay in the system.</p>
        </Modal>
      )}
      {modal?.kind === 'reset' && (
        <Modal title="Give a temporary password?" onClose={() => setModal(null)}
          footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn p" onClick={() => reset(modal.user)}>Give temporary password</button></>}>
          <p><b>{modal.user.fullName}</b> will be signed out everywhere. You will see a temporary password to hand over in person. They must choose their own password when they sign in.</p>
          {user.role === 'super' && (
            <div className="fg">
              <label htmlFor="chosen-pw">Temporary password (leave empty and the system makes one)</label>
              <input id="chosen-pw" type="password" autoComplete="new-password" minLength={12} value={chosenPw} onChange={(e) => setChosenPw(e.target.value)} />
            </div>)}
        </Modal>
      )}
      {modal?.kind === 'creds' && (
        <Modal title={modal.data.reset ? 'Temporary password' : 'Account created'} onClose={() => setModal(null)}
          footer={<button className="btn p" onClick={() => setModal(null)}>Done</button>}>
          <p>Give these to <b>{modal.data.fullName}</b> in person. The password is shown only now. They will choose their own password the first time they sign in. It works for 3 days only; after that, give a new one.</p>
          <CopyBox label="Username" value={modal.data.username} />
          <CopyBox label="Temporary password" value={modal.data.password} />
          <p className="small muted">The system never sends passwords by SMS or email.</p>
        </Modal>
      )}
    </>
  );
}

function NewAccount({ onClose, onDone }) {
  const { user, me } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  const allowed = me.canCreate;
  const [f, setF] = useState({ fullName: '', gender: '', role: allowed[0], schoolId: user.role === 'super' ? scope : '', phone: '', username: '' });
  const [touchedUser, setTouchedUser] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const adminRole = ADMIN_ROLES.includes(f.role);

  const suggest = async () => {
    if (touchedUser || f.fullName.trim().length < 4) return;
    try { const r = await api.get(`/users/suggest-username?name=${encodeURIComponent(f.fullName)}`); setF((x) => ({ ...x, username: r.username })); } catch { /* ignore */ }
  };

  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!cleanPhone(f.phone)) return setError('Type the mobile number of this person. Every staff account needs one.');
    if (phoneProblem(f.phone)) return setError(`Phone: ${phoneProblem(f.phone)}`);
    setBusy(true);
    try {
      const body = { fullName: f.fullName, role: f.role, phone: f.phone, username: f.username };
      if (f.gender) body.gender = f.gender;
      if (user.role === 'super' && !adminRole) body.schoolId = f.schoolId;
      const r = await api.post('/users', body);
      onDone({ fullName: r.user.fullName, username: r.user.username, password: r.tempPassword });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const adminOpts = allowed.filter((r) => ADMIN_ROLES.includes(r));
  const schoolOpts = allowed.filter((r) => !ADMIN_ROLES.includes(r));
  return (
    <Modal title="New account" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="newacc" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button></>}>
      <form id="newacc" className="stack" onSubmit={submit}>
        <label>Full name<input id="n-name" value={f.fullName} onChange={set('fullName')} onBlur={suggest} placeholder="e.g. Datius Daniel Damin" required autoFocus /></label>
        <div className="fg">
          <label>Gender<GenderSelect value={f.gender} onChange={(v) => setF((x) => ({ ...x, gender: v }))} /></label>
          <label>Role<select id="n-role" value={f.role} onChange={set('role')}>
            {adminOpts.length > 0 && <optgroup label="Administration (all schools)">{adminOpts.map((r) => <option key={r} value={r}>{roleLabelFor(r, f.gender || undefined)}</option>)}</optgroup>}
            {schoolOpts.length > 0 && <optgroup label="One school">{schoolOpts.map((r) => <option key={r} value={r}>{roleLabelFor(r, f.gender || undefined)}</option>)}</optgroup>}
          </select></label>
          {user.role === 'super' ? (
            <label>School<select id="n-school" value={adminRole ? '' : f.schoolId} onChange={set('schoolId')} disabled={adminRole} required={!adminRole}>
              <option value="">{adminRole ? 'Administration (no school)' : 'Choose a school'}</option>
              {!adminRole && schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          ) : (
            <label>School<input value={user.school?.name || ''} disabled /></label>
          )}
        </div>
        <div className="fg">
          <label>Username<input id="n-user" value={f.username} onChange={(e) => { setTouchedUser(true); set('username')(e); }} placeholder="Made from the name" autoCapitalize="none" /></label>
          <label>Phone<PhoneInput id="n-phone" value={f.phone} onChange={(v) => setF((x) => ({ ...x, phone: v }))} /></label>
        </div>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function EditAccount({ u, onClose, onDone }) {
  const { me } = useAuth();
  const opts = useMemo(() => roleOptions(u, me.canCreate), [u, me.canCreate]);
  const [f, setF] = useState({ fullName: u.fullName, username: u.username, gender: u.gender || '', phone: cleanPhone(u.phone), roles: rolesOf(u) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!cleanPhone(f.phone)) return setError('Type the mobile number of this person. Every staff account needs one.');
    if (phoneProblem(f.phone)) return setError(`Phone: ${phoneProblem(f.phone)}`);
    setBusy(true);
    try {
      const { roles, ...details } = f;
      await api.patch(`/users/${u.id}`, details);
      if (!sameRoles(roles, rolesOf(u))) await saveRoles(u, roles);
      onDone();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Edit ${u.fullName}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="editacc" disabled={busy}>Save</button></>}>
      <form id="editacc" className="stack" onSubmit={submit}>
        <label>Full name<input id="e-name" value={f.fullName} onChange={set('fullName')} required /></label>
        <div className="fg">
          <label>Gender<GenderSelect value={f.gender} onChange={(v) => setF((x) => ({ ...x, gender: v }))} /></label>
          <label>Roles<RolesSelect value={f.roles} options={opts} gender={f.gender || undefined} onChange={(roles) => setF((x) => ({ ...x, roles }))} /></label>
        </div>
        <div className="fg">
          <label>Username<input id="e-user" value={f.username} onChange={set('username')} autoCapitalize="none" /></label>
          <label>Phone<PhoneInput id="e-phone" value={f.phone} onChange={(v) => setF((x) => ({ ...x, phone: v }))} /></label>
        </div>
        <p className="small muted">{u.schoolShort ? `School: ${u.schoolShort}. ` : 'Administration. '}A person can have more than one role. Untick a role to take it away; the first ticked role stays the main one.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// One person, many roles (2026-11-20): the main role stays; extra roles are added or switched off here.
// The person chooses "Working as" in the menu. Some pairs are refused (one checks the other's money or goods).
function RolesBox({ u, onClose }) {
  const toast = useToast();
  const schools = useSchools();
  const [d, setD] = useState(null);
  const [role, setRole] = useState('');
  const [school, setSchool] = useState(u.schoolId ? String(u.schoolId) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get(`/users/${u.id}/roles`).then(setD).catch((e) => setError(e.message)), [u.id]);
  useEffect(() => { load(); }, [load]);
  const pick = d?.canAdd.find((x) => x.role === role);
  const add = async () => {
    setBusy(true); setError('');
    try { await api.post(`/users/${u.id}/roles`, { role, schoolId: pick?.needsSchool ? Number(school) : null }); toast('Role added'); setRole(''); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async (x) => {
    setBusy(true); setError('');
    try { await api.post(`/users/${u.id}/roles/${x.id}/remove`, {}); toast('Role removed'); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Roles · ${u.fullName}`} onClose={onClose} footer={<button className="btn p" onClick={onClose}>Done</button>}>
      {!d ? <Loading /> : (
        <div className="stack">
          <p className="small muted" style={{ margin: 0 }}>One person keeps one account. Give extra roles here (for example a librarian who is also the School Store-keeper). They choose "Working as" in the menu; everything they do is written with the role they used.</p>
          <div><b>Main role:</b> {d.main.label}</div>
          {d.extra.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>{d.extra.map((x) => (
              <div key={x.id} className="row" style={{ alignItems: 'center' }}><span className="pill info">{x.label}{x.school ? ` · ${x.school}` : ''}</span><span className="grow" />
                <button className="btn sm danger" disabled={busy} onClick={() => remove(x)}>Remove</button></div>
            ))}</div>
          )}
          <div className="row" style={{ alignItems: 'end' }}>
            <label style={{ flex: 1 }}>Add a role<select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Choose…</option>{d.canAdd.filter((x) => x.role !== d.main.role && !d.extra.some((e) => e.role === x.role)).map((x) => <option key={x.role} value={x.role}>{x.label}</option>)}</select></label>
            {pick?.needsSchool && schools.length > 0 && <label>School<select value={school} onChange={(e) => setSchool(e.target.value)}><option value="">Choose…</option>{schools.map((sc) => <option key={sc.id} value={sc.id}>{sc.shortName}</option>)}</select></label>}
            <button className="btn p" disabled={busy || !role || (pick?.needsSchool && schools.length > 0 && !school)} onClick={add}>Add</button>
          </div>
          <ErrorNote error={error} />
        </div>
      )}
    </Modal>
  );
}

// Register many staff from one Excel file. The file is checked first; nothing is saved until the Super Admin presses Register.
function BulkStaff({ onClose }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chk, setChk] = useState(null);
  const [done, setDone] = useState(null);
  const send = async (f, check) => {
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/users/bulk${check ? '?check=1' : ''}`, { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(f.name).slice(0, 200) }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The file could not be read.');
      if (check) setChk(j); else setDone(j);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const pick = (f) => { setFile(f); setChk(null); setDone(null); if (f) send(f, true); };
  const csv = () => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['S/N', 'Full name', 'Phone', 'Role', 'School', 'Username', 'Temporary password'], ...done.created.map((c, i) => [i + 1, c.fullName, c.phone || '', c.role, c.school, c.username, c.tempPassword])].map((l) => l.map(q).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv' }));
    a.download = 'musabe-new-staff-passwords.csv'; a.click();
  };
  return (
    <Modal wide title="Register staff from Excel" onClose={onClose}
      footer={done ? <button className="btn p" onClick={onClose}>Done</button> : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !chk || !chk.ok} onClick={() => send(file, false)}>{busy ? 'Working…' : `Register ${chk?.ok || 0} people`}</button></>}>
      {!done && <>
        <p className="small muted" style={{ marginTop: 0 }}>Columns: Full name, Role, School, Phone. The system makes each username (first.last) and a temporary password. <a className="linkbtn" href="/api/users/bulk-template.xlsx" download>Download the template</a></p>
        <label className="filepick">
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => pick(e.target.files[0])} />
          <Icon name="excel" /> {busy ? 'Checking the file…' : file ? file.name : 'Choose the Excel file (.xlsx)'}
        </label>
        <ErrorNote error={error} />
        {chk && <>
          <p><b>{chk.ok}</b> ready to register{chk.errors.length ? <>, <b style={{ color: 'var(--bad, #b00020)' }}>{chk.errors.length}</b> with mistakes (left out)</> : ''}.</p>
          {chk.errors.length > 0 && <ul className="small">{chk.errors.map((e) => <li key={e.row}>Row {e.row} {e.name}: {e.message}</li>)}</ul>}
          {chk.people.length > 0 && <div className="tw"><table className="stafftable"><thead><tr><th>S/N</th><th>Full name</th><th>Phone</th><th>Role</th><th>School</th></tr></thead><tbody>{chk.people.map((p, i) => <tr key={p.row}><td>{i + 1}</td><td>{p.fullName}</td><td className="mono">{p.phone || '—'}</td><td>{p.role}</td><td>{p.school}</td></tr>)}</tbody></table></div>}
        </>}
      </>}
      {done && <>
        <p><b>{done.created.length}</b> accounts made. Copy the passwords now: they are shown only once.</p>
        <button className="btn" onClick={csv}><Icon name="excel" /> Download usernames and passwords</button>
        <div className="tw" style={{ marginTop: 8 }}><table className="stafftable"><thead><tr><th>S/N</th><th>Full name</th><th>Phone</th><th>Role</th><th>School</th><th>Username</th><th>Temporary password</th></tr></thead><tbody>{done.created.map((c, i) => <tr key={c.id}><td>{i + 1}</td><td>{c.fullName}</td><td className="mono">{c.phone || '—'}</td><td>{c.role}</td><td>{c.school}</td><td><code>{c.username}</code></td><td><code>{c.tempPassword}</code></td></tr>)}</tbody></table></div>
      </>}
    </Modal>
  );
}

// Refuse a password request: the person gets no new password.
function RefuseReset({ u, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const go = () => api.post(`/users/${u.id}/refuse-reset`, { reason }).then(onDone).catch((e) => setError(e.message));
  return (
    <Modal title="Refuse this password request?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p danger-bg" onClick={go}>Refuse</button></>}>
      <p style={{ marginTop: 0 }}><b>{u.fullName}</b> asked for a new password. If you refuse, no password is given and the request leaves the list. They can ask again.</p>
      <label className="small">Why (optional)</label>
      <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
      <ErrorNote error={error} />
    </Modal>
  );
}


// ---------- One person, side panel (2026-11-29): every way to change a single account, without leaving the list ----------
function StaffPanel({ u, canCard, onClose, onChange, openModal, toggle }) {
  const toast = useToast();
  const { me } = useAuth();
  const opts = useMemo(() => roleOptions(u, me.canCreate), [u, me.canCreate]);
  const start = () => ({ fullName: u.fullName, username: u.username, gender: u.gender || '', phone: cleanPhone(u.phone), roles: rolesOf(u) });
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const dirty = f.fullName !== u.fullName || f.username !== u.username || f.gender !== (u.gender || '') || f.phone !== cleanPhone(u.phone) || !sameRoles(f.roles, rolesOf(u));
  const save = async (e) => {
    e.preventDefault(); setError('');
    if (!cleanPhone(f.phone)) return setError('Type the mobile number of this person. Every staff account needs one.');
    if (phoneProblem(f.phone)) return setError(`Phone: ${phoneProblem(f.phone)}`);
    setBusy(true);
    try {
      const { roles, ...details } = f;
      await api.patch(`/users/${u.id}`, details);
      if (!sameRoles(roles, rolesOf(u))) await saveRoles(u, roles);
      toast('Saved'); onChange();
    } catch (err) { setError(err.message); onChange(); } finally { setBusy(false); }
  };
  const sec = { borderTop: '1px solid var(--line, rgba(255,255,255,.12))', paddingTop: 14, marginTop: 14 };
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 20 }} />
      <aside role="dialog" aria-label={`Staff · ${u.fullName}`} style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(440px, 100vw)', zIndex: 21, overflowY: 'auto', padding: 20, background: 'var(--panel, var(--bg-2, #14221d))', borderLeft: '1px solid var(--line, rgba(255,255,255,.12))', boxShadow: '-8px 0 24px rgba(0,0,0,.35)' }}>
        <div className="row" style={{ alignItems: 'start' }}>
          <div className="grow"><h2 style={{ margin: 0 }}>{u.fullName}</h2>
            <div className="muted small">{u.roleLabel}{u.extraRoles?.length > 0 && ` · also ${u.extraRoles.map((x) => x.label).join(', ')}`}</div>
            <div className="row" style={{ marginTop: 6 }}><SchoolPill name={u.schoolShort || 'Administration'} />
              {!u.active ? <span className="pill bad">Off</span> : u.resetRequested ? <span className="pill warn">Asked for password</span> : u.tempPassword ? <span className="pill info">Temporary password</span> : <span className="pill ok">Active</span>}</div></div>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>

        {u.canManage ? (
          <form className="stack" style={sec} onSubmit={save}>
            <b>Details</b>
            <label>Full name<input value={f.fullName} onChange={set('fullName')} required /></label>
            <label>Gender<GenderSelect value={f.gender} onChange={(v) => setF((x) => ({ ...x, gender: v }))} /></label>
            <label>Roles<RolesSelect value={f.roles} options={opts} gender={f.gender || undefined} onChange={(roles) => setF((x) => ({ ...x, roles }))} /></label>
            <span className="small muted">A person can have more than one role. Untick a role to take it away.</span>
            <label>Username<input value={f.username} onChange={set('username')} autoCapitalize="none" /></label>
            <label>Phone<PhoneInput value={f.phone} onChange={(v) => setF((x) => ({ ...x, phone: v }))} /></label>
            <ErrorNote error={error} />
            <div className="row"><button className="btn p" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save details'}</button>{dirty && <button type="button" className="btn" onClick={() => setF(start())}>Undo</button>}</div>
          </form>
        ) : <p className="muted small" style={sec}>You can see this account but not change it.</p>}

        {u.canManage && (
          <div className="stack" style={sec}>
            <b>Sign-in</b>
            <div className="small muted">Last sign-in: {fmtWhen(u.lastLoginAt) || 'never'}{u.createdBy ? ` · created by ${u.createdBy}` : ''}</div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className={`btn${u.resetRequested ? ' p' : ''}`} onClick={() => openModal('reset')}>Reset password</button>
              {u.resetRequested && <button className="btn danger" onClick={() => openModal('refuse')}>Refuse request</button>}
              <button className={`btn${u.active ? ' danger' : ''}`} onClick={() => (u.active ? openModal('off') : toggle(u))}>{u.active ? 'Switch off' : 'Switch on'}</button>
            </div>
          </div>
        )}

        {canCard && <div className="stack" style={sec}><b>ID card</b><div><button className="btn" onClick={() => openModal('card')}><Icon name="tag" /> Open ID card</button></div></div>}

        {u.canManage && (
          <div className="stack" style={sec}>
            <b>Delete</b>
            <div className="small muted">Only an account that was never used can be deleted (made by mistake). If this person ever signed in or has records, switch the account off instead.</div>
            <div><button className="btn danger" onClick={() => openModal('delete')}>Delete this account</button></div>
          </div>
        )}
      </aside>
    </>
  );
}

function DeleteAccount({ u, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => { setBusy(true); setError(''); try { await api.post(`/users/${u.id}/delete`, {}); onDone(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title="Delete this account?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p danger-bg" disabled={busy} onClick={go}>{busy ? 'Deleting…' : 'Delete'}</button></>}>
      <p><b>{u.fullName}</b> ({u.roleLabel}) will be removed for good. This cannot be undone. It works only if the account was never used.</p>
      <ErrorNote error={error} />
    </Modal>
  );
}

// ---------- Edit many (2026-11-29): the whole list in one table; type in each box; Skip or Delete a row; one Save ----------
function EditMany({ rows, me, isSuper, onChange, onClose }) {
  const { me: acct } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const people = useMemo(() => rows.filter((u) => u.canManage && u.id !== me.id), [rows, me.id]);
  const base = (u) => ({ fullName: u.fullName, gender: u.gender || '', username: u.username, phone: cleanPhone(u.phone) || '', roles: [...rolesOf(u)].sort(), active: u.active });
  const [ed, setEd] = useState({});
  const [mode, setMode] = useState({});
  const [err, setErr] = useState({});
  const [show, setShow] = useState('all');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [fileErrors, setFileErrors] = useState([]);
  const val = (u) => ({ ...base(u), ...(ed[u.id] || {}) });
  const diff = (u) => { const v = val(u), b = base(u); return Object.keys(b).filter((k) => String(v[k]) !== String(b[k])); };
  const set = (u, k, v) => { setEd((x) => ({ ...x, [u.id]: { ...(x[u.id] || {}), [k]: v } })); setErr((x) => ({ ...x, [u.id]: '' })); };
  const flip = (u, m) => {
    setMode((x) => ({ ...x, [u.id]: x[u.id] === m ? undefined : m }));
    if (m === 'skip') setEd((x) => { const y = { ...x }; delete y[u.id]; return y; });
  };
  const toSave = people.filter((u) => !mode[u.id] && diff(u).length);
  const toDelete = people.filter((u) => mode[u.id] === 'delete');
  const shown = people.filter((u) => show === 'all' || (show === 'changed' && (diff(u).length || mode[u.id])));

  const fill = async (f) => {
    if (!f) return;
    setNote('Reading the file…'); setFileErrors([]);
    try {
      const r = await fetch('/api/users/edit-many?check=1', { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(f.name).slice(0, 200) }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The file could not be read.');
      const byName = new Map(people.map((u) => [u.username.toLowerCase(), u]));
      const nameEdits = (j.people || []).filter((a) => a.changed);
      setEd((x) => {
        const y = { ...x };
        for (const a of nameEdits) { const u = byName.get(a.username); if (u) y[u.id] = { ...(y[u.id] || {}), fullName: a.fullName }; }
        return y;
      });
      setFileErrors(j.errors || []);
      setNote(`Loaded ${nameEdits.length} name change${nameEdits.length === 1 ? '' : 's'} from Excel. Nothing is saved yet: check the table, then press Save.`);
    } catch (e) { setNote(''); setFileErrors([{ row: 0, username: '', message: e.message }]); }
  };

  const save = async () => {
    if (toDelete.length && !(await confirm({ title: `Delete ${toDelete.length} account${toDelete.length === 1 ? '' : 's'}?`, danger: true, ok: 'Delete', body: `${toDelete.map((u) => u.fullName).join(', ')} will be removed for good. This works only for accounts that were never used; the others are left and you see why.` }))) return;
    setBusy(true);
    const errs = {}; const okIds = []; let saved = 0, deleted = 0;
    for (const u of toSave) {
      const v = val(u), body = {}; let roles = null;
      for (const k of diff(u)) { if (k === 'roles') roles = v.roles; else body[k] = v[k]; }
      if (body.phone !== undefined && phoneProblem(body.phone)) { errs[u.id] = `Phone: ${phoneProblem(body.phone)}`; continue; }
      if (!Object.keys(body).length && !roles) continue;
      try {
        if (Object.keys(body).length) await api.patch(`/users/${u.id}`, body);
        if (roles) await saveRoles(u, roles);
        okIds.push(u.id); saved++;
      } catch (e) { errs[u.id] = e.message; }
    }
    for (const u of toDelete) {
      try { await api.post(`/users/${u.id}/delete`, {}); okIds.push(u.id); deleted++; } catch (e) { errs[u.id] = e.message; }
    }
    setErr(errs);
    setEd((x) => { const y = { ...x }; okIds.forEach((id) => delete y[id]); return y; });
    setMode((x) => { const y = { ...x }; okIds.forEach((id) => delete y[id]); return y; });
    setBusy(false);
    await onChange();
    const bad = Object.keys(errs).length;
    if (bad) toast.error(`${saved + deleted} done. ${bad} row${bad === 1 ? '' : 's'} not saved: see the red message in each row.`);
    else { toast.success(`${saved} saved${deleted ? `, ${deleted} deleted` : ''}.`); onClose(); }
  };

  const cell = { padding: '6px 8px', verticalAlign: 'top' };
  const inp = { width: '100%', minWidth: 0 };
  return (
    <Modal wide title="Edit many" onClose={onClose}
      footer={<><span className="muted small grow">{toSave.length} to save{toDelete.length ? ` · ${toDelete.length} to delete` : ''}</span><button className="btn" onClick={onClose}>Close</button>
        <button className="btn p" disabled={busy || (!toSave.length && !toDelete.length)} onClick={save}>{busy ? 'Saving…' : `Save ${toSave.length + toDelete.length} change${toSave.length + toDelete.length === 1 ? '' : 's'}`}</button></>}>
      <div className="stack" style={{ gap: 10 }}>
        <p className="small muted" style={{ margin: 0 }}>
          Every person is in the table. Type in any box to change it: the row turns yellow. <b>Skip</b> leaves that person as they are (your typing in the row is dropped).
          <b> Delete</b> marks the row to be removed when you press Save; it works only for accounts never used, otherwise switch the person off with the Active box.
          Choose Male or Female from the drop-down. In Roles, tick every role the person has; untick to take one away. Upload the staff Excel list to update full names by username. Names are saved without Mr. or Ms. Nothing is saved until you press Save. Your own account is not here: use your Profile.
        </p>
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="seg">{[['all', `All (${people.length})`], ['changed', `Changed (${toSave.length + toDelete.length})`]].map(([k, t]) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{t}</button>)}</div>
          {isSuper && <>
            <span className="grow" />
            <a className="linkbtn small" href="/api/users/export.xlsx" download>Download staff list</a>
            <label className="btn sm" style={{ cursor: 'pointer' }}><Icon name="excel" /> Load names from Excel
              <input type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { fill(e.target.files[0]); e.target.value = ''; }} /></label>
          </>}
        </div>
        {note && <div className="small">{note}</div>}
        {fileErrors.length > 0 && <ul className="small" style={{ margin: 0 }}>{fileErrors.map((e, i) => <li key={i}>{e.row ? `Row ${e.row} ${e.username}: ` : ''}{e.message}</li>)}</ul>}
        <div className="tw" style={{ maxHeight: '60vh', overflow: 'auto' }}>
          <table className="stafftable" style={{ minWidth: 1180 }}>
            <thead><tr><th>S/N</th><th>Full name</th><th>Gender</th><th>Username</th><th>Phone</th><th>Roles</th><th>Active</th><th /></tr></thead>
            <tbody>{shown.map((u, i) => {
              const v = val(u), m = mode[u.id], ch = diff(u);
              const st = { background: m === 'delete' ? 'rgba(220,60,60,.12)' : ch.length && !m ? 'rgba(240,190,50,.10)' : undefined, opacity: m === 'skip' ? 0.5 : 1 };
              const off = !!m;
              return (
                <tr key={u.id} style={st}>
                  <td style={cell}>{i + 1}</td>
                  <td style={{ ...cell, minWidth: 200 }}><input style={{ ...inp, textDecoration: m === 'delete' ? 'line-through' : undefined }} disabled={off} value={v.fullName} onChange={(e) => set(u, 'fullName', e.target.value)} aria-label={`Name of ${u.fullName}`} />
                    {err[u.id] && <div className="small" style={{ color: 'var(--bad, #ff6b6b)', marginTop: 4 }}>{err[u.id]}</div>}</td>
                  <td style={{ ...cell, minWidth: 110 }}><GenderSelect style={inp} disabled={off} value={v.gender} onChange={(g) => set(u, 'gender', g)} /></td>
                  <td style={{ ...cell, minWidth: 130 }}><input style={inp} disabled={off} value={v.username} autoCapitalize="none" onChange={(e) => set(u, 'username', e.target.value)} aria-label="Username" /></td>
                  <td style={{ ...cell, minWidth: 120 }}><input style={inp} disabled={off} value={v.phone} inputMode="tel" onChange={(e) => set(u, 'phone', e.target.value.replace(/[^\d+]/g, ''))} aria-label="Phone" /></td>
                  <td style={{ ...cell, minWidth: 210 }} className="small"><RolesSelect disabled={off} value={v.roles} options={roleOptions(u, acct.me?.canCreate || acct.canCreate)} gender={v.gender || undefined} onChange={(roles) => set(u, 'roles', [...roles].sort())} />
                    <div className="muted" style={{ marginTop: 2 }}>{u.schoolShort || 'Administration'}</div></td>
                  <td style={cell}><input type="checkbox" disabled={off} checked={v.active} onChange={(e) => set(u, 'active', e.target.checked)} aria-label="Active" /></td>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                    <button className={`btn sm${m === 'skip' ? ' p' : ''}`} onClick={() => flip(u, 'skip')}>{m === 'skip' ? 'Skipped' : 'Skip'}</button>{' '}
                    <button className={`btn sm danger${m === 'delete' ? ' p' : ''}`} onClick={() => flip(u, 'delete')}>{m === 'delete' ? 'Undo delete' : 'Delete'}</button>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
          {!shown.length && <Empty icon="users" title="Nobody here">Change the filter above.</Empty>}
        </div>
      </div>
    </Modal>
  );
}


// ---------- Gender and roles in the edit boxes (2026-11-29) ----------
const genderText = (g) => (g === 'f' ? 'Female' : g === 'm' ? 'Male' : '—');
const rolesOf = (u) => [u.role, ...(u.extraRoles || []).map((x) => x.role)];
const sameRoles = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function GenderSelect({ value, onChange, disabled, style, label = 'Gender' }) {
  return (
    <select style={style} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">Not set</option><option value="m">Male</option><option value="f">Female</option>
    </select>
  );
}

// A drop-down with tick boxes: one person can hold more than one role. Untick a role to take it away.
function RolesSelect({ value, onChange, options, gender, disabled }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  useEffect(() => {
    if (!pos) return undefined;
    const away = (e) => { if (!e.target.closest?.('[data-rolespop]') && !btn.current?.contains(e.target)) setPos(null); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setPos(null); } };
    const move = (e) => { if (!e.target.closest?.('[data-rolespop]')) setPos(null); };
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc, true);
    window.addEventListener('scroll', move, true); window.addEventListener('resize', move);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc, true); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move); };
  }, [pos]);
  const open = () => {
    const r = btn.current.getBoundingClientRect();
    const up = r.bottom + 280 > window.innerHeight && r.top > 280;
    setPos({ left: r.left, width: Math.max(r.width, 260), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  };
  const toggle = (r) => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r]);
  const text = value.map((r) => roleLabelFor(r, gender) || r).join(', ');
  return (
    <>
      <button type="button" ref={btn} className="btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={!!pos} onClick={() => (pos ? setPos(null) : open())}
        style={{ width: '100%', display: 'flex', justifyContent: 'space-between', gap: 8, textAlign: 'left', height: 'auto', minHeight: 36, whiteSpace: 'normal' }}>
        <span>{text || 'Choose roles'}</span><span aria-hidden="true">▾</span>
      </button>
      {pos && (
        <div data-rolespop role="listbox" aria-multiselectable="true" style={{ position: 'fixed', zIndex: 80, ...pos, maxHeight: 280, overflowY: 'auto', padding: 6, background: 'var(--panel, #14221d)', border: '1px solid var(--line, rgba(255,255,255,.2))', borderRadius: 8, boxShadow: '0 10px 28px rgba(0,0,0,.45)' }}>
          {options.map((r) => (
            <label key={r} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', cursor: 'pointer' }}>
              <input type="checkbox" checked={value.includes(r)} onChange={() => toggle(r)} /><span>{roleLabelFor(r, gender)}</span>
            </label>
          ))}
          <div className="small muted" style={{ padding: '4px 8px' }}>Tick to add a role. Untick to take it away.</div>
        </div>
      )}
    </>
  );
}
const roleOptions = (u, canCreate) => [...new Set([...rolesOf(u), ...(canCreate || [])])];
const saveRoles = (u, roles) => api.put(`/users/${u.id}/roles`, { roles, schoolId: u.schoolId || undefined });
