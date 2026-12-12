// "Toa maoni": a short suggestion from whatever page the person is on.
// The server records who they are, their role, their school, this page and the time.
import { useState } from 'react';
import { api } from '../api';
import { Btn, ErrorNote, Modal, useToast } from './ui';

export default function Suggest({ screen, onClose }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [priority, setPriority] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = title.trim().length >= 3 && description.trim().length >= 8;

  const send = async (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setError('');
    try {
      await api.post('/feedback', {
        title: title.trim(), description: description.trim(),
        category: category || null, priority: priority || null,
        app: 'staff-web', screen,
      });
      toast('Sent. Thank you.');
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Toa maoni · Suggest" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><Btn className="p" form="suggest" busy={busy} disabled={!ready}>Send</Btn></>}>
      <form id="suggest" className="stack" onSubmit={send}>
        <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>What should be done in this app? Your name, role, school, this page and the time are saved with it.</p>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required autoFocus placeholder="Short title" /></label>
        <label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} required rows={5} placeholder="What should be done, and why" /></label>
        <div className="fg">
          <label>Category (optional)
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">None</option>
              <option value="feature">New feature</option>
              <option value="change">Change</option>
              <option value="bug">Bug</option>
            </select>
          </label>
          <label>Priority (optional)
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="">None</option>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
