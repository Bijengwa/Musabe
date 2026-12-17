// Help chat (2026-11-20): a button on every account that explains HOW to use the system.
// Safety by design: the AI gets ONLY the how-to notes of the pages this role can open (src/help/pages.js) and the role's name.
// It gets no database data, no tools and no other person's details, so it cannot tell anybody who paid fees, stock numbers,
// names or money. Chats are not saved. Needs ANTHROPIC_API_KEY in .env (HELP_MODEL to change the model).
const express = require('express');
const { HttpError } = require('../lib/util');
const { requireAuth } = require('../auth/session');
const { ROLES, ACCESS } = require('../auth/roles');
const NOTES = require('../help/pages');

const router = express.Router();
router.use(requireAuth);

const MODEL = process.env.HELP_MODEL || 'claude-haiku-5-5';
const PER_HOUR = Number(process.env.HELP_PER_HOUR) || 40;
const used = new Map();   // userId -> [timestamps] (memory only)

function notesFor(role) {
  const pages = Object.keys(ACCESS[role] || {});
  return pages.filter((k) => NOTES[k]).map((k) => `- ${NOTES[k]}${ACCESS[role][k] === 'v' ? ' (You can only VIEW this page.)' : ''}`).join('\n');
}

function systemFor(user) {
  const role = ROLES[user.role]?.label || user.role;
  return `You are the help assistant inside the Musabe Schools system (Musabe English Medium, Musabe Boys Secondary and Musabe Girls Secondary, Mwanza, Tanzania).
You help a ${role}${ROLES[user.role]?.scope === 'all' ? ' in the administration' : ' of one school'} learn HOW to use the pages of their own account.

Rules you must always follow:
1. You have NO access to any data: no students, parents, fees, receipts, money, stock, prices, orders, staff or names. Never state, guess or invent any such data. If asked (e.g. "has X paid fees?", "how much stock is there?"), say you cannot see data and tell them which page of THEIR account shows it, or that it is not part of their work.
2. Only explain the pages listed below for this role. If they ask about work that belongs to another role (for example fees for a store-keeper), say politely that it is not part of their account and who does it, without explaining that other role's pages.
3. Never help anyone get around a rule: no cancelling receipts, no signing for someone else, no sharing passwords or PINs, no approving their own papers.
4. Answer in the language the person writes in (Kiswahili or English). Use simple words and short numbered steps. Keep answers short.
5. If you do not know, say so and suggest asking the Super Admin.

Pages of this ${role} account and how they work:
${notesFor(user.role)}
- ${NOTES._always}`;
}

router.post('/chat', async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(424, 'The help chat is not set up yet. Ask the Super Admin.');
  const now = Date.now();
  const mine = (used.get(req.user.id) || []).filter((t) => now - t < 3600000);
  if (mine.length >= PER_HOUR) throw new HttpError(429, 'You asked many questions this hour. Please wait a little.');
  const raw = Array.isArray(req.body?.messages) ? req.body.messages.slice(-12) : [];
  const messages = raw.map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content ?? '').slice(0, 1500) })).filter((m) => m.content.trim());
  if (!messages.length || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'Write your question.');
  while (messages.length && messages[0].role !== 'user') messages.shift();
  mine.push(now); used.set(req.user.id, mine);
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 700, system: systemFor(req.user), messages }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new HttpError(424, 'The help chat could not be reached. Check the internet and try again.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new HttpError(424, 'The help chat had a problem. Try again in a moment.');
  const text = (d?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
  res.json({ reply: text || 'Sorry, I have no answer for that. Ask the Super Admin.' });
});

// ---------- The guide book (2026-12-08) ----------
// GET /api/help/guide?role= — the guide book of a role: who the role is, its daily and weekly work, then how to use
// every page it can open, in the order of the menu. Everyone gets the book of their own role. The head office (Super
// Admin, Director, Assistant Director, Manager, HR) may open any role's book; the Head Master and the School Admin
// those of the school roles, to print them for their staff.
const GUIDE = require('../help/guide');
const { SCHOOL_ROLES } = require('../auth/roles');
const ANY_BOOK = ['super', 'director', 'adirector', 'manager', 'hr'];
const SCHOOL_BOOKS = ['head', 'sadmin'];
const booksFor = (me) => (ANY_BOOK.includes(me) ? Object.keys(ROLES) : SCHOOL_BOOKS.includes(me) ? SCHOOL_ROLES : [me]);

// The book is written to its reader (help/book.js): their name, the badge at the top right, the real menu labels.
// The reader's own comments come with it, each under its part.
const db = require('../db');
const { audit } = require('../lib/util');
const { publish } = require('../realtime');
const { bookFor, partsOf } = require('../help/book');

function bookOf(req) {
  const may = booksFor(req.user.role);
  const role = req.query.role ? String(req.query.role) : req.user.role;
  if (!ROLES[role]) throw new HttpError(404, 'No such role.');
  if (!may.includes(role)) throw new HttpError(403, 'You can open the guide book of your own role only.');
  const book = bookFor(role, req.user, { mine: role === req.user.role, schoolName: req.user.school_name });
  return { book, may };
}

router.get('/guide', async (req, res) => {
  const { book, may } = bookOf(req);
  const mine = await db('guide_comments').where({ user_id: req.user.id, role: book.role }).orderBy('id', 'desc').limit(200)
    .select('id', 'section_key as section', 'body', 'status', 'created_at as at');
  res.json({ ...book, comments: mine, canSeeAll: req.user.role === 'super',
    roles: may.length > 1 ? may.map((k) => ({ key: k, label: ROLES[k].label })) : [] });
});

