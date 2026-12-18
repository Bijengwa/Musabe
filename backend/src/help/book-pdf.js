// The guide book as an A4 PDF (2026-12-17): white paper, the reader's name and role on the cover, then the same parts as
// the page (/guide): contents, your work, every page of the role, my account. Built-in fonts only (no files to ship).
const PDFDocument = require('pdfkit');

const GREEN = '#0d4a3d';
const INK = '#13241b';
const MUTED = '#5c6f66';
const LINE = '#d5e4dc';
const SOFT = '#eef6f1';
const F = { body: 'Helvetica', bold: 'Helvetica-Bold', italic: 'Helvetica-Oblique' };

// Letters the built-in fonts cannot draw become plain ones.
const plain = (s) => String(s ?? '')
  .replace(/→/g, '>').replace(/☰/g, '(menu)').replace(/…/g, '...').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '?');

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });

function guidePdf(book, out) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 56, left: 54, right: 54 }, bufferPages: true,
    info: { Title: plain(`Musabe guide book: ${book.roleLabel}`), Author: 'Musabe Schools' } });
  doc.pipe(out);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const room = (h) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

  // Text with **bold** parts (button and menu names).
  const rich = (text, x, opts = {}, size = 10.5, color = INK) => {
    const parts = plain(text).split(/\*\*/);
    doc.fontSize(size).fillColor(color);
    parts.forEach((p, i) => {
      doc.font(i % 2 ? F.bold : (opts.font || F.body));
      const last = i === parts.length - 1;
      if (i === 0) doc.text(p, x, doc.y, { ...opts, continued: !last });
      else doc.text(p, { ...opts, continued: !last });
    });
    if (!parts.length) doc.text('', x, doc.y);
  };

  // ---------- Cover ----------
  doc.rect(0, 0, doc.page.width, 250).fill(GREEN);
  doc.fillColor('#cfe6da').font(F.bold).fontSize(10).text('MUSABE SCHOOLS  ·  GUIDE BOOK', left, 70, { characterSpacing: 1.2 });
  doc.fillColor('#ffffff').font(F.bold).fontSize(32).text(plain(book.roleLabel), left, 96, { width });
  doc.fillColor('#e7f6ef').font(F.body).fontSize(12.5).text(plain(book.intro), left, doc.y + 6, { width: width - 40 });
  doc.y = 290;
  if (book.reader) {
    doc.fillColor(MUTED).font(F.bold).fontSize(9).text('THIS BOOK BELONGS TO', left, doc.y, { characterSpacing: 1 });
    doc.fillColor(INK).font(F.bold).fontSize(20).text(plain(book.reader.name), left, doc.y + 4);
    doc.fillColor(MUTED).font(F.body).fontSize(11).text(plain(`${book.roleLabel}  ·  ${book.reader.school}`), left, doc.y + 2);
  } else {
    doc.fillColor(MUTED).font(F.body).fontSize(11).text(plain(`For every ${book.roleLabel}`), left, doc.y);
  }
  doc.fillColor(MUTED).font(F.body).fontSize(10).text(plain(`${book.scope === 'all' ? 'Head office' : 'In one school'}  ·  ${today()}`), left, doc.y + 8);
  doc.moveDown(1.6);
  doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.8).strokeColor(LINE).stroke();
  doc.moveDown(1);
  rich(book.hello, left, { width }, 11.5);
  doc.moveDown(0.5);
  rich(book.howTo, left, { width }, 10.5, MUTED);
  if (book.todo?.length) {
    doc.moveDown(0.8);
    doc.fillColor('#9a5b00').font(F.bold).fontSize(11).text('To do for your account', left);
    for (const t of book.todo) { doc.moveDown(0.2); rich(`-  ${t}`, left + 8, { width: width - 8 }, 10.5); }
  }

  // ---------- Contents ----------
  doc.moveDown(1.4);
  doc.fillColor(INK).font(F.bold).fontSize(15).text('Contents', left);
  doc.moveDown(0.4);
  let n = 0;
  const toc = [['Your work', ''], ...book.groups.map((g) => [g.group, g.pages.map((p) => `${(n += 1)}. ${p.title}`).join('   ')]), ['My account', `${n + 1}. ${book.always.title}`]];
  toc.forEach(([h, sub], i) => {
    room(34);
    doc.fillColor(GREEN).font(F.bold).fontSize(10.5).text(plain(`${i + 1}.  ${h}`), left, doc.y);
    if (sub) doc.fillColor(MUTED).font(F.body).fontSize(9).text(plain(sub), left + 18, doc.y + 1, { width: width - 18 });
    doc.moveDown(0.35);
  });

  // ---------- Parts ----------
  const heading = (t) => {
    room(70);
    doc.moveDown(0.8);
    doc.fillColor(INK).font(F.bold).fontSize(16).text(plain(t), left, doc.y, { width });
    const y = doc.y + 3;
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1.4).strokeColor(GREEN).stroke();
    doc.y = y + 10;
  };
  const ticks = (title, list) => {
    if (!list.length) return;
    room(40);
    doc.fillColor(INK).font(F.bold).fontSize(11.5).text(plain(title), left, doc.y);
    doc.moveDown(0.3);
    for (const x of list) {
      room(22);
      const y = doc.y;
      doc.roundedRect(left + 2, y + 1.5, 9, 9, 1.5).lineWidth(0.9).strokeColor(MUTED).stroke();
      doc.y = y;
      rich(x, left + 20, { width: width - 20 });
      doc.moveDown(0.25);
    }
    doc.moveDown(0.4);
  };
  const page = (num, p) => {
    room(90);
    const y = doc.y;
    doc.circle(left + 10, y + 8, 10).fill(SOFT);
    doc.fillColor(GREEN).font(F.bold).fontSize(9).text(String(num), left, y + 4, { width: 20, align: 'center' });
    doc.fillColor(INK).font(F.bold).fontSize(12.5).text(plain(p.title + (p.viewOnly ? '   (you can only look)' : '')), left + 28, y + 1, { width: width - 28 });
    doc.moveDown(0.15);
    doc.fillColor(MUTED).font(F.body).fontSize(10).text(plain(p.what), left + 28, doc.y, { width: width - 28 });
    if (p.where) { doc.moveDown(0.2); rich(p.where, left + 28, { width: width - 28 }, 9.5, GREEN); }
    doc.moveDown(0.35);
    p.steps.forEach((s, i) => {
      room(24);
      const sy = doc.y;
      doc.fillColor(MUTED).font(F.bold).fontSize(10).text(`${i + 1}.`, left + 28, sy, { width: 16 });
      doc.y = sy;
      rich(s, left + 46, { width: width - 46 });
      doc.moveDown(0.25);
    });
    if (p.tips?.length) {
      doc.moveDown(0.2);
      const h = p.tips.reduce((t, x) => t + doc.font(F.body).fontSize(9.5).heightOfString(plain(x), { width: width - 52 }) + 4, 12);
      room(h + 6);
      const ty = doc.y;
      doc.roundedRect(left + 28, ty, width - 28, h, 5).fill(SOFT);
      doc.y = ty + 6;
      for (const x of p.tips) { rich(`•  ${x}`, left + 38, { width: width - 52 }, 9.5, '#24362e'); doc.y += 4; }
      doc.y = ty + h;
    }
    doc.moveDown(1);
  };

  // A new page for the work, unless the contents already ran onto a second page (then go on below it).
  if (doc.bufferedPageRange().count > 1) { doc.moveDown(2); room(180); } else doc.addPage();
  heading('Your work');
  ticks('Every day', book.daily);
  ticks('Every week, month or term', book.weekly);
  n = 0;
  for (const g of book.groups) {
    heading(g.group);
    for (const p of g.pages) page((n += 1), p);
  }
  heading('My account');
  page(n + 1, book.always);
  room(40);
  doc.moveDown(0.6);
  doc.fillColor(MUTED).font(F.body).fontSize(9.5).text('Stuck? Ask the School Admin, or the office that does that work. Never share your password or PIN.', left, doc.y, { width });

  // Running footer on every page but the cover.
  const range = doc.bufferedPageRange();
  for (let i = 1; i < range.count; i += 1) {
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing in the margin must not start a new page
    const by = doc.page.height - 36;
    doc.moveTo(left, by - 8).lineTo(left + width, by - 8).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.fillColor(MUTED).font(F.body).fontSize(8)
      .text(plain(`Musabe Schools  ·  Guide book: ${book.roleLabel}${book.reader ? `  ·  ${book.reader.name}` : ''}`), left, by, { width: width - 60, lineBreak: false, height: 10 });
    doc.text(`${i + 1} / ${range.count}`, left + width - 60, by, { width: 60, align: 'right', lineBreak: false, height: 10 });
    doc.page.margins.bottom = keep;
  }
  doc.end();
}

module.exports = { guidePdf };
