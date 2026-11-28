// Map a B-SMART (or any) spreadsheet into Musabe students, guardians and fee payments.
// The column names are matched by a list of aliases. A caller can pass { map: { admissionNo: ['reg no'] } }
// to add or replace aliases. See docs/bsmart-import.md.
const guardians = require('./guardians');

const ALIASES = {
  admissionNo: ['admission no', 'admission no.', 'admission number', 'adm no', 'admno', 'reg no', 'registration no', 'student no', 'student id'],
  firstName: ['first name', 'firstname', 'first'],
  middleName: ['middle name', 'middle name.', 'middlename', 'middle'],
  lastName: ['last name', 'lastname', 'surname'],
  fullName: ['full name', 'student name', 'name', 'jina', 'pupil name'],
  sex: ['sex', 'gender'],
  className: ['class', 'class name', 'darasa', 'form', 'standard'],
  stream: ['stream', 'section', 'stream name'],
  residence: ['residence', 'day/boarding', 'boarding', 'day or boarding'],
  guardianName: ['guardian', 'guardian name', 'parent name', 'parent', 'guardian 1'],
  guardianPhone: ['guardian phone', 'parent phone', 'phone', 'mobile', 'guardian mobile', 'phone number'],
  guardianRelation: ['relationship', 'relation', 'guardian relation'],
  amount: ['amount', 'amount paid', 'paid', 'payment', 'fee paid'],
  paidOn: ['payment date', 'paid on', 'date paid', 'date'],
  method: ['payment method', 'method', 'mode'],
  reference: ['reference', 'receipt no', 'slip', 'transaction', 'transaction no'],
  feeYear: ['fee year', 'year'],
  feeTerm: ['term', 'fee term'],
  feeName: ['fee name', 'fee', 'description', 'particulars'],
};

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

function headerIndex(headers, aliases) {
  const found = {};
  headers.forEach((h, i) => {
    const n = norm(h);
    if (!n) return;
    for (const [field, names] of Object.entries(aliases)) {
      if (found[field] != null) continue;
      if (names.some((a) => n === a || n.replace(/\./g, '') === a)) found[field] = i;
    }
  });
  return found;
}

function cell(row, idx) {
  if (idx == null) return '';
  return String(row[idx] ?? '').trim();
}

function sexOf(v) {
  const t = norm(v);
  if (['m', 'male', 'boy', 'mvulana'].includes(t)) return 'M';
  if (['f', 'female', 'girl', 'msichana'].includes(t)) return 'F';
  return null;
}
function residenceOf(v) {
  const t = norm(v);
  if (!t) return null;
  if (t.startsWith('board')) return 'boarding';
  if (t.startsWith('day')) return 'day';
  return null;
}
function methodOf(v) {
  const t = norm(v);
  if (!t) return 'cash';
  if (t.includes('bank') || t.includes('crdb') || t.includes('nmb')) return 'bank';
  if (t.includes('mobile') || t.includes('m-pesa') || t.includes('mpesa') || t.includes('tigo') || t.includes('airtel')) return 'mobile';
  if (t.includes('cash')) return 'cash';
  return 'cash';
}
function dateOf(v) {
  const t = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
function moneyOf(v) {
  const n = Number(String(v || '').replace(/[, ]/g, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}

function splitName(full) {
  const words = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] || '', middle: '', last: '' };
  return { first: words[0], middle: words.slice(1, -1).join(' '), last: words[words.length - 1] };
}

// rows: [{ cells: string[] }] with the first non-empty row as headers, or { headers, records } already split.
function mapRows(tableRows, map = {}) {
  const aliases = {};
  for (const [k, v] of Object.entries(ALIASES)) aliases[k] = [...(map[k] || []), ...v].map(norm);
  let headerRow = 0;
  let headers = [];
  for (let i = 0; i < Math.min(tableRows.length, 15); i++) {
    const cells = tableRows[i].cells || [];
    const idx = headerIndex(cells, aliases);
    if (idx.admissionNo != null || idx.fullName != null) { headerRow = i; headers = cells; break; }
  }
  const idx = headerIndex(headers, aliases);
  const errors = [];
  if (idx.admissionNo == null && idx.fullName == null) errors.push('Could not find an admission number or a student name column. See docs/bsmart-import.md for the expected columns.');
  const groups = new Map();
  tableRows.slice(headerRow + 1).forEach((r) => {
    const cells = r.cells || [];
    const admissionNo = cell(cells, idx.admissionNo).toUpperCase();
    const full = cell(cells, idx.fullName);
    const split = splitName(full);
    const first = cell(cells, idx.firstName) || split.first;
    const last = cell(cells, idx.lastName) || split.last;
    const middle = cell(cells, idx.middleName) || split.middle;
    const key = admissionNo || `${first}|${last}`.toUpperCase();
    if (!key || key === '|') return;
    if (!groups.has(key)) groups.set(key, { admissionNo, first, middle, last, sex: null, className: '', stream: '', residence: null, guardians: [], payments: [], rows: [] });
    const g = groups.get(key);
    g.rows.push(r.row || headerRow + 1);
    if (!g.sex) g.sex = sexOf(cell(cells, idx.sex));
    if (!g.className) g.className = cell(cells, idx.className);
    if (!g.stream) g.stream = cell(cells, idx.stream);
    if (!g.residence) g.residence = residenceOf(cell(cells, idx.residence));
    const gName = cell(cells, idx.guardianName);
    const gPhone = cell(cells, idx.guardianPhone);
    if (gName || gPhone) {
      const rel = guardians.relationOf(cell(cells, idx.guardianRelation)) || 'guardian';
      const phone = guardians.phoneOf(gPhone).phone;
      if (!g.guardians.some((x) => x.phone && x.phone === phone)) g.guardians.push({ fullName: gName, phone: phone || gPhone, relationship: rel });
    }
    const amount = moneyOf(cell(cells, idx.amount));
    if (amount) g.payments.push({
      amount, paidOn: dateOf(cell(cells, idx.paidOn)), method: methodOf(cell(cells, idx.method)),
      reference: cell(cells, idx.reference).toUpperCase(), year: Number(cell(cells, idx.feeYear)) || null,
      term: cell(cells, idx.feeTerm), feeName: cell(cells, idx.feeName),
    });
  });
  return { headers: headers.filter(Boolean), columns: idx, errors, students: [...groups.values()] };
}

module.exports = { ALIASES, mapRows, sexOf, residenceOf };
