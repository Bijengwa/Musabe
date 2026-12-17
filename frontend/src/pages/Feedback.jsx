// Suggestions for the Super Admin: filter, change the status, download a PDF of what is on screen.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useLive } from '../live';
import { ROLE_LABELS } from '../nav';
import { Empty, ErrorNote, Icon, PageHead, Panel, SkeletonTable, fmtWhen, useToast } from '../components/ui';

const APPS = [['staff-web', 'Staff website'], ['parents', 'Parents app'], ['staff-mobile', 'Staff phone']];
const STATUSES = [['new', 'New'], ['planned', 'Planned'], ['in_progress', 'In progress'], ['done', 'Done'], ['rejected', 'Rejected']];
const TONE = { new: '', planned: 'info', in_progress: 'warn', done: 'ok', rejected: 'bad' };

export default function Feedback() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState('');
  const [role, setRole] = useState('');
  const [app, setApp] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busyId, setBusyId] = useState(0);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (role) p.set('role', role);
    if (app) p.set('app', app);
    if (status) p.set('status', status);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return p.toString();
  }, [role, app, status, from, to]);

  const load = useCallback(() => {
    api.get(`/feedback?${params}`).then((d) => { setRows(d.items); setTruncated(!!d.truncated); setError(''); }).catch((e) => setError(e.message));
  }, [params]);
  useEffect(() => { load(); }, [load]);
  useLive(['feedback'], load);

  const setStatusOf = async (id, next) => {
    setBusyId(id); setError('');
    try { await api.patch(`/feedback/${id}`, { status: next }); toast('Status saved'); }
    catch (e) { setError(e.message); }
    finally { setBusyId(0); }
  };

  const filtered = role || app || status || from || to;
  const clear = () => { setRole(''); setApp(''); setStatus(''); setFrom(''); setTo(''); };

  return (
    <>
      <PageHead title="Suggestions" sub="What people ask to be done in the apps. Change the status, then download a PDF of this list to hand to the developer.">
        <a className="btn" href={`/api/feedback/export.pdf?${params}`}><Icon name="file" /> Download PDF</a>
      </PageHead>
      <div className="filters">
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          <option value="parent">Parent</option>
          {Object.entries(ROLE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="App" value={app} onChange={(e) => setApp(e.target.value)}>
          <option value="">All apps</option>
          {APPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label className="datein">From<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="datein">To<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        {filtered && <button type="button" className="btn sm" onClick={clear}><Icon name="x" /> Clear</button>}
      </div>
      <ErrorNote error={error} />
      <Panel title={rows ? `${rows.length}${truncated ? '+' : ''} suggestions` : 'Suggestions'}
        sub={truncated ? 'Showing the newest 1,000. Narrow the filters. The PDF has the same limit.' : 'The PDF uses these filters and groups them by role.'} flush>
        {!rows ? <SkeletonTable rows={6} columns={4} /> : !rows.length ? <Empty icon="chat" title="No suggestions" steps={['Ask people to use Toa maoni', 'Or clear the filters']}>Nothing matches these filters.</Empty> : (
          <div className="list">{rows.map((item) => (
            <div className="li" key={item.id} style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <b>{item.title}</b>
                <span className="block">{item.roleLabel} · {item.submitter}{item.school ? ` · ${item.school.shortName}` : ''} · {item.appLabel}{item.screen ? ` · ${item.screen}` : ''} · {fmtWhen(item.at)}</span>
                <div className="fb-desc">{item.description}</div>
                <span className="fb-meta">
                  {item.categoryLabel && <span className="pill">{item.categoryLabel}</span>}
                  {item.priorityLabel && <span className="pill">{item.priorityLabel}</span>}
                  <span className={`pill ${TONE[item.status] || ''}`}>{item.statusLabel}</span>
                </span>
              </div>
              <label className="fb-status">Status
                <select aria-label={`Status of ${item.title}`} value={item.status} disabled={busyId === item.id} onChange={(e) => setStatusOf(item.id, e.target.value)}>
                  {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
          ))}</div>
        )}
      </Panel>
    </>
  );
}
