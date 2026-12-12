// Suggestions ("Toa maoni"): what people want done in an app.
// Anyone signed in can send one (staff here, parents at POST /api/parent/feedback).
// Only the Super Admin (the feedback page) can list them, change the status, and download the PDF.
const express = require('express');
const PDFDocument = require('pdfkit');
const db = require('../db');
const { HttpError } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { publish } = require('../realtime');

const router = express.Router();
router.use(requireAuth);

const APPS = { 'staff-web': 'Staff website', parents: 'Parents app', 'staff-mobile': 'Staff phone' };
const CATEGORIES = { feature: 'New feature', change: 'Change', bug: 'Bug' };
const PRIORITIES = { low: 'Low', normal: 'Normal', high: 'High' };
const STATUSES = { new: 'New', planned: 'Planned', in_progress: 'In progress', done: 'Done', rejected: 'Rejected' };
const STAFF_APPS = ['staff-web', 'staff-mobile'];

const roleLabel = (role) => (role === 'parent' ? 'Parent' : (ROLES[role]?.label || role));
const say = (lang, sw, en) => (lang === 'sw' ? sw : en);
const cleanLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBody = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

function readInput(body, lang, apps) {
  const title = cleanLine(body?.title, 160);
  const text = cleanBody(body?.description ?? body?.body, 4000);
  if (title.length < 3) throw new HttpError(400, say(lang, 'Andika kichwa kifupi (angalau herufi 3).', 'Write a short title (at least 3 letters).'));
  if (text.length < 8) throw new HttpError(400, say(lang, 'Andika maelezo ya kinachopaswa kufanywa.', 'Write what should be done.'));
  const category = cleanLine(body?.category, 20);
  const priority = cleanLine(body?.priority, 20);
  if (category && !CATEGORIES[category]) throw new HttpError(400, say(lang, 'Aina si sahihi. Chagua kipengele kipya, mabadiliko au hitilafu.', 'Unknown category. Choose new feature, change or bug.'));
  if (priority && !PRIORITIES[priority]) throw new HttpError(400, say(lang, 'Kipaumbele si sahihi.', 'Unknown priority. Choose low, normal or high.'));
  let app = null;
  if (apps) {
    app = cleanLine(body?.app, 20);
    if (!apps.includes(app)) throw new HttpError(400, 'Choose the app this suggestion is about.');
  }
  return { title, body: text, category: category || null, priority: priority || null, app, screen: cleanLine(body?.screen, 160) || null };
}

async function insertRow(fields) {
  const [row] = await db('feedback').insert(fields).returning('id');
  const id = row?.id ?? row;
  publish({ topics: ['feedback'], schoolId: fields.school_id, userIds: [fields.user_id] });
  return id;
}

async function createForStaff(req) {
  const input = readInput(req.body, 'en', STAFF_APPS);
  return insertRow({
    title: input.title, body: input.body, category: input.category, priority: input.priority, status: 'new',
    app: input.app, screen: input.screen, submitter_role: req.user.role,
    submitter_name: cleanLine(req.user.full_name || req.user.username, 160),
    user_id: req.user.id, parent_id: null, school_id: req.user.school_id || null,
  });
}

// The parent's school when there is one: the only school of their children, or the school they picked
// (and that school must be one a child of theirs attends).
async function schoolForParent(parent, asked, lang) {
  const rows = await db('student_guardians as g').join('students as s', 's.id', 'g.student_id').join('schools as sc', 'sc.id', 's.school_id')
    .where('g.phone', parent.phone).groupBy('sc.id', 'sc.name', 'sc.short_name').select('sc.id', 'sc.name', 'sc.short_name');
  const raw = asked === undefined || asked === null ? '' : String(asked).trim();
  if (raw !== '') {
    const id = Number(raw);
    const hit = rows.find((r) => r.id === id);
    if (!hit) throw new HttpError(400, say(lang, 'Chagua shule ambayo mtoto wako anasoma.', 'Choose a school your child attends.'));
    return hit;
  }
  return rows.length === 1 ? rows[0] : null;
}

