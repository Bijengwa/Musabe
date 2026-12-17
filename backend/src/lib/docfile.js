// Summary files of lessons (2026-11-29): only PDF and Word (.docx). The file is checked before it is saved, and it is
// only ever given back as a download (never opened inside the system), so a bad file cannot run in the browser.
//
// What is checked:
// - the real content, not the name: a PDF starts with %PDF-, a .docx is a zip with word/document.xml;
// - size (at most 1.5 MB) and, for .docx, the unpacked size (a tiny "zip bomb" cannot fill the server);
// - PDF: no scripts, auto-open actions, launch actions, embedded files, forms that send data, or passwords;
// - .docx: no macros, no ActiveX or embedded objects, no link to a remote template, no strange file paths.
// This does not make a file safe for sure (no check can), which is why the file is also kept as a download only,
// with the strict headers of every reply of this API.
const zlib = require('zlib');
const crypto = require('crypto');
const { HttpError } = require('./util');

const MAX_BYTES = 1.5 * 1024 * 1024;
const MAX_UNPACKED = 25 * 1024 * 1024;
const MAX_ENTRIES = 400;

const bad = (msg) => new HttpError(400, msg);
const damaged = () => bad('This file is damaged. Open it, save it again, and upload the new file.');

// List the parts of a zip file and unpack the small XML ones we must read. Sizes are really measured while unpacking.
function readZip(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw damaged();
  const count = buffer.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) throw bad('This Word file has too many parts. Save it again as a normal .docx.');
  let ptr = buffer.readUInt32LE(eocd + 16);
  let total = 0;
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (ptr + 46 > buffer.length || buffer.readUInt32LE(ptr) !== 0x02014b50) throw damaged();
    const method = buffer.readUInt16LE(ptr + 10);
    const packed = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28), extraLen = buffer.readUInt16LE(ptr + 30), noteLen = buffer.readUInt16LE(ptr + 32);
    const local = buffer.readUInt32LE(ptr + 42);
    const name = buffer.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    if (packed === 0xffffffff || local === 0xffffffff) throw bad('This Word file is too large to be an ordinary summary.');
    if (/(^|\/)\.\.(\/|$)|^\/|\\|^[a-zA-Z]:/.test(name)) throw bad('This Word file has a strange file path inside. It was not saved.');
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw damaged();
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + packed > buffer.length) throw damaged();
    let size = 0;
    const raw = buffer.subarray(start, start + packed);
    if (method === 0) size = packed;
    else if (method === 8) {
      try { size = zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNPACKED - total + 1 }).length; }
      catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? bad('This Word file is too big when opened.') : damaged(); }
    } else throw damaged();
    total += size;
    if (total > MAX_UNPACKED) throw bad('This Word file is too big when opened.');
    entries.set(name, { method, raw, size });
    ptr += 46 + nameLen + extraLen + noteLen;
  }
  return entries;
}
const textOf = (e) => (e.method === 0 ? e.raw : zlib.inflateRawSync(e.raw, { maxOutputLength: MAX_UNPACKED })).toString('utf8');

function checkPdf(buffer) {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw bad('This is not a real PDF file.');
  if (!buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1').includes('%%EOF')) throw damaged();
  // Names in a PDF may be written with #xx codes to hide them (/J#61vaScript): decode them before looking.
  const text = buffer.toString('latin1').replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const danger = [[/\/JavaScript\b|\/JS\b/, 'a script'], [/\/Launch\b/, 'a launch action'], [/\/OpenAction\b|\/AA\b/, 'an action that runs when it opens'],
    [/\/EmbeddedFile\b|\/Filespec\b/, 'a file inside it'], [/\/RichMedia\b|\/XFA\b|\/3D\b/, 'active content'], [/\/SubmitForm\b|\/ImportData\b/, 'a form that sends data'], [/\/Encrypt\b/, 'a password']];
  for (const [re, what] of danger) if (re.test(text)) throw bad(`This PDF has ${what}. For safety it was not saved. Save the summary again as a plain PDF (File → Print → Save as PDF).`);
}

function checkDocx(buffer) {
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) throw bad('This is not a real Word (.docx) file. Old .doc files are not accepted: save it as .docx.');
  const z = readZip(buffer);
  if (!z.has('[Content_Types].xml') || !z.has('word/document.xml')) throw bad('This is not a real Word (.docx) file.');
  for (const name of z.keys()) {
    const n = name.toLowerCase();
    if (n.includes('vbaproject') || n.endsWith('.bin') && n.startsWith('word/') || n.startsWith('word/activex') || n.startsWith('word/embeddings/') || n.endsWith('.exe') || n.endsWith('.dll') || n.endsWith('.js') || n.endsWith('.vbs') || n.endsWith('.bat') || n.endsWith('.ps1'))
      throw bad('This Word file has macros or embedded objects. For safety it was not saved. Save it again as a normal .docx without macros.');
  }
  const types = textOf(z.get('[Content_Types].xml'));
  if (/macroEnabled|vbaProject/i.test(types)) throw bad('This Word file allows macros. Save it again as a normal .docx (not .docm).');
  for (const [name, e] of z) {
    if (!name.endsWith('.rels')) continue;
    const rels = textOf(e);
    if (/TargetMode="External"[^>]*(attachedTemplate|oleObject|frame|subDocument)|(attachedTemplate|oleObject|frame|subDocument)[^>]*TargetMode="External"/i.test(rels))
      throw bad('This Word file links to something outside (a remote template or object). It was not saved.');
  }
}

// -> { mime, ext, size, sha256 }. Throws a 400 with a plain message.
function checkSummaryFile(buffer, fileName) {
  if (!buffer || !buffer.length) throw bad('Choose the summary file (PDF or Word .docx).');
  if (buffer.length > MAX_BYTES) throw bad('The file is too big. Keep it under 1.5 MB (a summary of one lesson is small).');
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(String(fileName || '')) || [])[1]?.toLowerCase();
  if (ext !== 'pdf' && ext !== 'docx') throw bad('Only PDF or Word (.docx) files are accepted.');
  if (ext === 'pdf') checkPdf(buffer); else checkDocx(buffer);
  return {
    ext, size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    mime: ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
}

// A file name that is safe to show and to give back: letters, numbers, space, dot, dash, underscore.
const safeName = (name, ext) => {
  const base = String(name || 'summary').replace(/\.[a-z0-9]{1,5}$/i, '').normalize('NFKD').replace(/[^\w .-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'summary';
  return `${base}.${ext}`;
};

module.exports = { checkSummaryFile, safeName, MAX_BYTES };