// ---------- The guide book as a PDF (2026-12-17): the same words, laid out for A4, the reader's name on the cover ----------
router.get('/guide.pdf', async (req, res) => {
  const { book } = bookOf(req);
  const { guidePdf } = require('../help/book-pdf');
  const who = book.reader ? book.reader.name : '';
  const name = `Musabe guide book - ${book.roleLabel}${who ? ` - ${who}` : ''}`.replace(/[^A-Za-z0-9 .-]+/g, ' ').replace(/\s+/g, ' ').trim();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
  guidePdf(book, res);
});

// ---------- Comments on the guide book (2026-12-17) ----------
// Anyone signed in writes, about a part of the book of their own role, what is wrong or not clear. The Super Admin is
// told in Notifications (action guide.comment), sees them all on /guide (Comments) and marks them seen or resolved;
// the writer is told when it is resolved. At most 20 comments an hour a person.
const STATUSES = { open: 'Open', seen: 'Seen', resolved: 'Resolved' };
const PER_HOUR_COMMENTS = 20;
const isSuper = (req) => req.user.role === 'super';

router.post('/guide/comments', async (req, res) => {
  const book = bookFor(req.user.role, req.user, { mine: true, schoolName: req.user.school_name });
  const parts = partsOf(book);
  const section = String(req.body?.section ?? '');
  if (!parts.has(section)) throw new HttpError(400, 'Choose a part of your guide book.');
  const body = String(req.body?.text ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (body.length < 3) throw new HttpError(400, 'Write what is wrong or not clear (at least 3 letters).');
  if (body.length > 1000) throw new HttpError(400, 'Keep it under 1000 letters.');
  const [{ n }] = await db('guide_comments').where({ user_id: req.user.id }).where('created_at', '>', db.raw("now() - interval '1 hour'")).count('* as n');
  if (Number(n) >= PER_HOUR_COMMENTS) throw new HttpError(429, 'You sent many comments this hour. Please wait a little.');
  const title = parts.get(section);
  const [row] = await db('guide_comments').insert({ user_id: req.user.id, role: req.user.role, school_id: req.user.school_id || null,
    section_key: section, section_title: title, body }).returning(['id', 'section_key as section', 'body', 'status', 'created_at as at']);
  const where = req.user.school_short ? `, ${req.user.school_short}` : '';
  await audit(req, 'guide.comment', `${req.user.full_name} (${book.roleLabel}${where}) commented on the guide book, "${title}": ${body.slice(0, 160)}`,
    { schoolId: req.user.school_id || null, detail: { commentId: row.id, section, role: req.user.role } });
  publish({ topics: ['guide'], userIds: [req.user.id] });
  res.status(201).json(row);
});

// GET /api/help/guide/comments?status=open|seen|resolved — every comment (Super Admin).
router.get('/guide/comments', async (req, res) => {
  if (!isSuper(req)) throw new HttpError(403, 'Only the Super Admin sees all the guide book comments.');
  const status = req.query.status ? String(req.query.status) : '';
  if (status && !STATUSES[status]) throw new HttpError(400, 'Unknown status.');
  const q = db('guide_comments as c').join('users as u', 'u.id', 'c.user_id').leftJoin('schools as s', 's.id', 'c.school_id')
    .leftJoin('users as b', 'b.id', 'c.status_by')
    .select('c.id', 'c.role', 'c.section_key as section', 'c.section_title as sectionTitle', 'c.body', 'c.status', 'c.created_at as at', 'c.status_at as statusAt',
      'u.full_name as by', 's.short_name as school', 'b.full_name as statusBy')
    .orderBy('c.id', 'desc').limit(500);
  if (status) q.where('c.status', status);
  const [rows, counts] = await Promise.all([q, db('guide_comments').groupBy('status').select('status', db.raw('count(*)::int as n'))]);
  res.json({
    counts: Object.fromEntries(Object.keys(STATUSES).map((k) => [k, counts.find((c) => c.status === k)?.n || 0])),
    items: rows.map((r) => ({ ...r, roleLabel: ROLES[r.role]?.label || r.role, statusLabel: STATUSES[r.status] })),
  });
});

// POST /api/help/guide/comments/:id/status { status } — seen, resolved, or open again (Super Admin).
router.post('/guide/comments/:id/status', async (req, res) => {
  if (!isSuper(req)) throw new HttpError(403, 'Only the Super Admin marks guide book comments.');
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? '');
  if (!STATUSES[status]) throw new HttpError(400, 'Choose open, seen or resolved.');
  const c = Number.isSafeInteger(id) && id > 0 ? await db('guide_comments').where({ id }).first() : null;
  if (!c) throw new HttpError(404, 'Comment not found.');
  if (c.status !== status) {
    await db('guide_comments').where({ id }).update({ status, status_at: db.fn.now(), status_by: req.user.id });
    await audit(req, 'guide.comment_status', `Guide book comment on "${c.section_title}" marked ${STATUSES[status].toLowerCase()}: ${c.body.slice(0, 120)}`,
      { schoolId: c.school_id, detail: { commentId: id, section: c.section_key, status, userId: c.user_id } });
    publish({ topics: ['guide'], userIds: [c.user_id, req.user.id] });
  }
  res.json({ ok: true, status });
});

module.exports = router;
module.exports.systemFor = systemFor;
