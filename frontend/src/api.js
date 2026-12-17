// Small wrapper around fetch. Cookies carry the session; errors come back as { error }.
import { trackParentSend } from './parentSend';

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data || {}; }
}

// Saves that always write a parent notice: announcement, released results, a receipt, giving paid items,
// and confirming a control number (that writes the receipt). Issuing or returning is included only when
// the person is a student. A place, the kitchen, or a staff member does not tell a parent. Returns and
// Issue Notes tell the server, which pulses parentmsg only when a student notice was saved.
const PARENT_SEND = /^\/(?:learn\/announcements|academic\/papers\/[^/]+\/release|academic\/report-cards\/release|receipts\/[^/]+\/give|receipts|bills\/[^/]+\/paid)$/;

function sendsToParent(method, path, body) {
  if (method !== 'POST') return false;
  const p = path.split('?')[0];
  if (PARENT_SEND.test(p)) return true;
  return p === '/store/issues' && body?.toKind === 'student';
}

async function request(method, path, body) {
  const end = sendsToParent(method, path, body) ? trackParentSend() : null;
  let ok = false;
  try {
    let res;
    try {
      res = await fetch(`/api${path}`, {
        method,
        credentials: 'include',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'Cannot reach the server. Check that the backend is running.');
    }
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') window.dispatchEvent(new Event('musabe:signed-out'));
      throw new ApiError(res.status, data.error || `Request failed (${res.status}).`, data);
    }
    ok = true;
    return data;
  } finally {
    end?.(ok);
  }
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b || {}),
  patch: (p, b) => request('PATCH', p, b || {}),
  put: (p, b) => request('PUT', p, b || {}),
  del: (p) => request('DELETE', p),
};
