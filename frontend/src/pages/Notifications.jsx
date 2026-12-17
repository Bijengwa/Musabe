// Notifications (2026-12-17): everything the system tells this person, in one place, for every role.
// - Tabs: Inbox, Unread, Needs you (work waiting for you), Done (what you set aside or finished). Leaders also see
//   "All activity", the full record that used to be the Activity page.
// - Filter by type (Messages, Money & fees, Stock & sales …), each with its own icon and colour.
// - Opening one marks only that one as read; "Mark all as read" is a button of its own.
// - Some can be answered right here (Reply, Mark as done). Approving only opens the record ("Open to approve").
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { Empty, ErrorNote, Icon, PageHead, SkeletonTable, useToast } from '../components/ui';
import { NotificationRow, dayGroup, useNotifyState } from '../components/notify';
import Audit from './Audit';

const BOXES = [['inbox', 'Inbox'], ['unread', 'Unread'], ['todo', 'Needs you'], ['done', 'Done']];
const EMPTY = {
  inbox: ['You are up to date', 'New notifications for your work show here.'],
  unread: ['Nothing unread', 'Everything here has been read.'],
  todo: ['Nothing waits for you', 'Approvals, checks and answers you need to give show here.'],
  done: ['Nothing in Done', 'Notifications you ignore or finish move here. You can bring them back.'],
};

export default function Notifications() {
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'activity' && can('audit') ? 'activity' : (BOXES.find(([k]) => k === params.get('tab'))?.[0] || 'inbox');
  const kind = params.get('kind') || '';
  const [d, setD] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);

  const go = (next) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); } setParams(p, { replace: true }); };

  const load = useCallback(() => {
    if (tab === 'activity') return;
    const q = new URLSearchParams({ box: tab, limit: '40', ...(kind ? { kind } : {}) });
    api.get(`/notifications?${q}`).then((x) => { setD({ ...x, key: `${tab}|${kind}` }); setItems(x.items); setMore(x.more); setError(''); }).catch((e) => setError(e.message));
  }, [tab, kind]);
  useEffect(() => { load(); }, [load]);
  const ready = items && d?.key === `${tab}|${kind}`; // a new tab or type shows the skeleton until its list comes
  useLive(['audit', 'notifications'], load);
  const state = useNotifyState(setItems, load);

  const loadMore = () => {
    const last = items[items.length - 1];
    const q = new URLSearchParams({ box: tab, limit: '40', before: String(last.id), ...(kind ? { kind } : {}) });
    api.get(`/notifications?${q}`).then((x) => { setItems((l) => [...l, ...x.items]); setMore(x.more); }).catch((e) => setError(e.message));
  };
  const readAll = async () => {
    try { await api.post('/notifications/read-all', kind ? { kind } : {}); toast.success(kind ? 'This type is all read' : 'All marked as read'); load(); } catch (e) { toast.error(e.message); }
  };

  // A notification set aside leaves the list at once; one read in the Unread tab stays until the list is loaded again.
  const visible = useMemo(() => (items || []).filter((i) => (tab === 'done' ? i.done : !i.done) && (tab !== 'todo' || !i.gone)), [items, tab]);
  const groups = useMemo(() => {
    const out = [];
    for (const i of visible) { const g = dayGroup(i.at); const last = out[out.length - 1]; if (last?.label === g) last.items.push(i); else out.push({ label: g, items: [i] }); }
    return out;
  }, [visible]);
  const unread = d?.unread || 0;

  return (
    <div className="npage">
      <PageHead title="Notifications" sub="What needs you, and what happened in your work. Open one to read it; the others stay as they are.">
        {tab !== 'activity' && unread > 0 && <button className="btn" onClick={readAll}><Icon name="check" /> Mark {kind ? 'these' : 'all'} as read</button>}
        <Link className="btn" to="/settings#notifications" title="Sound, pop-ups and what you are told about"><Icon name="gear" /> Settings</Link>
      </PageHead>

      <div className="ntabs" role="tablist" aria-label="Notifications">
        {BOXES.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go({ tab: k === 'inbox' ? '' : k })}>
            {l}{k === 'unread' && unread > 0 && <span className="ncount">{unread > 99 ? '99+' : unread}</span>}
          </button>
        ))}
        {can('audit') && <button role="tab" aria-selected={tab === 'activity'} className={tab === 'activity' ? 'on' : ''} onClick={() => go({ tab: 'activity', kind: '' })}><Icon name="list" /> All activity</button>}
      </div>

      {tab === 'activity' ? <Audit embedded /> : (
        <>
          {d?.kinds?.length > 1 && (
            <div className="nkinds" role="group" aria-label="Type">
              <button className={!kind ? 'on' : ''} onClick={() => go({ kind: '' })}>All</button>
              {d.kinds.map((k) => (
                <button key={k.key} className={`k-${k.key}${kind === k.key ? ' on' : ''}`} onClick={() => go({ kind: kind === k.key ? '' : k.key })} aria-pressed={kind === k.key}>
                  <span className="kdot"><Icon name={k.icon} /></span>{k.label}<span className="kn">{tab === 'inbox' && k.unread ? k.unread : k.n}</span>
                </button>
              ))}
            </div>
          )}
          <ErrorNote error={error} />
          <div className="nlist panel">
            {!ready ? <SkeletonTable rows={7} columns={3} /> : !visible.length ? (
              <Empty icon={tab === 'done' ? 'inbox' : 'bell'} title={EMPTY[tab][0]}>{EMPTY[tab][1]}</Empty>
            ) : groups.map((g) => (
              <section key={g.label} aria-label={g.label}>
                <h3 className="nday">{g.label}</h3>
                {g.items.map((i) => <NotificationRow key={i.id} item={i} state={state} onActed={load} />)}
              </section>
            ))}
            {more && <button className="nmore" onClick={loadMore}>Show older</button>}
          </div>
        </>
      )}
    </div>
  );
}
