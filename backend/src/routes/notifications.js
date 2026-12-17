// Notifications: the bell in the top bar and the Notifications page (2026-12-17).
// Built from the activity log: each person is told only about what concerns their role and school
// (rules in lib/notify.js), never about their own actions.
// Each notification has its own state for each person (notification_states): read or not, set aside ("Done") or not.
// Everything before users.notif_seen_at counts as read ("Mark all as read").
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { HttpError } = require('../lib/util');
const { forUser, linkFor, KINDS, kindOf, whereKind, whyFor, todoActions } = require('../lib/notify');
const { actionsFor, openLinks, withOpen } = require('../lib/notify-actions');
const { publish } = require('../realtime');

const router = express.Router();
router.use(requireAuth);

const BOXES = ['inbox', 'unread', 'todo', 'done'];
const rolesOf = (user) => (user.roles?.length ? user.roles.map((r) => r.role) : [user.role]);
// Tell this person's other tabs and devices (the bell and the page stay the same everywhere).
const tellMe = (user) => publish({ topics: ['notifications'], userIds: [user.id], onlyUsers: true });
const now = () => new Date();

// All of this person's notifications, with their state.
function base(user) {
  return forUser(db('audit_log as a'), user)
    .leftJoin('notification_states as ns', (j) => j.on('ns.audit_id', 'a.id').andOn('ns.user_id', db.raw('?', [user.id])));
}
const seenLine = (user) => user.notif_seen_at || new Date(0);
// Unread: newer than the "all read" line and not opened, or marked unread again; never when set aside.
const unreadWhere = (q, user) => q.whereNull('ns.done_at').where((w) => w.where((x) => x.where('a.at', '>', seenLine(user)).whereNull('ns.read_at')).orWhere('ns.unread', true));
function inBox(q, box, user) {
  if (box === 'done') return q.whereNotNull('ns.done_at');
  q.whereNull('ns.done_at');
  if (box === 'unread') unreadWhere(q, user);
  if (box === 'todo') q.whereIn('a.action', todoActions(rolesOf(user)));
  return q;
}

// GET /api/notifications?box=inbox|unread|todo|done&kind=&before=<id>&limit=
router.get('/', async (req, res) => {
  const user = req.user;
  const box = BOXES.includes(req.query.box) ? req.query.box : 'inbox';
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
  const before = Number(req.query.before) || null;
  const kind = req.query.kind ? String(req.query.kind) : '';

  const list = inBox(base(user), box, user);
  if (kind) whereKind(list, kind);
  if (before) list.where('a.id', '<', before);
  const [rows, [{ n }], byAction] = await Promise.all([
    list.leftJoin('users as u', 'u.id', 'a.user_id').leftJoin('schools as s', 's.id', 'a.school_id')
      .select('a.id', 'a.at', 'a.action', 'a.summary', 'a.detail', 'a.school_id', 'a.user_id', 's.short_name as school', 'u.full_name as by',
        db.raw('coalesce(a.role, u.role) as role'), 'ns.read_at', 'ns.done_at', 'ns.unread')
      .orderBy('a.id', 'desc').limit(limit + 1),
    unreadWhere(base(user), user).count('* as n'),
    // How many in each kind, for the filter chips (in the box chosen, without the kind filter).
    inBox(base(user), box, user).groupBy('a.action').select('a.action', db.raw('count(*)::int as n'),
      db.raw(`count(*) FILTER (WHERE ns.done_at IS NULL AND ((a.at > ? AND ns.read_at IS NULL) OR ns.unread IS TRUE))::int as unread`, [seenLine(user)])),
  ]);
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const [actions, links] = await Promise.all([actionsFor(page, user), openLinks(page, user)]);
  const roles = rolesOf(user);
  const kinds = new Map();
  for (const r of byAction) {
    const k = kindOf(r.action).key;
    const x = kinds.get(k) || { n: 0, unread: 0 }; x.n += r.n; x.unread += r.unread; kinds.set(k, x);
  }
  res.json({
    box, unread: Number(n), more,
    kinds: [...KINDS, { key: 'other', label: 'Other', icon: 'bell' }].filter((k) => kinds.has(k.key)).map((k) => ({ key: k.key, label: k.label, icon: k.icon, ...kinds.get(k.key) })),
    items: page.map((r) => {
      const k = kindOf(r.action); const w = whyFor(r.action, roles);
      const link = links.get(r.id);
      const todo = w.todo && !link?.gone; // the record was removed since: nothing left to do
      return { id: r.id, at: r.at, kind: k.key, kindLabel: k.label, icon: k.icon, summary: r.summary, school: r.school, by: r.by, byRole: ROLES[r.role]?.label,
        why: w.why, todo, gone: !!link?.gone, unread: !r.done_at && (r.unread === true || (!r.read_at && new Date(r.at) > new Date(seenLine(user)))), done: !!r.done_at,
        link: link?.to || linkFor(r.action, user.role), actions: withOpen(actions.get(r.id) || [], link, w.why, todo) };
    }),
  });
});

// One notification of this person, or 404.
async function mine(req) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, 'Notification not found.');
  const row = await forUser(db('audit_log as a'), req.user).where('a.id', id).first('a.id');
  if (!row) throw new HttpError(404, 'Notification not found.');
  return id;
}
async function setState(user, ids, change) {
  if (!ids.length) return;
  const now = db.fn.now();
  const rows = ids.map((audit_id) => ({ user_id: user.id, audit_id, read_at: null, done_at: null, unread: false, ...change, updated_at: now }));
  await db('notification_states').insert(rows).onConflict(['user_id', 'audit_id']).merge([...Object.keys(change), 'updated_at']);
}

// POST /api/notifications/:id/read { read: true|false } — this one only.
router.post('/:id/read', async (req, res) => {
  const id = await mine(req);
  const read = req.body?.read !== false;
  await setState(req.user, [id], read ? { read_at: now(), unread: false } : { read_at: null, unread: true });
  tellMe(req.user);
  res.json({ ok: true });
});

// POST /api/notifications/:id/done { done: true|false } — set aside (Ignore / done) or bring back to the inbox.
router.post('/:id/done', async (req, res) => {
  const id = await mine(req);
  const done = req.body?.done !== false;
  await setState(req.user, [id], done ? { done_at: now(), read_at: now(), unread: false } : { done_at: null });
  tellMe(req.user);
  res.json({ ok: true });
});

// POST /api/notifications/read-all { kind? } — everything (or one kind) read. Nothing is set aside.
router.post('/read-all', async (req, res) => {
  const kind = req.body?.kind ? String(req.body.kind) : '';
  if (!kind) {
    await db('users').where({ id: req.user.id }).update({ notif_seen_at: db.fn.now() });
    await db('notification_states').where({ user_id: req.user.id, unread: true }).update({ unread: false, read_at: db.fn.now() });
  }
  else {
    const ids = await whereKind(unreadWhere(base(req.user), req.user), kind).pluck('a.id');
    for (let i = 0; i < ids.length; i += 500) await setState(req.user, ids.slice(i, i + 500), { read_at: now(), unread: false });
  }
  tellMe(req.user);
  res.json({ ok: true });
});
// The old "seen" call (phones still use it): the same as Mark all as read.
router.post('/seen', async (req, res) => {
  await db('users').where({ id: req.user.id }).update({ notif_seen_at: db.fn.now() });
  await db('notification_states').where({ user_id: req.user.id, unread: true }).update({ unread: false, read_at: db.fn.now() });
  tellMe(req.user);
  res.json({ ok: true });
});

module.exports = router;
