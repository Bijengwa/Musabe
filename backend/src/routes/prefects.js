// Prefects (2026-12-08). See migration 078.
// - Posts: the Discipline Master (or the Second / Head Master) keeps the school's prefect posts: name, seats, boys / girls / any.
// - Elections: candidates per post; ballot papers printed; votes are cast on paper and the totals typed in; the winners
//   are the candidates with the most votes (as many as the seats; a tie at the last seat must be voted again). The Head
//   Master approves the results: the winners become the prefects of that year and term, and the ones they replace end.
// - Appointed prefects (no election, e.g. a class monitor) are added by the same office.
// - The list: who holds which post, by year and term. A post is ended (with a reason), never deleted.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');

const router = express.Router();
router.use(requireAuth);

const TZ = 'Africa/Dar_es_Salaam';
const SEX = { any: 'Boys or girls', boys: 'Boys', girls: 'Girls' };
const STATUS = { draft: 'Candidates and votes', counted: 'Waiting for the Head Master', approved: 'Approved', cancelled: 'Cancelled' };
const OFFICE = ['disc', 'second', 'head'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim().slice(0, max);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(400, `${what} is not valid.`); return n; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isOffice = (u) => OFFICE.includes(u.role) && pageAccess(u.role, 'prefects') === 'f';
const classLabel = (c) => [c.short_name || c.c_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const termNow = () => { const d = today(); return { year: Number(d.slice(0, 4)), term: Number(d.slice(5, 7)) <= 6 ? 1 : 2 }; };
const sexOk = (post, s) => post.sex === 'any' || (post.sex === 'boys' ? s.sex === 'M' : s.sex === 'F');

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}
const must = (req) => { if (!isOffice(req.user)) throw new HttpError(403, 'Only the Discipline Master, the Second Master or the Head Master does this.'); };
// The term of a day from the school calendar (else January-June is term 1).
async function termOf(schoolId, day) {
  const t = await db('school_terms').where({ school_id: schoolId }).where('opens_on', '<=', day).where('closes_on', '>=', day).first('year', 'term');
  return t || { year: Number(day.slice(0, 4)), term: Number(day.slice(5, 7)) <= 6 ? 1 : 2 };
}
const yearTerm = (b, fallback) => {
  const year = b.year ? Number(b.year) : fallback.year; const term = b.term ? Number(b.term) : fallback.term;
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || ![1, 2].includes(term)) throw new HttpError(400, 'Choose the year and term.');
  return { year, term };
};
async function pupil(schoolId, id) {
  const s = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.id': intOf(id, 'Pupil'), 's.school_id': schoolId })
    .first('s.id', 's.full_name', 's.sex', 's.status', 's.admission_no', 'c.name', 'c.short_name', 'c.stream');
  if (!s) throw new HttpError(404, 'Pupil not found.');
  if (s.status !== 'active') throw new HttpError(400, `${s.full_name} is not active in the school.`);
  return s;
}
async function postFor(schoolId, id) {
  const p = await db('prefect_posts').where({ id: intOf(id, 'Post'), school_id: schoolId }).first();
  if (!p) throw new HttpError(404, 'Post not found.');
  return p;
}

// ---------- Posts ----------
router.get('/meta', requirePage('prefects'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const posts = await db('prefect_posts').where({ school_id: schoolId }).orderBy('active', 'desc').orderBy('sn').orderBy('name');
  const live = await db('prefects').where({ school_id: schoolId }).whereNull('ended_on').groupBy('post_id').select('post_id', db.raw('count(*)::int as n'));
  const years = await db('prefects').where({ school_id: schoolId }).distinct('year').orderBy('year', 'desc');
  res.json({ posts: posts.map((p) => ({ id: p.id, name: p.name, sn: p.sn, seats: p.seats, sex: p.sex, sexLabel: SEX[p.sex], duties: p.duties, active: p.active, holders: live.find((l) => l.post_id === p.id)?.n || 0 })),
    sex: SEX, status: STATUS, office: isOffice(req.user), isHead: req.user.role === 'head', now: await termOf(schoolId, today()), today: today(), years: years.map((y) => y.year) });
});