async function createForParent(req) {
  const lang = String(req.get('x-lang') || '').toLowerCase().startsWith('en') ? 'en' : (req.parent.locale === 'en' ? 'en' : 'sw');
  const input = readInput(req.body, lang, null);
  const school = await schoolForParent(req.parent, req.body?.schoolId, lang);
  const name = cleanLine(req.parent.full_name, 160) || `Parent ${req.parent.phone}`;
  return insertRow({
    title: input.title, body: input.body, category: input.category, priority: input.priority, status: 'new',
    app: 'parents', screen: input.screen, submitter_role: 'parent', submitter_name: name,
    user_id: null, parent_id: req.parent.id, school_id: school?.id || null,
  });
}

function baseQuery() {
  return db('feedback as f').leftJoin('schools as sc', 'sc.id', 'f.school_id')
    .select('f.id', 'f.title', 'f.body', 'f.category', 'f.priority', 'f.status', 'f.app', 'f.screen',
      'f.submitter_role', 'f.submitter_name', 'f.school_id', 'f.created_at', 'f.updated_at',
      'sc.short_name as school_short', 'sc.name as school_name');
}

function applyFilters(q, query) {
  const role = cleanLine(query.role, 30);
  const app = cleanLine(query.app, 20);
  const status = cleanLine(query.status, 20);
  const from = cleanLine(query.from, 10);
  const to = cleanLine(query.to, 10);
  if (role) {
    if (role !== 'parent' && !ROLES[role]) throw new HttpError(400, 'Unknown role.');
    q.where('f.submitter_role', role);
  }
  if (app) {
    if (!APPS[app]) throw new HttpError(400, 'Unknown app.');
    q.where('f.app', app);
  }
  if (status) {
    if (!STATUSES[status]) throw new HttpError(400, 'Unknown status.');
    q.where('f.status', status);
  }
  if (from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new HttpError(400, 'From must be a date.');
    q.whereRaw("f.created_at >= (?::date AT TIME ZONE 'Africa/Dar_es_Salaam')", [from]);
  }
  if (to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, 'To must be a date.');
    q.whereRaw("f.created_at < ((?::date + interval '1 day') AT TIME ZONE 'Africa/Dar_es_Salaam')", [to]);
  }
  return q;
}

function out(r) {
  return {
    id: r.id, title: r.title, description: r.body,
    category: r.category, categoryLabel: CATEGORIES[r.category] || null,
    priority: r.priority, priorityLabel: PRIORITIES[r.priority] || null,
    status: r.status, statusLabel: STATUSES[r.status] || r.status,
    app: r.app, appLabel: APPS[r.app] || r.app, screen: r.screen,
    role: r.submitter_role, roleLabel: roleLabel(r.submitter_role), submitter: r.submitter_name,
    school: r.school_id ? { id: r.school_id, name: r.school_name, shortName: r.school_short } : null,
    at: r.created_at, updatedAt: r.updated_at,
  };
}

function fileName(query) {
  const role = cleanLine(query.role, 30);
  return `musabe-suggestions${role && /^[a-z]+$/.test(role) ? `-${role}` : ''}.pdf`;
}

const shown = (v) => (v ? String(v) : 'None');
const when = (iso) => new Date(iso).toLocaleString('en-GB', {
  timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function filterLine(query) {
  const role = cleanLine(query.role, 30);
  const app = cleanLine(query.app, 20);
  const status = cleanLine(query.status, 20);
  return [
    `Role: ${role ? roleLabel(role) : 'All roles'}`,
    `App: ${app ? (APPS[app] || app) : 'All apps'}`,
    `Status: ${status ? (STATUSES[status] || status) : 'All statuses'}`,
    `From: ${cleanLine(query.from, 10) || 'any'}`,
    `To: ${cleanLine(query.to, 10) || 'any'}`,
  ].join('    ');
}

function groupByRole(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.submitter_role)) map.set(r.submitter_role, []);
    map.get(r.submitter_role).push(r);
  }
  return [...map.entries()].sort((a, b) => roleLabel(a[0]).localeCompare(roleLabel(b[0]), 'en'));
}

