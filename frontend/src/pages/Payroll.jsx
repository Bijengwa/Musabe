// Payroll (2026-12-08). The Accountant's work only: staff pay records, the month's payroll, approval and payment.
// Others with the page (Director, Finance Manager, Manager, HR, Super Admin) look. Server: routes/payroll.js.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useLive } from '../live';
import { useSchools } from '../layout/scope';
import { Btn, DetailSkeleton, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, tsh, useToast } from '../components/ui';
import { todayStr } from '../components/common';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TONE = { draft: 'warn', checked: 'info', approved: 'info', paid: 'ok' };
const money = (n) => `TSh ${tsh(n)}`;
const onlyDigits = (v) => String(v).replace(/[^\d]/g, '');
const withCommas = (v) => { const d = onlyDigits(v); return d ? Number(d).toLocaleString('en-GB') : ''; };

export default function Payroll() {
  return <Routes><Route index element={<PayrollHome />} /><Route path="run/:id" element={<RunPage />} /></Routes>;
}

function PayrollHome() {
  const [tab, setTab] = useState('runs');
  return (
    <>
      <PageHead title="Payroll" sub="Salaries of all staff: pay records, the monthly payroll with PAYE, NSSF, WCF, SDL and HESLB, payslips and the bank list." />
      <Tabs tabs={[['runs', 'Monthly payroll'], ['staff', 'Staff pay'], ['rates', 'Rates']]} value={tab} onChange={setTab} label="Payroll sections" />
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} style={{ marginTop: 16 }}>
        {tab === 'runs' ? <Runs /> : tab === 'staff' ? <StaffPay /> : <Rates />}
      </div>
    </>
  );
}

