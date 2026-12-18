// The school's academic year, and the promotion the Head applies after Term 2.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useSchools, useScope } from '../layout/scope';
import { Empty, ErrorNote, PageHead, Panel, useToast } from '../components/ui';

function useSchool() {
  const { user } = useAuth();
  const schools = useSchools();
  const [scope] = useScope();
  return user.scope === 'all' ? (scope || schools[0]?.id || '') : user.school?.id;
}

export default function AcademicYear() {
  const school = useSchool();
  const toast = useToast();
  const [years, setYears] = useState(null);
  const [promo, setPromo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [next, setNext] = useState(new Date().getFullYear() + 1);
  const load = useCallback(() => {
    if (!school) return;
    api.get(`/academic-years?school=${school}`).then((d) => { setYears(d); setError(''); }).catch((e) => setError(e.message));
    api.get(`/academic-years/promotion?school=${school}`).then(setPromo).catch((e) => setError(e.message));
  }, [school]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, body, msg) => {
    try { await api.post(path, { schoolId: Number(school), ...body }); toast(msg); load(); setPreview(null); }
    catch (e) { toast(e.message); }
  };
  return (
    <>
      <PageHead title="Academic year" sub="One current year per school. Promotion is prepared by the class teacher, checked by the Academic Master and approved by the Head. Nothing moves until the Head closes the year." />
      <ErrorNote error={error} />
      <Panel title="Years">
        {!years ? null : years.years.map((y) => (
          <div key={y.id} className="row" style={{ gap: 8, marginBottom: 6 }}>
            <b>{y.year}</b> <span className="pill">{y.status}</span>
            {years.canManage && y.status === 'planned' && <button className="btn sm" onClick={() => act(`/academic-years/${y.id}/current`, {}, `${y.year} is current`)}>Set current</button>}
          </div>
        ))}
        {years?.canManage && (
          <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); act('/academic-years', { year: Number(next) }, 'Year planned'); }}>
            <input type="number" value={next} onChange={(e) => setNext(Number(e.target.value))} />
            <button className="btn">Plan this year</button>
            <button className="btn p" onClick={(e) => { e.preventDefault(); act('/academic-years', { year: Number(next), current: true }, 'Year is current'); }}>Plan and set current</button>
          </form>
        )}
      </Panel>
      <Panel title="Promotion">
        {!promo ? <Empty>Loading.</Empty> : promo.classes.filter((c) => c.lines.length).map((c) => (
          <ClassList key={c.id} school={school} cls={c} promo={promo} onDone={load} />
        ))}
        {promo?.canApprove && (
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button className="btn" onClick={() => api.get(`/academic-years/close-preview?school=${school}`).then(setPreview).catch((e) => toast(e.message))}>Preview close</button>
            <button className="btn p" onClick={() => act('/academic-years/close', { confirm: 'CLOSE' }, 'Year closed')}>Close the year</button>
          </div>
        )}
        {preview && <p>{preview.ready ? `Ready to close ${preview.year} and open ${preview.nextYear}. ${preview.moves.length} students.` : `Not ready. Waiting: ${preview.waiting.join(', ') || 'the next year'}.`}</p>}
        {preview?.transition?.map((t) => <p key={t} className="small">{t}</p>)}
      </Panel>
    </>
  );
}

function ClassList({ school, cls, promo, onDone }) {
  const toast = useToast();
  const [lines, setLines] = useState(cls.lines);
  const save = async () => {
    try {
      await api.post(`/academic-years/promotion/${cls.id}`, { schoolId: Number(school), lines: lines.map((l) => ({ studentId: l.studentId, decision: l.decision, toClassId: l.toClassId })) });
      toast(`${cls.name} saved`); onDone();
    } catch (e) { toast(e.message); }
  };
  const step = async (path) => {
    try { await api.post(path, { schoolId: Number(school) }); onDone(); } catch (e) { toast(e.message); }
  };
  return (
    <div style={{ marginBottom: 16 }}>
      <b>{cls.name}</b> <span className="pill">{cls.status}</span>
      <div className="tw"><table><tbody>{lines.map((l, i) => (
        <tr key={l.studentId}>
          <td>{l.name}<div className="small muted">{l.admissionNo}</div></td>
          <td>
            <select value={l.decision} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, decision: e.target.value } : x))}>
              <option value="promote">Move up</option>
              <option value="repeat">Repeat</option>
              <option value="leave">Left</option>
              <option value="graduate">Graduate</option>
            </select>
            {l.missing && l.decision === 'promote' && !l.toClassId && <span className="small"> Needs class {l.missing}</span>}
          </td>
        </tr>
      ))}</tbody></table></div>
      {promo.canPrepare && cls.status !== 'approved' && <button className="btn sm" onClick={save}>Save this class</button>}
      {promo.canCheck && cls.status === 'draft' && <button className="btn sm" onClick={() => step(`/academic-years/promotion/${cls.id}/check`)}>Check</button>}
      {promo.canApprove && cls.status === 'checked' && <button className="btn sm p" onClick={() => step(`/academic-years/promotion/${cls.id}/approve`)}>Approve</button>}
    </div>
  );
}