// The built-in PDF fonts (no extra files). Letters outside WinAnsi are replaced so a name or a note cannot break the download.
function pdfFonts() {
  return { body: 'Helvetica', bold: 'Helvetica-Bold' };
}
function pdfText(s) {
  return String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '?');
}

function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function room(doc, h) {
  if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

function drawBanner(doc, meta, fonts) {
  const w = doc.page.width;
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  doc.save();
  doc.rect(0, 0, w, 78).fill('#0d4a3d');
  doc.fillColor('#ffffff').font(fonts.bold).fontSize(16)
    .text(pdfText('Musabe Schools'), left, 18, { width, lineBreak: false });
  doc.font(fonts.body).fontSize(11).fillColor('#e7f6ef')
    .text(pdfText('Suggestions   ·   Maoni'), left, 40, { width, lineBreak: false });
  doc.font(fonts.body).fontSize(8).fillColor('#c5e0d4')
    .text(pdfText(meta.generated), left, 58, { width, lineBreak: false });
  doc.restore();
  doc.fillColor('#24362e').font(fonts.body).fontSize(9).text(pdfText(meta.filters), left, 92, { width });
  doc.moveDown(0.25);
  doc.fillColor('#0d4a3d').font(fonts.bold).fontSize(9).text(pdfText(meta.countLine), left, doc.y, { width });
  doc.moveDown(0.7);
  doc.x = left;
  doc.fillColor('#13241b');
}

function drawRunningHeader(doc, fonts) {
  const y = doc.y;
  const w = doc.page.width;
  const left = doc.page.margins.left;
  doc.save();
  doc.font(fonts.body).fontSize(8).fillColor('#0d4a3d')
    .text(pdfText('Musabe Schools   ·   Suggestions'), left, 22, { width: w - left - 120, lineBreak: false });
  doc.fillColor('#5c6f66').text('Maoni', w - doc.page.margins.right - 52, 22, { width: 52, align: 'right', lineBreak: false });
  doc.moveTo(left, 38).lineTo(w - doc.page.margins.right, 38).lineWidth(0.6).strokeColor('#d5e4dc').stroke();
  doc.restore();
  doc.y = Math.max(y, doc.page.margins.top);
  doc.x = left;
  doc.fillColor('#13241b');
}

function drawGroup(doc, label, count, fonts) {
  room(doc, 36);
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const y = doc.y;
  doc.save();
  doc.roundedRect(left, y, width, 22, 3).fill('#e7f3ec');
  doc.fillColor('#0d4a3d').font(fonts.bold).fontSize(10)
    .text(pdfText(`${label}    (${count})`), left + 10, y + 6, { width: width - 20, height: 12, lineBreak: false });
  doc.restore();
  doc.y = y + 30;
  doc.x = left;
  doc.fillColor('#13241b');
}

function drawField(doc, label, value, fonts) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const y = doc.y;
  doc.font(fonts.bold).fontSize(8).fillColor('#5c6f66')
    .text(pdfText(label), left, y, { width: 78, lineBreak: false });
  doc.font(fonts.body).fontSize(10).fillColor('#13241b')
    .text(pdfText(shown(value)), left + 84, y - 1, { width: width - 84 });
  if (doc.y < y + 13) doc.y = y + 13;
  doc.y += 1;
}

function drawItem(doc, n, row, fonts) {
  room(doc, 150);
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const title = `${n}.  ${row.title}`;
  doc.font(fonts.bold).fontSize(12).fillColor('#13241b')
    .text(pdfText(title), left, doc.y, { width });
  doc.moveDown(0.2);
  drawField(doc, 'Status', STATUSES[row.status] || row.status, fonts);
  drawField(doc, 'Role', roleLabel(row.submitter_role), fonts);
  drawField(doc, 'Submitter', row.submitter_name, fonts);
  drawField(doc, 'School', row.school_short || row.school_name, fonts);
  drawField(doc, 'App', APPS[row.app] || row.app, fonts);
  drawField(doc, 'Screen', row.screen, fonts);
  drawField(doc, 'Date', when(row.created_at), fonts);
  drawField(doc, 'Category', CATEGORIES[row.category], fonts);
  drawField(doc, 'Priority', PRIORITIES[row.priority], fonts);
  doc.moveDown(0.25);
  doc.font(fonts.bold).fontSize(8).fillColor('#5c6f66').text('Description', left, doc.y, { width });
  doc.font(fonts.body).fontSize(10).fillColor('#13241b')
    .text(pdfText(row.body || 'None'), left, doc.y + 1, { width, lineGap: 2 });
  const lineY = doc.y + 6;
  if (lineY < doc.page.height - doc.page.margins.bottom) {
    doc.moveTo(left, lineY).lineTo(left + width, lineY).strokeColor('#e3ebe6').lineWidth(0.6).stroke();
    doc.y = lineY + 12;
  } else {
    doc.y = lineY;
  }
  doc.x = left;
}