// ---------- Monthly payroll ----------
function Runs() {
  const [d, setD] = useState(null); const [error, setError] = useState('');
  const [making, setMaking] = useState(false);
  const load = useCallback(() => api.get('/payroll/runs').then(setD).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useLive(['payroll'], load);
  const last = d?.runs[0];
  return (
    <>
      <ErrorNote error={error} />
      {last && <div className="kpis">
        <Kpi tone="hi" label={`Net pay, ${last.label}`} value={money(last.net)} sub={`${last.people} people`} />
        <Kpi label="PAYE to TRA" value={money(last.paye)} />
        <Kpi label="NSSF (staff + employer)" value={money(last.nssf)} />
        <Kpi tone={last.status === 'paid' ? 'ok' : 'warn'} label="Status" value={last.statusLabel} />
      </div>}
      <Panel title="Months" right={d?.canPrepare && <button className="btn p" onClick={() => setMaking(true)}><Icon name="plus" />Prepare a month</button>} flush>
        {!d ? <Loading rows={5} columns={6} /> : !d.runs.length ? (
          <Empty title="No payroll yet" steps={d.canPrepare ? ['Add every staff member in Staff pay (basic pay, allowances, loans, bank).', 'Check the Rates.', 'Prepare the month, check it, approve it, then record that it was paid.'] : undefined}>
            {d.canPrepare ? 'Start with Staff pay.' : 'The Accountant prepares the payroll each month.'}
          </Empty>
        ) : (
          <div className="tw"><table>
            <thead><tr><th>Month</th><th>People</th><th className="n">Gross</th><th className="n">Net pay</th><th className="n">Employer cost</th><th>Status</th><th /></tr></thead>
            <tbody>{d.runs.map((r) => (
              <tr key={r.id}>
                <td><Link to={`run/${r.id}`} className="fw5">{r.label}</Link></td><td>{r.people}</td>
                <td className="n">{tsh(r.gross)}</td><td className="n fw5">{tsh(r.net)}</td><td className="n">{tsh(r.employerCost)}</td>
                <td><span className={`pill ${TONE[r.status]}`}>{r.statusLabel}</span>{r.paidOn && <div className="small muted">Paid {r.paidOn}</div>}</td>
                <td><Link className="btn sm" to={`run/${r.id}`}>Open</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>
      {making && <NewRun onClose={() => setMaking(false)} done={load} />}
    </>
  );
}

function NewRun({ onClose, done }) {
  const now = new Date(); const [year, setYear] = useState(now.getFullYear()); const [month, setMonth] = useState(now.getMonth() + 1);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast(); const navigate = useNavigate();
  const go = async () => {
    setBusy(true); setError('');
    try { const r = await api.post('/payroll/runs', { year, month }); toast(`Payroll of ${MONTHS[month - 1]} ${year} prepared`); onClose(); navigate(`/payroll/run/${r.id}`); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Prepare a month" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={go}>Prepare</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <div className="fg">
          <label>Month<select value={month} onChange={(e) => setMonth(Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
          <label>Year<input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} /></label>
        </div>
        <p className="muted small">Everyone active in Staff pay is put on it, with their allowances, loans and advances. You can add this month's overtime or fines after.</p>
      </div>
    </Modal>
  );
}

function RunPage() {
  const { id } = useParams();
  const [d, setD] = useState(null); const [error, setError] = useState('');
  const [extras, setExtras] = useState(null); const [paying, setPaying] = useState(false);
  const [q, setQ] = useState('');
  const toast = useToast();
  const load = useCallback(() => api.get(`/payroll/runs/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useLive(['payroll'], load);
  const act = async (what, body, msg) => { try { await api.post(`/payroll/runs/${id}/${what}`, body); toast(msg); load(); } catch (e) { toast(e.message); } };
  if (error) return <><PageHead title="Payroll" /><ErrorNote error={error} /></>;
  if (!d) return <DetailSkeleton />;
  const { run, totals } = d;
  const lines = d.lines.filter((l) => !q || `${l.employee.name} ${l.employee.no} ${l.employee.school}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title={`Payroll, ${run.label}`} sub={<span><Link to="/payroll">Payroll</Link> · <span className={`pill ${TONE[run.status]}`}>{run.statusLabel}</span></span>}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <ExcelButton href={`/api/payroll/runs/${id}/payroll.xlsx`} label="Payroll Excel" />
          <ExcelButton href={`/api/payroll/runs/${id}/bank.xlsx`} label="Bank list" />
          <a className="btn" href={`/api/payroll/runs/${id}/payslips.html`} target="_blank" rel="noreferrer"><Icon name="file" />All payslips</a>
          {run.can.refresh && <button className="btn" onClick={() => act('refresh', {}, 'Updated from the pay records')}><Icon name="swap" />Update from pay records</button>}
          {run.can.approve && <button className="btn p" onClick={() => { if (window.confirm(`Approve the payroll of ${run.label}? After this it cannot change.`)) act('approve', {}, 'Payroll approved'); }}><Icon name="check" />Approve</button>}
          {run.can.pay && <button className="btn p" onClick={() => setPaying(true)}><Icon name="check" />Record payment</button>}
        </div>
      </PageHead>
      {run.note && <p className="err" role="alert">Sent back: {run.note}</p>}
      {d.problems.map((p) => <p key={p} className="err" role="alert">{p}</p>)}
      <div className="kpis">
        <Kpi tone="hi" label="Net pay to staff" value={money(totals.net)} sub={`${d.lines.length} people`} />
        <Kpi label="Gross pay" value={money(totals.gross)} />
        <Kpi label="PAYE + SDL to TRA" value={money(totals.paye + totals.sdl)} sub="By the 7th of next month" />
        <Kpi label="NSSF + WCF" value={money(totals.nssfEmployee + totals.nssfEmployer + totals.wcf)} />
      </div>
      <Panel flush title="Staff on this payroll" right={<input type="search" placeholder="Find a name" aria-label="Find a name" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />}>
        <div className="tw"><table>
          <thead><tr><th>Name</th><th>School</th><th className="n">Basic</th><th className="n">Gross</th><th className="n">NSSF</th><th className="n">PAYE</th><th className="n">HESLB</th><th className="n">Other</th><th className="n">Net pay</th><th /></tr></thead>
          <tbody>{lines.map((l) => {
            const other = l.totalDeductions - l.nssfEmployee - l.paye - l.heslb;
            return (
              <tr key={l.id}>
                <td><b className="fw5">{l.employee.name}</b><div className="small muted">{l.employee.no} · {l.employee.title}</div>{l.extras.length > 0 && <div className="small">{l.extras.map((x) => `${x.name} ${x.kind === 'deduction' ? '−' : '+'}${tsh(x.amount)}`).join(', ')}</div>}</td>
                <td>{l.employee.school}</td><td className="n">{tsh(l.basic)}</td><td className="n">{tsh(l.gross)}</td><td className="n">{tsh(l.nssfEmployee)}</td><td className="n">{tsh(l.paye)}</td>
                <td className="n">{tsh(l.heslb)}</td><td className="n">{tsh(other)}</td><td className="n fw5" style={l.net < 0 ? { color: 'var(--bad)' } : undefined}>{tsh(l.net)}</td>
                <td><div className="row nowrap">
                  <a className="btn sm" href={`/api/payroll/runs/${id}/payslips.html?line=${l.id}`} target="_blank" rel="noreferrer">Payslip</a>
                  {run.can.refresh && <button className="btn sm" onClick={() => setExtras(l)}>This month</button>}
                </div></td>
              </tr>
            );
          })}</tbody>
          <tfoot><tr><td colSpan={2}><b>Total</b></td><td className="n">{tsh(totals.basic)}</td><td className="n">{tsh(totals.gross)}</td><td className="n">{tsh(totals.nssfEmployee)}</td><td className="n">{tsh(totals.paye)}</td><td className="n">{tsh(totals.heslb)}</td><td className="n">{tsh(totals.totalDeductions - totals.nssfEmployee - totals.paye - totals.heslb)}</td><td className="n fw5">{tsh(totals.net)}</td><td /></tr></tfoot>
        </table></div>
      </Panel>
      <Panel title="Steps">
        <div className="list">
          <div className="li"><Icon name="pen" /><div className="grow"><b className="fw5">Prepared by {run.preparedBy}</b></div></div>
          <div className="li"><Icon name="check" /><div className="grow"><b className="fw5">{run.approvedBy ? `Approved by ${run.approvedBy}` : 'Not approved yet'}</b></div></div>
          <div className="li"><Icon name="receipt" /><div className="grow"><b className="fw5">{run.paidOn ? `Paid on ${run.paidOn} by ${run.paidBy}` : 'Not paid yet'}</b>{run.payRef && <span>Reference: {run.payRef}</span>}</div></div>
        </div>
        <p className="muted small">Rates used: NSSF {d.rates.nssfEmployee}% staff + {d.rates.nssfEmployer}% employer, WCF {d.rates.wcf}%, SDL {d.rates.sdlOn ? `${d.rates.sdl}%` : 'off'}, HESLB {d.rates.heslb}% of basic. PAYE on pay after NSSF.</p>
      </Panel>
      {extras && <ExtrasForm runId={id} line={extras} onClose={() => setExtras(null)} done={load} />}
      {paying && <PayForm run={run} onClose={() => setPaying(false)} done={load} />}
    </>
  );
}

function ExtrasForm({ runId, line, onClose, done }) {
  const [rows, setRows] = useState(line.extras.length ? line.extras.map((x) => ({ ...x, amount: withCommas(x.amount) })) : [{ kind: 'allowance', name: '', amount: '', taxable: true }]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.put(`/payroll/runs/${runId}/lines/${line.id}/extras`, { extras: rows.filter((r) => r.name.trim() || r.amount).map((r) => ({ ...r, amount: onlyDigits(r.amount) })) });
      toast('Saved'); done(); onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`This month only: ${line.employee.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Save</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <p className="muted small">Overtime, arrears or a bonus (pay), or a fine or a one-time cut (deduction). Only for this month.</p>
        {rows.map((r, i) => (
          <div className="fg" key={i} style={{ alignItems: 'end' }}>
            <label>Kind<select value={r.kind} onChange={(e) => set(i, 'kind', e.target.value)}><option value="allowance">Pay</option><option value="deduction">Deduction</option></select></label>
            <label>What<input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} placeholder="Overtime" /></label>
            <label>Amount (TSh)<input inputMode="numeric" value={r.amount} onChange={(e) => set(i, 'amount', withCommas(e.target.value))} /></label>
            <button className="btn sm" type="button" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Icon name="x" /></button>
          </div>
        ))}
        {rows.length < 10 && <button className="btn sm" type="button" onClick={() => setRows([...rows, { kind: 'allowance', name: '', amount: '', taxable: true }])}><Icon name="plus" />Add a line</button>}
      </div>
    </Modal>
  );
}

function PayForm({ run, onClose, done }) {
  const [f, setF] = useState({ paidOn: todayStr(), ref: '' }); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const save = async () => { setBusy(true); setError(''); try { await api.post(`/payroll/runs/${run.id}/paid`, f); toast('Payment recorded. Loans and advances went down.'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title={`Record payment, ${run.label}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Record payment</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <p>Net pay: <b>{money(run.net)}</b> to {run.people} people.</p>
        <div className="fg">
          <label>Day paid<input type="date" value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} /></label>
          <label>Bank transfer / voucher reference<input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} placeholder="CRDB batch 1234" /></label>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Staff pay records ----------
function StaffPay() {
  const [d, setD] = useState(null); const [error, setError] = useState('');
  const [edit, setEdit] = useState(null); const [q, setQ] = useState(''); const [showOff, setShowOff] = useState(false);
  const load = useCallback(() => api.get('/payroll/employees').then(setD).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useLive(['payroll'], load);
  const list = useMemo(() => (d?.employees || []).filter((e) => (showOff || e.active) && (!q || `${e.fullName} ${e.employeeNo} ${e.jobTitle} ${e.school}`.toLowerCase().includes(q.toLowerCase()))), [d, q, showOff]);
  const total = (d?.employees || []).filter((e) => e.active).reduce((s, e) => s + e.basicPay + e.items.filter((i) => i.active && i.kind === 'allowance').reduce((x, i) => x + i.amount, 0), 0);
  return (
    <>
      <ErrorNote error={error} />
      <Panel flush title="Staff pay" sub={d ? `${d.employees.filter((e) => e.active).length} people on the payroll · ${money(total)} gross a month` : ''}
        right={<div className="row" style={{ gap: 8 }}>
          <input type="search" placeholder="Find" aria-label="Find a staff member" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 180 }} />
          <label className="row small" style={{ gap: 4 }}><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} />Show stopped</label>
          {d?.canEdit && <button className="btn p" onClick={() => setEdit({})}><Icon name="plus" />Add staff</button>}
        </div>}>
        {!d ? <Loading rows={6} columns={6} /> : !list.length ? <Empty>{d.employees.length ? 'Nobody matches.' : 'Nobody is on the payroll yet. Add the staff with their basic pay.'}</Empty> : (
          <div className="tw"><table>
            <thead><tr><th>Name</th><th>Job</th><th>School</th><th className="n">Basic pay</th><th>Allowances / deductions</th><th>Paid by</th><th /></tr></thead>
            <tbody>{list.map((e) => (
              <tr key={e.id} className={e.active ? '' : 'muted'}>
                <td><b className="fw5">{e.fullName}</b><div className="small muted">{e.employeeNo}{e.username ? ` · account ${e.username}` : ''}{!e.active ? ' · stopped' : ''}</div></td>
                <td>{e.jobTitle}</td><td>{e.school}</td><td className="n">{tsh(e.basicPay)}</td>
                <td className="small">{e.items.filter((i) => i.active).map((i) => `${i.kind === 'deduction' ? '−' : '+'} ${i.name} ${tsh(i.amount)}${i.balance != null ? ` (owes ${tsh(i.balance)})` : ''}`).join(' · ') || <span className="muted">—</span>}{e.heslb && <div>HESLB loan</div>}</td>
                <td>{d.methods[e.payMethod]}{e.payMethod === 'bank' && e.bankName ? `, ${e.bankName}` : ''}</td>
                <td><button className="btn sm" onClick={() => setEdit(e)}>{d.canEdit ? 'Edit' : 'View'}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>
      {edit && <EmployeeForm emp={edit} data={d} onClose={() => setEdit(null)} done={load} />}
    </>
  );
}

function EmployeeForm({ emp, data, onClose, done }) {
  const schools = useSchools(); const toast = useToast();
  const fresh = !emp.id; const ro = !data.canEdit;
  const [f, setF] = useState({ userId: emp.userId || '', fullName: emp.fullName || '', jobTitle: emp.jobTitle || '', schoolId: emp.schoolId || '', gender: emp.gender || '', startDate: emp.startDate || '',
    basicPay: emp.basicPay != null ? withCommas(emp.basicPay) : '', tin: emp.tin || '', nssfNo: emp.nssfNo || '', nssf: emp.nssf !== false, heslb: !!emp.heslb, payMethod: emp.payMethod || 'bank',
    bankName: emp.bankName || '', bankAccount: emp.bankAccount || '', phone: emp.phone || '', note: emp.note || '', active: emp.active !== false });
  const [item, setItem] = useState({ kind: 'allowance', name: '', amount: '', balance: '', taxable: true });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const set = (k, v) => setF({ ...f, [k]: v });
  const pickAccount = (uid) => {
    const a = data.accounts.find((x) => String(x.id) === String(uid));
    setF({ ...f, userId: uid, ...(a ? { fullName: a.fullName.toUpperCase(), schoolId: a.schoolId || '', gender: a.gender || '', phone: a.phone || f.phone } : {}) });
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = { ...f, basicPay: onlyDigits(f.basicPay), userId: f.userId || null, schoolId: f.schoolId || null };
      if (fresh) await api.post('/payroll/employees', body); else await api.put(`/payroll/employees/${emp.id}`, body);
      toast(fresh ? 'Added to the payroll' : 'Saved'); done(); if (fresh) onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const addItem = async () => {
    try { await api.post(`/payroll/employees/${emp.id}/items`, { ...item, amount: onlyDigits(item.amount), balance: onlyDigits(item.balance) }); toast('Added'); setItem({ kind: 'allowance', name: '', amount: '', balance: '', taxable: true }); done(); }
    catch (e) { toast(e.message); }
  };
  const stop = async (i) => { if (!window.confirm(`Stop "${i.name}" from next payroll?`)) return; try { await api.post(`/payroll/items/${i.id}/stop`); toast('Stopped'); done(); } catch (e) { toast(e.message); } };
  const current = data.employees.find((e) => e.id === emp.id);
  return (
    <Modal wide title={fresh ? 'Add staff to the payroll' : current?.fullName || 'Staff pay'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Close</button>{!ro && <Btn className="p" busy={busy} onClick={save}>{fresh ? 'Add' : 'Save'}</Btn>}</>}>
      <fieldset disabled={ro} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <ErrorNote error={error} />
        {fresh && data.accounts.length > 0 && <label>Has a system account? (optional: then the person sees their own payslips)
          <select value={f.userId} onChange={(e) => pickAccount(e.target.value)}><option value="">No account (cook, guard, driver...)</option>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.fullName}{a.school ? ` (${a.school})` : ''}</option>)}</select></label>}
        <div className="fg">
          <label>Full name<input value={f.fullName} onChange={(e) => set('fullName', e.target.value)} /></label>
          <label>Job title<input value={f.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} placeholder="Teacher, Cook, Guard" /></label>
        </div>
        <div className="fg">
          <label>School<select value={f.schoolId} onChange={(e) => set('schoolId', e.target.value)}><option value="">Administration</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Start date<input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></label>
          <label>Basic pay a month (TSh)<input inputMode="numeric" value={f.basicPay} onChange={(e) => set('basicPay', withCommas(e.target.value))} /></label>
        </div>
        <div className="fg">
          <label>TIN<input value={f.tin} onChange={(e) => set('tin', e.target.value)} /></label>
          <label>NSSF No.<input value={f.nssfNo} onChange={(e) => set('nssfNo', e.target.value)} /></label>
        </div>
        <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.nssf} onChange={(e) => set('nssf', e.target.checked)} />NSSF member</label>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.heslb} onChange={(e) => set('heslb', e.target.checked)} />Has a HESLB student loan</label>
          {!fresh && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />On the payroll (untick when the person leaves)</label>}
        </div>
        <div className="fg">
          <label>Paid by<select value={f.payMethod} onChange={(e) => set('payMethod', e.target.value)}>{Object.entries(data.methods).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {f.payMethod === 'bank' && <><label>Bank<input value={f.bankName} onChange={(e) => set('bankName', e.target.value)} placeholder="CRDB, NMB, NBC" /></label><label>Account No.<input value={f.bankAccount} onChange={(e) => set('bankAccount', e.target.value)} /></label></>}
          {f.payMethod === 'mobile' && <label>Phone<input inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="0754123456" /></label>}
        </div>
        <label>Note<input value={f.note} onChange={(e) => set('note', e.target.value)} /></label>
      </fieldset>
      {!fresh && current && (
        <Panel title="Every month" sub="Allowances (pay) and deductions (loans, advances, union...). A deduction with an amount owed stops when it is paid off.">
          {current.items.length ? <div className="tw"><table><thead><tr><th>Kind</th><th>What</th><th className="n">Each month</th><th className="n">Still owed</th><th /></tr></thead><tbody>
            {current.items.map((i) => <tr key={i.id} className={i.active ? '' : 'muted'}><td>{i.kind === 'allowance' ? 'Pay' : 'Deduction'}</td><td>{i.name}{i.kind === 'allowance' && !i.taxable ? ' (no tax)' : ''}{!i.active ? ' · stopped' : ''}</td><td className="n">{tsh(i.amount)}</td><td className="n">{i.balance == null ? '—' : tsh(i.balance)}</td><td>{data.canEdit && i.active && <button className="btn sm" onClick={() => stop(i)}>Stop</button>}</td></tr>)}
          </tbody></table></div> : <p className="muted">None.</p>}
          {data.canEdit && <div className="fg" style={{ alignItems: 'end', marginTop: 12 }}>
            <label>Kind<select value={item.kind} onChange={(e) => setItem({ ...item, kind: e.target.value })}><option value="allowance">Pay (allowance)</option><option value="deduction">Deduction</option></select></label>
            <label>What<input value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} placeholder={item.kind === 'allowance' ? 'House allowance' : 'Salary advance'} /></label>
            <label>Each month (TSh)<input inputMode="numeric" value={item.amount} onChange={(e) => setItem({ ...item, amount: withCommas(e.target.value) })} /></label>
            {item.kind === 'deduction' ? <label>Total owed (empty = no end)<input inputMode="numeric" value={item.balance} onChange={(e) => setItem({ ...item, balance: withCommas(e.target.value) })} /></label>
              : <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={item.taxable} onChange={(e) => setItem({ ...item, taxable: e.target.checked })} />Taxed</label>}
            <button className="btn" onClick={addItem}><Icon name="plus" />Add</button>
          </div>}
        </Panel>
      )}
    </Modal>
  );
}

// ---------- Rates ----------
function Rates() {
  const [d, setD] = useState(null); const [f, setF] = useState(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast();
  const load = useCallback(() => api.get('/payroll/settings').then((x) => { setD(x); setF({ ...x.rates, payeBands: x.rates.payeBands.map((b) => ({ ...b, upTo: b.upTo == null ? '' : withCommas(b.upTo) })) }); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!f) return <><ErrorNote error={error} /><Loading rows={5} columns={2} /></>;
  const ro = !d.canEdit;
  const set = (k, v) => setF({ ...f, [k]: v });
  const setBand = (i, k, v) => setF({ ...f, payeBands: f.payeBands.map((b, j) => (j === i ? { ...b, [k]: v } : b)) });
  const save = async () => {
    setBusy(true); setError('');
    try { await api.put('/payroll/settings', { ...f, payeBands: f.payeBands.map((b, i) => ({ rate: b.rate, upTo: i === f.payeBands.length - 1 ? null : onlyDigits(b.upTo) })) }); toast('Rates saved. They are used from the next month you prepare or update.'); load(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const pct = (k, label) => <label>{label}<input type="number" step="0.01" min="0" value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>;
  return (
    <Panel title="Rates" sub={d.updatedBy ? `Last changed by ${d.updatedBy}` : 'Tanzania mainland rates. Change them only when the law changes.'}
      right={!ro && <Btn className="p" busy={busy} onClick={save}>Save rates</Btn>}>
      <ErrorNote error={error} />
      <fieldset disabled={ro} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="fg">{pct('nssfEmployee', 'NSSF, staff (%)')}{pct('nssfEmployer', 'NSSF, employer (%)')}{pct('wcf', 'WCF, employer (%)')}</div>
        <div className="fg">{pct('sdl', 'SDL, employer (%)')}{pct('heslb', 'HESLB, of basic pay (%)')}
          <label className="row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={f.sdlOn} onChange={(e) => set('sdlOn', e.target.checked)} />Pay SDL (10 or more employees)</label></div>
        <h3 className="fw5" style={{ margin: '8px 0 0' }}>PAYE bands (monthly, on pay after NSSF)</h3>
        <div className="tw"><table><thead><tr><th>From (TSh)</th><th>Up to (TSh)</th><th>Rate (%)</th></tr></thead><tbody>
          {f.payeBands.map((b, i) => {
            const last = i === f.payeBands.length - 1; const from = i === 0 ? 0 : Number(onlyDigits(f.payeBands[i - 1].upTo || 0)) + 1;
            return <tr key={i}><td className="n">{tsh(from)}</td><td>{last ? <span className="muted">and above</span> : <input inputMode="numeric" aria-label={`Band ${i + 1} up to`} value={b.upTo} onChange={(e) => setBand(i, 'upTo', withCommas(e.target.value))} />}</td>
              <td><input type="number" step="0.01" min="0" aria-label={`Band ${i + 1} rate`} value={b.rate} onChange={(e) => setBand(i, 'rate', e.target.value)} style={{ width: 90 }} /></td></tr>;
          })}
        </tbody></table></div>
      </fieldset>
    </Panel>
  );
}
