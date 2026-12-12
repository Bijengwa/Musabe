// The lines of a cash book (2026-12-08). A money account's book = the money the system already records for the sources the
// account takes (fee payments, sales, payroll, suppliers, work agreements, requisition money) + the entries typed by hand.
// The lines are read live from those tables, so nothing is copied and nothing can be counted twice.
// Every line has a key (e.g. "fee:12", "entry:5") used by the bank reconciliation to match a statement line.
const db = require('../db');

const TZ = 'Africa/Dar_es_Salaam';
const SOURCES = {
  'fees:cash': 'Fee payments in cash', 'fees:bank': 'Fee payments by bank', 'fees:mobile': 'Fee payments by mobile money',
  'refunds:cash': 'Fee refunds paid in cash', 'refunds:bank': 'Fee refunds paid by bank', 'refunds:mobile': 'Fee refunds paid by mobile money',
  'sales:cash': 'Sales receipts in cash', 'sales:bank': 'Sales receipts by bank / control number', 'sales:mobile': 'Sales receipts by mobile money',
  'payroll:bank': 'Salaries paid by bank', 'payroll:cash': 'Salaries paid in cash', 'payroll:mobile': 'Salaries paid by mobile money',
  suppliers: 'Payments to suppliers', contracts: 'Work agreement instalments', requisitions: 'Requisition money given by the Cashier',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// One knex query per source, all with the same columns: key, day, direction, amount, description, ref, source.
function queries(account) {
  const out = [];
  const src = Array.isArray(account.sources) ? account.sources : [];
  const school = (q, col) => (account.school_id ? q.where(col, account.school_id) : q);
  for (const s of src) {
    const [kind, method] = s.split(':');
    if (kind === 'fees') {
      out.push(school(db('fee_payments as f').where('f.method', method), 'f.school_id').select(db.raw("'fee:' || f.id as key"), db.raw('f.paid_on as day'), db.raw("'in' as direction"),
        db.raw('f.amount::bigint as amount'), db.raw("'Fee: ' || f.student_name || ' (' || f.number || ')' as description"), db.raw('f.reference as ref'), db.raw("'fees' as source")));
    } else if (kind === 'refunds') {
      out.push(school(db('fee_refunds as f').where({ 'f.method': method, 'f.status': 'paid' }), 'f.school_id').select(db.raw("'ref:' || f.id as key"), db.raw('f.paid_on as day'), db.raw("'out' as direction"),
        db.raw('f.amount::bigint as amount'), db.raw("'Fee refund ' || f.number || ': ' || f.student_name as description"), db.raw('f.pay_ref as ref'), db.raw("'refunds' as source")));
    } else if (kind === 'sales') {
      const methods = method === 'bank' ? ['bank', 'control'] : [method];
      out.push(school(db('receipts as r').whereIn('r.method', methods), 'r.school_id').select(db.raw("'sale:' || r.id as key"), db.raw(`(r.sold_at AT TIME ZONE '${TZ}')::date as day`), db.raw("'in' as direction"),
        db.raw('r.total::bigint as amount'), db.raw("'Sale receipt ' || r.number || ': ' || r.student_name as description"), db.raw('r.reference as ref'), db.raw("'sales' as source")));
    } else if (kind === 'payroll') {
      out.push(db('payroll_runs as p').join('payroll_lines as l', 'l.run_id', 'p.id').where('p.status', 'paid').whereRaw("l.employee->>'method' = ?", [method])
        .groupBy('p.id').select(db.raw(`'payroll:' || p.id || ':${method}' as key`), db.raw('p.paid_on as day'), db.raw("'out' as direction"), db.raw('sum(l.net)::bigint as amount'),
          db.raw(`'Salaries ' || (ARRAY['${MONTHS.join("','")}'])[p.month] || ' ' || p.year as description`), db.raw('p.pay_ref as ref'), db.raw("'payroll' as source")));
    } else if (kind === 'suppliers') {
      out.push(db('supplier_payments as x').join('suppliers as s', 's.id', 'x.supplier_id').select(db.raw("'sup:' || x.id as key"), db.raw('x.paid_on as day'), db.raw("'out' as direction"),
        db.raw('x.amount::bigint as amount'), db.raw("'Supplier: ' || s.name as description"), db.raw('x.ref as ref'), db.raw("'suppliers' as source")));
    } else if (kind === 'contracts') {
      out.push(db('contract_payments as x').join('contracts as c', 'c.id', 'x.contract_id').select(db.raw("'con:' || x.id as key"), db.raw('x.paid_on as day'), db.raw("'out' as direction"),
        db.raw('x.amount::bigint as amount'), db.raw("'Work agreement ' || c.number || ': ' || c.contractor as description"), db.raw('x.ref as ref'), db.raw("'contracts' as source")));
    } else if (kind === 'requisitions') {
      out.push(db('payment_requests as x').where('x.status', 'paid').whereNotNull('x.paid_at').select(db.raw("'prq:' || x.id as key"), db.raw(`(x.paid_at AT TIME ZONE '${TZ}')::date as day`), db.raw("'out' as direction"),
        db.raw('x.amount::bigint as amount'), db.raw("'Requisition ' || coalesce(x.number, x.id::text) || ': ' || x.purpose as description"), db.raw('NULL::text as ref'), db.raw("'requisitions' as source")));
    }
  }
  out.push(db('cashbook_entries as e').where('e.account_id', account.id).select(db.raw("'entry:' || e.id as key"), db.raw('e.day as day'), db.raw('e.direction as direction'), db.raw('e.amount::bigint as amount'),
    db.raw("e.category || ': ' || e.description as description"), db.raw('e.ref as ref'), db.raw("'entry' as source")));
  return out;
}

// All lines of the account between two days (inclusive), from the account's opening day.
function linesQuery(account, from, to) {
  const [first, ...rest] = queries(account);
  const all = rest.length ? first.unionAll(rest, true) : first;
  return db.from(all.as('b')).where('b.day', '>=', account.opening_on_t || account.opening_on).modify((q) => { if (from) q.where('b.day', '>=', from); if (to) q.where('b.day', '<=', to); });
}

async function balanceBefore(account, day) {
  const r = await db.from(linesQuery(account, null, null).as('x')).where('x.day', '<', day)
    .select(db.raw("coalesce(sum(CASE WHEN x.direction = 'in' THEN x.amount ELSE -x.amount END), 0)::bigint as b")).first();
  return Number(account.opening_balance) + Number(r.b);
}

async function lines(account, from, to) {
  const rows = await linesQuery(account, from, to).select('b.*', db.raw('b.day::text as day_t')).orderBy('b.day').orderBy('b.direction').orderBy('b.key');
  return rows.map((r) => ({ key: r.key, day: r.day_t, direction: r.direction, amount: Number(r.amount), description: r.description, ref: r.ref, source: r.source }));
}

module.exports = { SOURCES, lines, balanceBefore, linesQuery, TZ };
