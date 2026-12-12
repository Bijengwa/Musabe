// Approval of the school calendar (2026-12-07): the Head Master sends the year, the Assistant Director approves it or sends it back.
import { useState } from 'react';
import { api } from '../api';
import { ErrorNote, Modal, fmtWhen, useConfirm, useToast } from './ui';

const STATUS = { draft: ['', 'Draft'], submitted: ['warn', 'Waiting for approval'], approved: ['ok', 'Approved'], returned: ['warn', 'Sent back'] };

function ReturnModal({ onClose, onSend }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const go = () => onSend(note).catch((e) => setError(e.message));
  return (
    <Modal title="Send the calendar back" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={go}>Send back</button></>}>
      <label className="small" htmlFor="return-note">What must be corrected?</label>
      <textarea id="return-note" value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} autoFocus />
      <ErrorNote error={error} />
    </Modal>
  );
}

export default function ApprovalBar({ cal, year, school, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [returning, setReturning] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = cal.approval || { status: 'draft' };
  const [tone, label] = STATUS[a.status];
  const send = (path, extra) => api.post(`/calendar/${path}`, { year, schoolId: Number(school), ...extra });
  const act = async (ask, path, extra, done) => {
    if (!(await confirm(ask))) return;
    setBusy(true);
    try { await send(path, extra); toast.success(done); } catch (e) { toast.error(e.message); } finally { setBusy(false); onChanged(); }
  };
  const detail = {
    draft: `${cal.canWrite ? 'When the year is complete, send it to the Assistant Director.' : 'Not sent for approval yet.'} ${a.parentsSee ? `Parents still see the version approved ${fmtWhen(a.parentsSee)}.` : 'Parents do not see it yet.'}`,
    submitted: `Sent${a.submittedBy ? ` by ${a.submittedBy}` : ''}${a.submittedAt ? `, ${fmtWhen(a.submittedAt)}` : ''}.${cal.canWrite ? ' A change makes it a draft again.' : ''}`,
    approved: `${a.decidedBy ? `By ${a.decidedBy}` : ''}${a.decidedAt ? `, ${fmtWhen(a.decidedAt)}` : ''}.${cal.canWrite ? ' A change makes it a draft, to be approved again.' : ''}`,
    returned: `${a.decidedBy || 'The Assistant Director'}: ${a.note || ''}`,
  }[a.status];
  return (
    <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
      <span className={`pill ${tone}`}>{label}</span>
      <span className="small muted" style={{ flex: 1, minWidth: 200 }}>{detail}</span>
      {cal.canWrite && (a.status === 'draft' || a.status === 'returned') && (
        <button className="btn p sm" disabled={busy} onClick={() => act({ title: `Send the ${year} calendar for approval?`, body: 'The Assistant Director reads it and approves it or sends it back.', ok: 'Send' }, 'submit', {}, 'Calendar sent for approval')}>Send for approval</button>
      )}
      {cal.canApprove && a.status === 'submitted' && <>
        <button className="btn sm" disabled={busy} onClick={() => setReturning(true)}>Send back</button>
        <button className="btn p sm" disabled={busy} onClick={() => act({ title: `Approve the ${year} calendar?`, body: 'Parents will see this calendar in their app and get a notice. Read the Full year or Vertical view first.', ok: 'Approve' }, 'approve', { submittedAt: a.submittedAt }, 'Calendar approved')}>Approve</button>
      </>}
      {returning && <ReturnModal onClose={() => setReturning(false)} onSend={(note) => send('return', { note, submittedAt: a.submittedAt }).then(() => { setReturning(false); toast.success('Calendar sent back'); onChanged(); })} />}
    </div>
  );
}