function pdfBuffer(rows, query, truncated = false) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 56, bottom: 52, left: 48, right: 48 },
      bufferPages: true,
      compress: false,
      info: { Title: 'Musabe suggestions', Author: 'Musabe Schools' },
    });
    const fonts = pdfFonts();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    let headerGuard = false;
    doc.on('pageAdded', () => {
      if (headerGuard) return;
      headerGuard = true;
      drawRunningHeader(doc, fonts);
      headerGuard = false;
    });
    const generated = `Downloaded ${new Date().toLocaleString('en-GB', {
      timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    })} (East Africa)`;
    const countLine = rows.length
      ? (truncated
        ? `The newest ${rows.length} suggestions only (more match these filters), grouped by role and numbered`
        : `${rows.length} suggestion${rows.length === 1 ? '' : 's'}, grouped by role and numbered`)
      : 'No suggestions match these filters.';
    drawBanner(doc, { generated, filters: filterLine(query), countLine }, fonts);
    if (!rows.length) {
      doc.font(fonts.body).fontSize(11).fillColor('#24362e')
        .text('Nothing to print. Change the filters and download again.', doc.page.margins.left, doc.y, { width: contentWidth(doc) });
    } else {
      let n = 0;
      for (const [role, items] of groupByRole(rows)) {
        drawGroup(doc, roleLabel(role), items.length, fonts);
        for (const item of items) drawItem(doc, ++n, item, fonts);
      }
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // The number sits in the bottom margin. A normal margin would push it onto a new page.
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font(fonts.body).fontSize(8).fillColor('#5c6f66')
        .text(`Page ${i - range.start + 1} of ${range.count}`, 48, doc.page.height - 28, {
          width: doc.page.width - 96, align: 'center', lineBreak: false, height: 12,
        });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

router.post('/', async (req, res) => {
  const id = await createForStaff(req);
  res.json({ ok: true, id });
});

router.get('/export.pdf', requirePage('feedback'), async (req, res) => {
  // The same newest 1,000 that the Suggestions page shows, then printed oldest first.
  const newest = await applyFilters(baseQuery(), req.query).orderBy('f.created_at', 'desc').orderBy('f.id', 'desc').limit(1001);
  const truncated = newest.length > 1000;
  const rows = newest.slice(0, 1000).reverse();
  const buf = await pdfBuffer(rows, req.query, truncated);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${fileName(req.query)}"`,
    'Content-Length': String(buf.length),
  });
  res.end(buf);
});

router.get('/', requirePage('feedback'), async (req, res) => {
  const rows = await applyFilters(baseQuery(), req.query).orderBy('f.created_at', 'desc').limit(1001);
  const truncated = rows.length > 1000;
  res.json({ items: rows.slice(0, 1000).map(out), truncated });
});

router.patch('/:id', requirePage('feedback', 'f'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'Not found.');
  const status = cleanLine(req.body?.status, 20);
  if (!STATUSES[status]) throw new HttpError(400, 'Choose a status: new, planned, in progress, done or rejected.');
  const n = await db('feedback').where({ id }).update({ status, updated_at: db.fn.now(), updated_by: req.user.id });
  if (!n) throw new HttpError(404, 'Not found.');
  const row = await baseQuery().where('f.id', id).first();
  publish({ topics: ['feedback'], schoolId: row.school_id, userIds: [req.user.id] });
  res.json(out(row));
});

module.exports = router;
module.exports.createForParent = createForParent;