router.post('/posts', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const name = clean(req.body.name, 80); const seats = Number(req.body.seats || 1); const sex = String(req.body.sex || 'any');
  if (name.length < 3) throw new HttpError(400, 'Write the name of the post (for example Head Prefect).');
  if (!Number.isInteger(seats) || seats < 1 || seats > 60) throw new HttpError(400, 'Seats: from 1 to 60.');
  if (!SEX[sex]) throw new HttpError(400, 'Choose boys, girls or any.');
  const sn = Number.isInteger(Number(req.body.sn)) ? Number(req.body.sn) : 0;
  const [row] = await db('prefect_posts').insert({ school_id: schoolId, name, sn, seats, sex, duties: clean(req.body.duties, 500) || null, created_by: req.user.id }).returning('*')
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, `There is already a post called ${name}.`); throw e; });
  await audit(req, 'prefect.post', `Prefect post added: ${name}`, { schoolId, detail: { postId: row.id } });
  res.status(201).json({ id: row.id });
});

router.put('/posts/:id', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const p = await postFor(schoolId, req.params.id);
  const name = clean(req.body.name ?? p.name, 80); const seats = Number(req.body.seats ?? p.seats); const sex = String(req.body.sex ?? p.sex);
  if (name.length < 3) throw new HttpError(400, 'Write the name of the post.');
  if (!Number.isInteger(seats) || seats < 1 || seats > 60) throw new HttpError(400, 'Seats: from 1 to 60.');
  if (!SEX[sex]) throw new HttpError(400, 'Choose boys, girls or any.');
  const live = Number((await db('prefects').where({ post_id: p.id }).whereNull('ended_on').count('* as n').first()).n);
  if (seats < live) throw new HttpError(409, `${live} pupils hold this post now. End some first, or keep at least ${live} seats.`);
  const active = req.body.active === undefined ? p.active : req.body.active === true;
  if (!active && live) throw new HttpError(409, 'End the prefects of this post before switching it off.');
  await db('prefect_posts').where({ id: p.id }).update({ name, seats, sex, sn: Number.isInteger(Number(req.body.sn)) ? Number(req.body.sn) : p.sn, duties: clean(req.body.duties ?? p.duties, 500) || null, active })
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, `There is already a post called ${name}.`); throw e; });
  await audit(req, 'prefect.post', `Prefect post changed: ${name}${active ? '' : ' (switched off)'}`, { schoolId, detail: { postId: p.id } });
  res.json({ ok: true });
});

