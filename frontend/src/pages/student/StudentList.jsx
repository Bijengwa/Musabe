// All students of the school: pick a class, search, filter. Click a student to open their page.
// The money offices (Bursar, finance, accountants, Manager, Director) also see each student's fees of the year (2026-12-16).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { useLive } from '../../live';
import { Empty, ErrorNote, ExcelButton, Icon, Kpi, PageHead, Panel, Skeleton, SkeletonKpis, SkeletonTable, tsh } from '../../components/ui';
import { useClasses, useStudentSchool } from './shared';
import { GuardianLines } from './guardians';
import { useMoreRows } from '../../components/moreRows';

export default function StudentList() {
  const { can, user } = useAuth();
  const edit = can('students', 'f');
  const navigate = useNavigate();
  // Administration: "All schools" at the top of the page (empty choice) shows the students of every school.
  const picked = useStudentSchool();
  const school = user.scope === 'all' ? (picked || 'all') : picked;
  const { classes: all, error: cErr } = useClasses(school === 'all' ? '' : school);
  const classes = useMemo(() => (all || []).filter((c) => c.active), [all]);
  const [cls, setCls] = useState(() => { try { return sessionStorage.getItem('musabe-class') || ''; } catch { return ''; } });
  const [status, setStatus] = useState('active');
  const [sex, setSex] = useState('');
  const [residence, setResidence] = useState('');
  const [noGuardian, setNoGuardian] = useState(false);
  const [q, setQ] = useState('');
  const money = can('studentmoney');
  const [owing, setOwing] = useState('');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const pickClass = (v) => { setCls(v); try { sessionStorage.setItem('musabe-class', v); } catch { /* ignore */ } };
  const validCls = cls && classes.some((c) => String(c.id) === cls) ? cls : '';

  const qs = useMemo(() => {
    const p = new URLSearchParams({ school, status });
    if (validCls) p.set('class', validCls);
    if (sex) p.set('sex', sex);
    if (residence) p.set('residence', residence);
    if (noGuardian) p.set('guardians', 'none');
    if (q.trim()) p.set('q', q.trim());
    return p.toString();
  }, [school, status, validCls, sex, residence, q, noGuardian]);
  const load = useCallback(() => { if (school) api.get(`/students?${qs}`).then((d) => { setRows({ qs, list: d.students, feeYear: d.feeYear }); setError(''); }).catch((e) => setError(e.message)); }, [qs, school]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useLive(['student', 'studentimport'], load);
  const loaded = rows?.qs === qs ? rows.list : null;
  const feeYear = rows?.feeYear;
  const list = useMemo(() => (!loaded || !money || !owing ? loaded
    : loaded.filter((s) => (owing === 'owe' ? s.fees?.balance > 0 : s.fees?.hasFees && s.fees.balance <= 0))), [loaded, money, owing]);
  const feeSum = useMemo(() => (money && loaded ? loaded.reduce((t, s) => {
    const f = s.fees; if (!f) return t;
    return { net: t.net + f.net, paid: t.paid + f.paid, owed: t.owed + Math.max(0, f.balance), owing: t.owing + (f.balance > 0 ? 1 : 0) };
  }, { net: 0, paid: 0, owed: 0, owing: 0 }) : null), [money, loaded]);

  const [shown, moreRow] = useMoreRows(list, (validCls ? 6 : 7) + (money ? 3 : 0));

  if (!school) return (<><PageHead title="Students" /><Panel><p style={{ margin: 0 }}>Choose a school at the top of the page.</p></Panel></>);
  const total = classes.reduce((s, c) => s + c.students, 0);
  const current = classes.find((c) => String(c.id) === validCls);

  return (
    <>
      <PageHead title="Students" sub={edit ? 'Pick a class, or search any name. Click a student to open their page.' : 'Students and their classes.'}>
        <ExcelButton href={`/api/students/export.xlsx?${qs}`} />
        {edit && <Link className="btn" to={`/students/bulk${validCls ? `?class=${validCls}` : ''}`}><Icon name="edit" /> Edit many</Link>}
        {edit && <Link className="btn" to="/students/upload"><Icon name="upload" /> Upload class list</Link>}
        {edit && <Link className="btn p" to={`/students/new${validCls ? `?class=${validCls}` : ''}`}><Icon name="plus" /> Add student</Link>}
      </PageHead>
      <ErrorNote error={cErr || error} />
      {all && !classes.length ? (
        <Panel><div className="stack"><p style={{ margin: 0 }}>No classes yet. {can('classlist', 'f') ? 'Add the classes first (choose them from the list and type the streams), then add students.' : 'The Academic Master has not added the classes yet.'}</p>
          {can('classlist', 'f') && <Link className="btn p" style={{ alignSelf: 'flex-start' }} to="/students/classes"><Icon name="plus" /> Add classes</Link>}</div></Panel>
      ) : (
        <>
          {!all && <SkeletonKpis count={2} />}
          {!all && <div className="skel-chips">{[70, 62, 66, 60, 64, 58, 62].map((w, i) => <Skeleton key={i} width={w} height={32} style={{ borderRadius: 999 }} />)}</div>}
          {all && (
            <div className="kpis">
              <Kpi tone="hi" label={current ? current.label : 'Students'} value={current ? current.students : total}
                sub={current ? `${current.boys} boys · ${current.girls} girls · ${current.fullName}` : `${classes.reduce((s, c) => s + c.boys, 0)} boys · ${classes.reduce((s, c) => s + c.girls, 0)} girls`} />
              {!feeSum && <Kpi label="Classes" value={classes.length} />}
              {feeSum && <>
                <Kpi label={`Fees ${feeYear || ''} to pay`} value={`TSh ${tsh(feeSum.net)}`} sub={current ? current.label : 'All classes shown'} />
                <Kpi tone="ok" label="Paid" value={`TSh ${tsh(feeSum.paid)}`} sub={feeSum.net ? `${Math.round((feeSum.paid / feeSum.net) * 100)}% of the fees` : 'No approved fees'} />
                <Kpi tone={feeSum.owed ? 'warn' : 'ok'} label="Still owed" value={`TSh ${tsh(feeSum.owed)}`} sub={`${feeSum.owing} student${feeSum.owing === 1 ? '' : 's'} owe`} />
              </>}
            </div>
          )}
          <div className="classchips">
            <button className={!validCls ? 'on' : ''} onClick={() => pickClass('')}>All classes</button>
            {classes.map((c) => <button key={c.id} title={c.fullName} className={String(c.id) === validCls ? 'on' : ''} onClick={() => pickClass(String(c.id))}>{c.label} <em>{c.students}</em></button>)}
          </div>
          <div className="filters">
            <div className="searchbox"><Icon name="search" /><input placeholder="Name, admission no. or guardian phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select aria-label="Sex" value={sex} onChange={(e) => setSex(e.target.value)}><option value="">Boys and girls</option><option value="M">Boys</option><option value="F">Girls</option></select>
            <select aria-label="Day or boarding" value={residence} onChange={(e) => setResidence(e.target.value)}><option value="">Day and boarding</option><option value="day">Day scholars</option><option value="boarding">Boarding</option><option value="none">Not set</option></select>
            <div className="seg">{[['active', 'At school'], ['left', 'Left']].map(([k, t]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
            {money && <div className="seg" role="group" aria-label="Fees">{[['', 'All'], ['owe', 'Owe fees'], ['paid', 'Paid up']].map(([k, t]) => <button key={k} className={owing === k ? 'on' : ''} onClick={() => setOwing(k)}>{t}</button>)}</div>}
            <label className="chk"><input type="checkbox" checked={noGuardian} onChange={(e) => setNoGuardian(e.target.checked)} /> No guardian</label>
            {list && <span className="muted small">{list.length} student{list.length === 1 ? '' : 's'}</span>}
          </div>
          <Panel flush>
            {!list ? <SkeletonTable rows={9} columns={(validCls ? 6 : 7) + (money ? 3 : 0)} /> : !list.length ? (owing && loaded?.length
              ? <Empty icon="check" title={owing === 'owe' ? 'Nobody here owes fees' : 'Nobody here has paid all the fees yet'}>Choose "All" to see every student.</Empty>
              : q || noGuardian || sex
              ? <Empty icon="search" title="No student matches">Try a different name, admission number or phone, or clear the filters above.</Empty>
              : <Empty icon="users" title={current ? `No students in ${current.label} yet` : 'No students yet'}
                steps={['Press "Add student" to type one child with their guardians.', 'Or upload a class list from Excel: it is checked first, and nothing is saved until you approve it.']}
                action={<><Link className="btn p" to="/students/new"><Icon name="plus" /> Add student</Link><Link className="btn" to="/students/upload"><Icon name="upload" /> Upload class list</Link></>} />) : (
              <div className="tw"><table className="stafftable">
                <thead><tr><th className="sn">S/N</th><th className="stick">Name</th><th>Adm. No.</th><th>Sex</th><th>Day / Boarding</th>{!validCls && <th>Class</th>}<th>Guardians</th>{money && <><th className="n">To pay {feeYear}</th><th className="n">Paid</th><th className="n">Balance</th></>}</tr></thead>
                <tbody>
                  {shown.map((s, i) => (
                    <tr key={s.id} className="clickrow" tabIndex={0} onClick={() => navigate(`/students/${s.id}`)} onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/students/${s.id}`); }}>
                      <td className="sn" data-l="S/N">{i + 1}</td>
                      <td className="stick"><b>{s.fullName}</b>{s.status === 'left' && <span className="pill bad sm">Left</span>}</td>
                      <td data-l="Adm. No." className="mono">{s.admissionNo}</td>
                      <td data-l="Sex">{s.sexLabel}</td>
                      <td data-l="Day / Boarding">{s.residenceLabel || <span className="muted">Not set</span>}</td>
                      {!validCls && <td data-l="Class">{s.className || <span className="muted">No class</span>}</td>}
                      <td data-l="Guardians"><GuardianLines list={s.guardians} /></td>
                      {money && <FeeCells f={s.fees} />}
                    </tr>
                  ))}
                  {moreRow}
                </tbody>
              </table></div>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

// To pay, paid and balance of one student (money offices only).
function FeeCells({ f }) {
  if (!f || !f.hasFees) return <><td className="n muted" data-l="To pay">—</td><td className="n muted" data-l="Paid">—</td><td className="n" data-l="Balance"><span className="muted small">No fees</span></td></>;
  return (
    <>
      <td className="n" data-l="To pay">{tsh(f.net)}</td>
      <td className="n" data-l="Paid">{tsh(f.paid)}</td>
      <td className="n" data-l="Balance">{f.balance > 0 ? <b>{tsh(f.balance)}</b> : f.balance < 0 ? <span className="pill info">{tsh(-f.balance)} over</span> : <span className="pill ok">Paid</span>}</td>
    </>
  );
}
