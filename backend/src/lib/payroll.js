// Payroll sums (2026-12-08). Whole shillings only; every percentage is in basis points (1% = 100).
// Order (Tanzania mainland):
//   gross       = basic + all allowances + this month's extra pay
//   NSSF (staff)= nssf_employee% of gross (members only)
//   taxable     = taxable gross - NSSF (staff)          (non-taxable allowances are left out)
//   PAYE        = from the monthly bands, on taxable
//   HESLB       = heslb% of basic (only staff with a student loan)
//   net         = gross - NSSF - PAYE - HESLB - other deductions
// Employer costs (not taken from the pay): NSSF (employer), WCF and SDL, on gross.
const pct = (amount, bp) => Math.round((Number(amount) * Number(bp)) / 10000);

// bands: [{ upTo, bp }] in order; the last has upTo null (no top).
function paye(taxable, bands) {
  let tax = 0; let from = 0;
  for (const b of bands) {
    const top = b.upTo == null ? Infinity : Number(b.upTo);
    if (taxable > from) tax += ((Math.min(taxable, top) - from) * Number(b.bp)) / 10000;
    from = top;
    if (taxable <= top) break;
  }
  return Math.round(tax);
}

function checkBands(bands) {
  if (!Array.isArray(bands) || bands.length < 2 || bands.length > 10) return 'Write between 2 and 10 PAYE bands.';
  let last = 0;
  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i]; const lastBand = i === bands.length - 1;
    if (!Number.isInteger(Number(b.bp)) || b.bp < 0 || b.bp > 6000) return `Band ${i + 1}: the rate must be from 0% to 60%.`;
    if (lastBand) { if (b.upTo != null) return 'The last band has no upper limit.'; }
    else if (!Number.isInteger(Number(b.upTo)) || Number(b.upTo) <= last) return `Band ${i + 1}: each upper limit must be bigger than the one before.`;
    else last = Number(b.upTo);
  }
  return null;
}

// emp: { basic_pay, nssf, heslb }, allowances: [{ name, amount, taxable }], extras: [{ kind, name, amount, taxable }],
// deductions: [{ name, amount }], rates: the settings row.
function computeLine({ emp, allowances = [], extras = [], deductions = [], rates }) {
  const basic = Number(emp.basic_pay);
  const extraPay = extras.filter((x) => x.kind === 'allowance');
  const extraCut = extras.filter((x) => x.kind === 'deduction');
  const pays = [...allowances, ...extraPay];
  const gross = basic + pays.reduce((s, a) => s + Number(a.amount), 0);
  const taxableGross = basic + pays.filter((a) => a.taxable !== false).reduce((s, a) => s + Number(a.amount), 0);
  const nssfEmployee = emp.nssf ? pct(gross, rates.nssf_employee_bp) : 0;
  const taxable = Math.max(0, taxableGross - nssfEmployee);
  const tax = paye(taxable, rates.paye_bands);
  const heslb = emp.heslb ? pct(basic, rates.heslb_bp) : 0;
  const others = [...deductions, ...extraCut].reduce((s, d) => s + Number(d.amount), 0);
  const totalDeductions = nssfEmployee + tax + heslb + others;
  return {
    basic, gross, nssf_employee: nssfEmployee, taxable, paye: tax, heslb, total_deductions: totalDeductions, net: gross - totalDeductions,
    nssf_employer: emp.nssf ? pct(gross, rates.nssf_employer_bp) : 0,
    wcf: pct(gross, rates.wcf_bp),
    sdl: rates.sdl_on ? pct(gross, rates.sdl_bp) : 0,
  };
}

module.exports = { paye, pct, computeLine, checkBands };