// Pupils to choose (search by name or admission number), with their sex for boys / girls posts.
router.get('/pupils', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.query.school);
  const text = clean(req.query.q, 60);
  if (text.length < 2) return res.json({ pupils: [] });
  const rows = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .where((w) => w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`))
    .select('s.id', 's.full_name', 's.admission_no', 's.sex', 'c.name', 'c.short_name', 'c.stream').orderBy('s.full_name').limit(20);
  res.json({ pupils: rows.map((s) => ({ id: s.id, name: s.full_name, admissionNo: s.admission_no, sex: s.sex, className: s.name || s.short_name ? classLabel(s) : '' })) });
});

// ---------- The prefects ----------
async function listOf(req) {
  const schoolId = await schoolOf(req, req.query.school);
  const now = await termOf(schoolId, today());
  const year = req.query.year ? intOf(req.query.year, 'Year') : null; const term = req.query.term ? Number(req.query.term) : null;
  let q = db('prefects as p').join('prefect_posts as po', 'po.id', 'p.post_id').join('students as s', 's.id', 'p.student_id').leftJoin('classes as c', 'c.id', 's.class_id')
    .join('users as u', 'u.id', 'p.appointed_by').leftJoin('prefect_elections as e', 'e.id', 'p.election_id').where('p.school_id', schoolId)
    .select('p.*', db.raw('p.started_on::text as start_t'), db.raw('p.ended_on::text as end_t'), 'po.name as post', 'po.sn', 's.full_name as student', 's.admission_no', 's.sex', 'c.name as c_name', 'c.short_name', 'c.stream',
      'u.full_name as by_name', 'e.title as election');
  if (year) q = q.where('p.year', year); else q = q.whereNull('p.ended_on');
  if (year && term) q = q.where('p.term', term);
  const rows = await q.orderBy('po.sn').orderBy('po.name').orderBy('s.full_name');
  return { schoolId, now, rows: rows.map((r) => ({ id: r.id, postId: r.post_id, post: r.post, studentId: r.student_id, student: r.student, admissionNo: r.admission_no, sex: r.sex,
    className: r.c_name || r.short_name ? classLabel(r) : '', year: r.year, term: r.term, how: r.how, election: r.election, startedOn: r.start_t, endedOn: r.end_t, endReason: r.end_reason, by: r.by_name })) };
}
router.get('/', requirePage('prefects'), async (req, res) => {
  const { rows, now } = await listOf(req);
  res.json({ prefects: rows, now });
});
router.get('/export.xlsx', requirePage('prefects'), async (req, res) => {
  const { rows } = await listOf(req);
  await sendExcel(res, `musabe-prefects-${req.query.year ? `${req.query.year}${req.query.term ? `-term${req.query.term}` : ''}` : 'now'}`, [{ name: 'Prefects', title: req.query.year ? `Prefects ${req.query.year}${req.query.term ? `, term ${req.query.term}` : ''}` : 'Prefects now', columns: [
    { header: 'Post', key: 'post', width: 26 }, { header: 'Pupil', key: 'student', width: 28 }, { header: 'Adm. no', key: 'admissionNo', width: 12 }, { header: 'Class', key: 'className', width: 12 },
    { header: 'Year', key: 'year', type: 'int', width: 8 }, { header: 'Term', key: 'term', type: 'int', width: 6 }, { header: 'How', key: 'how', width: 10 }, { header: 'Election', key: 'election', width: 26 },
    { header: 'From', key: 'startedOn', width: 12 }, { header: 'Ended', key: 'endedOn', width: 12 }, { header: 'Why it ended', key: 'endReason', width: 30 },
  ], rows }]);
});

// Appoint a prefect without an election (e.g. a class monitor), for this term.
router.post('/', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const post = await postFor(schoolId, req.body.postId);
  if (!post.active) throw new HttpError(400, 'This post is switched off.');
  const s = await pupil(schoolId, req.body.studentId);
  if (!sexOk(post, s)) throw new HttpError(400, `${post.name} is for ${SEX[post.sex].toLowerCase()}.`);
  const { year, term } = yearTerm(req.body, await termOf(schoolId, today()));
  const out = await db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`prefects:${post.id}`]);
    const live = Number((await trx('prefects').where({ post_id: post.id }).whereNull('ended_on').count('* as n').first()).n);
    if (live >= post.seats) throw new HttpError(409, `${post.name} has ${post.seats} seat${post.seats > 1 ? 's' : ''} and all are taken. End one first.`);
    const [row] = await trx('prefects').insert({ school_id: schoolId, post_id: post.id, student_id: s.id, year, term, how: 'appointed', started_on: today(), appointed_by: req.user.id }).returning('id')
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, `${s.full_name} already holds this post.`); throw e; });
    await audit(req, 'prefect.appoint', `${s.full_name} appointed ${post.name}`, { schoolId, detail: { prefectId: row.id } }, trx);
    return row.id;
  });
  res.status(201).json({ id: out });
});

router.post('/:id/end', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const p = await db('prefects as p').join('students as s', 's.id', 'p.student_id').join('prefect_posts as po', 'po.id', 'p.post_id')
    .where({ 'p.id': intOf(req.params.id, 'Prefect'), 'p.school_id': schoolId }).first('p.*', db.raw('p.started_on::text as start_t'), 's.full_name', 'po.name as post');
  if (!p) throw new HttpError(404, 'Prefect not found.');
  if (p.ended_on) throw new HttpError(409, 'This post has already ended.');
  const reason = clean(req.body.reason, 200);
  if (reason.length < 3) throw new HttpError(400, 'Write why the post ends (for example: end of the year, left the school, removed for discipline).');
  await db('prefects').where({ id: p.id }).update({ ended_on: today() < p.start_t ? p.start_t : today(), end_reason: reason, ended_by: req.user.id });
  await audit(req, 'prefect.end', `${p.full_name} no longer ${p.post}: ${reason}`, { schoolId, detail: { prefectId: p.id } });
  res.json({ ok: true });
});

// ---------- Elections ----------
const elOut = (e) => ({ id: e.id, title: e.title, year: e.year, term: e.term, heldOn: e.held_t, status: e.status, statusLabel: STATUS[e.status], voters: e.voters, spoilt: e.spoilt, note: e.note,
  createdBy: e.by_name, countedBy: e.counted_name, approvedBy: e.approved_name, approvedAt: e.approved_at });
const elBase = () => db('prefect_elections as e').join('users as u', 'u.id', 'e.created_by').leftJoin('users as k', 'k.id', 'e.counted_by').leftJoin('users as a', 'a.id', 'e.approved_by')
  .select('e.*', db.raw('e.held_on::text as held_t'), 'u.full_name as by_name', 'k.full_name as counted_name', 'a.full_name as approved_name');
async function electionFor(req, id, schoolId) {
  const e = await elBase().where({ 'e.id': intOf(id, 'Election'), 'e.school_id': schoolId }).first();
  if (!e) throw new HttpError(404, 'Election not found.');
  return e;
}
async function candidatesOf(electionId) {
  return db('prefect_candidates as k').join('prefect_posts as po', 'po.id', 'k.post_id').join('students as s', 's.id', 'k.student_id').leftJoin('classes as c', 'c.id', 's.class_id')
    .where('k.election_id', electionId).select('k.*', 'po.name as post', 'po.sn', 'po.seats', 's.full_name as student', 's.admission_no', 's.sex', 'c.name as c_name', 'c.short_name', 'c.stream')
    .orderBy('po.sn').orderBy('po.name').orderBy('s.full_name');
}
// Winners per post: the most votes, as many as the seats. A tie at the last seat is reported.
function results(cands) {
  const posts = new Map();
  for (const k of cands.filter((x) => !x.withdrawn)) { if (!posts.has(k.post_id)) posts.set(k.post_id, { postId: k.post_id, post: k.post, seats: k.seats, list: [] }); posts.get(k.post_id).list.push(k); }
  const out = [];
  for (const p of posts.values()) {
    const sorted = [...p.list].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
    const missing = sorted.filter((k) => k.votes == null).length;
    const cut = sorted[p.seats - 1]?.votes; const next = sorted[p.seats]?.votes;
    const tie = !missing && sorted.length > p.seats && cut != null && cut === next;
    out.push({ ...p, missing, tie, winners: missing || tie ? [] : sorted.slice(0, p.seats).map((k) => k.id) });
  }
  return out;
}
const candOut = (k, winners) => ({ id: k.id, postId: k.post_id, post: k.post, studentId: k.student_id, student: k.student, admissionNo: k.admission_no, sex: k.sex,
  className: k.c_name || k.short_name ? classLabel(k) : '', votes: k.votes, won: k.won || winners.has(k.id), withdrawn: k.withdrawn });

router.get('/elections', requirePage('prefects'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const rows = await elBase().where('e.school_id', schoolId).orderBy('e.held_on', 'desc').orderBy('e.id', 'desc');
  const n = rows.length ? await db('prefect_candidates').whereIn('election_id', rows.map((e) => e.id)).where('withdrawn', false).groupBy('election_id').select('election_id', db.raw('count(*)::int as n')) : [];
  res.json({ elections: rows.map((e) => ({ ...elOut(e), candidates: n.find((x) => x.election_id === e.id)?.n || 0 })) });
});

router.get('/elections/:id', requirePage('prefects'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const e = await electionFor(req, req.params.id, schoolId);
  const cands = await candidatesOf(e.id);
  const r = results(cands);
  const winners = new Set(e.status === 'approved' ? [] : r.flatMap((p) => p.winners));
  res.json({ election: elOut(e), candidates: cands.map((k) => candOut(k, winners)), results: r.map((p) => ({ postId: p.postId, post: p.post, seats: p.seats, missing: p.missing, tie: p.tie })),
    canEdit: isOffice(req.user) && e.status === 'draft', canApprove: req.user.role === 'head' && e.status === 'counted', canCancel: isOffice(req.user) && ['draft', 'counted'].includes(e.status) });
});

router.post('/elections', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const title = clean(req.body.title, 120);
  if (title.length < 3) throw new HttpError(400, 'Write the title (for example Prefect elections 2027).');
  const heldOn = String(req.body.heldOn || '');
  if (!isDate(heldOn) || heldOn < `${Number(today().slice(0, 4)) - 1}-01-01` || heldOn > `${Number(today().slice(0, 4)) + 1}-12-31`) throw new HttpError(400, 'Choose the day of the vote.');
  const { year, term } = yearTerm(req.body, await termOf(schoolId, heldOn));
  const [row] = await db('prefect_elections').insert({ school_id: schoolId, title, year, term, held_on: heldOn, note: clean(req.body.note, 500) || null, created_by: req.user.id }).returning('id');
  await audit(req, 'prefect.election', `Prefect election started: ${title}`, { schoolId, detail: { electionId: row.id } });
  res.status(201).json({ id: row.id });
});

router.post('/elections/:id/candidates', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const e = await electionFor(req, req.params.id, schoolId);
  if (e.status !== 'draft') throw new HttpError(409, 'Candidates can be added only before the votes are counted.');
  const post = await postFor(schoolId, req.body.postId);
  if (!post.active) throw new HttpError(400, 'This post is switched off.');
  const s = await pupil(schoolId, req.body.studentId);
  if (!sexOk(post, s)) throw new HttpError(400, `${post.name} is for ${SEX[post.sex].toLowerCase()}.`);
  const old = await db('prefect_candidates').where({ election_id: e.id, post_id: post.id, student_id: s.id }).first();
  if (old && !old.withdrawn) throw new HttpError(409, `${s.full_name} is already a candidate for ${post.name}.`);
  if (old) await db('prefect_candidates').where({ id: old.id }).update({ withdrawn: false, votes: null });
  else await db('prefect_candidates').insert({ election_id: e.id, post_id: post.id, student_id: s.id, created_by: req.user.id });
  await audit(req, 'prefect.candidate', `${s.full_name}: candidate for ${post.name} (${e.title})`, { schoolId, detail: { electionId: e.id } });
  res.status(201).json({ ok: true });
});

router.post('/elections/:id/candidates/:cid/withdraw', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const e = await electionFor(req, req.params.id, schoolId);
  if (e.status !== 'draft') throw new HttpError(409, 'The votes are counted already.');
  const n = await db('prefect_candidates').where({ id: intOf(req.params.cid, 'Candidate'), election_id: e.id }).update({ withdrawn: true, votes: null });
  if (!n) throw new HttpError(404, 'Candidate not found.');
  await audit(req, 'prefect.candidate', `A candidate withdrew (${e.title})`, { schoolId, detail: { electionId: e.id } });
  res.json({ ok: true });
});

// The votes from the paper count: { voters, spoilt, votes: { candidateId: n } }. "count" sends the results to the Head Master.
router.post('/elections/:id/votes', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const e = await electionFor(req, req.params.id, schoolId);
  if (e.status !== 'draft') throw new HttpError(409, 'The votes are already sent to the Head Master.');
  const cands = (await candidatesOf(e.id)).filter((k) => !k.withdrawn);
  const votes = req.body.votes && typeof req.body.votes === 'object' ? req.body.votes : {};
  const num = (v, what) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, `${what}: write a whole number.`); return n; };
  const voters = num(req.body.voters, 'Voters'); const spoilt = num(req.body.spoilt, 'Spoilt papers');
  for (const k of cands) { const v = num(votes[k.id], `${k.student} (${k.post})`); if (voters != null && v != null && v > voters) throw new HttpError(400, `${k.student} has more votes than voters.`); }
  const send = req.body.count === true;
  if (send) {
    if (!cands.length) throw new HttpError(400, 'Add the candidates first.');
    if (voters == null) throw new HttpError(400, 'Write how many voted.');
    const after = cands.map((k) => ({ ...k, votes: num(votes[k.id]) }));
    const r = results(after);
    const miss = r.find((p) => p.missing); if (miss) throw new HttpError(400, `Write the votes of every candidate for ${miss.post}.`);
    const tie = r.find((p) => p.tie); if (tie) throw new HttpError(409, `A tie for the last seat of ${tie.post}: vote again between them, then write the new numbers.`);
  }
  await db.transaction(async (trx) => {
    for (const k of cands) await trx('prefect_candidates').where({ id: k.id }).update({ votes: num(votes[k.id]) });
    await trx('prefect_elections').where({ id: e.id }).update({ voters, spoilt, ...(send ? { status: 'counted', counted_by: req.user.id, counted_at: trx.fn.now() } : {}) });
    if (send) await audit(req, 'prefect.results', `Prefect election results for the Head Master: ${e.title}`, { schoolId, detail: { electionId: e.id } }, trx);
  });
  res.json({ ok: true, status: send ? 'counted' : 'draft' });
});

// The Head Master approves (winners become prefects) or sends the results back.
router.post('/elections/:id/approve', requirePage('prefects', 'f'), async (req, res) => {
  if (req.user.role !== 'head') throw new HttpError(403, 'Only the Head Master approves election results.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  const e = await electionFor(req, req.params.id, schoolId);
  if (e.status !== 'counted') throw new HttpError(409, 'These results are not waiting for approval.');
  const approve = req.body.approve === true;
  const note = clean(req.body.note, 500);
  if (!approve) {
    if (note.length < 3) throw new HttpError(400, 'Write why the results go back.');
    await db('prefect_elections').where({ id: e.id }).update({ status: 'draft', note: `${e.note ? `${e.note}\n` : ''}Sent back by the Head Master: ${note}`.slice(0, 2000) });
    await audit(req, 'prefect.return', `Prefect election results sent back: ${e.title}`, { schoolId, detail: { electionId: e.id, userId: e.counted_by } });
    return res.json({ ok: true });
  }
  const cands = (await candidatesOf(e.id)).filter((k) => !k.withdrawn);
  const r = results(cands);
  if (r.some((p) => p.missing || p.tie)) throw new HttpError(409, 'The votes are not complete or there is a tie. Send the results back.');
  const won = new Set(r.flatMap((p) => p.winners));
  const posts = [...new Set(r.map((p) => p.postId))];
  await db.transaction(async (trx) => {
    // The prefects these posts had end; the winners start.
    await trx('prefects').whereIn('post_id', posts).whereNull('ended_on').update({ ended_on: db.raw('GREATEST(started_on, ?::date)', [today()]), end_reason: `New election: ${e.title}`.slice(0, 200), ended_by: req.user.id });
    for (const k of cands) {
      if (!won.has(k.id)) continue;
      await trx('prefect_candidates').where({ id: k.id }).update({ won: true });
      await trx('prefects').insert({ school_id: schoolId, post_id: k.post_id, student_id: k.student_id, year: e.year, term: e.term, how: 'elected', election_id: e.id, started_on: today() > e.held_t ? today() : e.held_t, appointed_by: req.user.id });
    }
    await trx('prefect_elections').where({ id: e.id }).update({ status: 'approved', approved_by: req.user.id, approved_at: trx.fn.now(), note: note ? `${e.note ? `${e.note}\n` : ''}${note}` : e.note });
    await audit(req, 'prefect.approve', `Prefects of ${e.title} approved: ${won.size} pupils`, { schoolId, detail: { electionId: e.id } }, trx);
  });
  res.json({ ok: true, prefects: won.size });
});

router.post('/elections/:id/cancel', requirePage('prefects', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const e = await electionFor(req, req.params.id, schoolId);
  if (!['draft', 'counted'].includes(e.status)) throw new HttpError(409, 'This election is finished.');
  const reason = clean(req.body.reason, 500);
  if (reason.length < 3) throw new HttpError(400, 'Write why the election is cancelled.');
  await db('prefect_elections').where({ id: e.id }).update({ status: 'cancelled', note: `${e.note ? `${e.note}\n` : ''}Cancelled: ${reason}`.slice(0, 2000) });
  await audit(req, 'prefect.cancel', `Prefect election cancelled: ${e.title}`, { schoolId, detail: { electionId: e.id } });
  res.json({ ok: true });
});

// Ballot papers (before the vote) or the results (after), to print.
router.get('/elections/:id/print.html', requirePage('prefects'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const e = await electionFor(req, req.params.id, schoolId);
  const cands = (await candidatesOf(e.id)).filter((k) => !k.withdrawn);
  const school = await db('schools').where({ id: schoolId }).first('name');
  const ballot = req.query.ballot === '1';
  const groups = [...cands.reduce((m, k) => m.set(k.post_id, [...(m.get(k.post_id) || []), k]), new Map()).values()];
  const r = new Map(results(cands).map((p) => [p.postId, p]));
  const body = ballot
    ? `<p class="ins">Put a tick (✓) in the box of the candidate you choose. ${groups.some((g) => g[0].seats > 1) ? 'For a post with more seats, tick as many as the seats.' : ''}</p>${groups.map((g) => `<section><h3>${esc(g[0].post)}${g[0].seats > 1 ? ` (choose ${g[0].seats})` : ''}</h3>${g.map((k) => `<div class="b"><span class="box"></span>${esc(k.student)} <span class="c">${esc(k.c_name || k.short_name ? classLabel(k) : '')}</span></div>`).join('')}</section>`).join('')}`
    : `<p>Day of the vote: <b>${esc(dmy(e.held_t))}</b> · Voted: <b>${e.voters ?? '—'}</b> · Spoilt papers: <b>${e.spoilt ?? '—'}</b> · Status: <b>${esc(STATUS[e.status])}</b></p>${groups.map((g) => { const p = r.get(g[0].post_id); const sorted = [...g].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
      return `<h3>${esc(g[0].post)} (${g[0].seats} seat${g[0].seats > 1 ? 's' : ''})</h3><table><thead><tr><th>Candidate</th><th>Class</th><th class="n">Votes</th><th>Result</th></tr></thead><tbody>${sorted.map((k) => `<tr><td>${esc(k.student)}</td><td>${esc(k.c_name || k.short_name ? classLabel(k) : '')}</td><td class="n">${k.votes ?? '—'}</td><td>${k.won || p.winners.includes(k.id) ? '<b>Elected</b>' : ''}</td></tr>`).join('')}</tbody></table>`; }).join('')}
      <div class="sign"><div>Discipline Master / Mistress</div><div>Head Master / Mistress</div><div>Date</div></div>`;
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(e.title)}</title>
<style>body{font:14px/1.5 Arial,sans-serif;color:#000;max-width:760px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px;padding-bottom:6px}header h1{font-size:17px;margin:0}header h2{font-size:15px;margin:2px 0}
h3{font-size:14.5px;margin:16px 0 6px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:4px 8px;text-align:left}th{background:#eee}.n{text-align:right}.ins{border:1px solid #000;padding:6px 10px}
.b{display:flex;align-items:center;gap:10px;margin:6px 0 6px 10px}.box{display:inline-block;width:18px;height:18px;border:1.5px solid #000}.c{color:#333;font-size:12.5px}section{page-break-inside:avoid}
.sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin-top:40px}.sign div{border-top:1px solid #000;padding-top:4px;font-size:12px}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school?.name)}</h1><h2>${esc(e.title)}${ballot ? ': BALLOT PAPER' : ': RESULTS'}</h2><div>Year ${e.year}, term ${e.term}</div></header>${body}</body></html>`);
});

router.termNow = termNow;
module.exports = router;
