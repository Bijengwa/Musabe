// Calls to the Musabe API. The Control Center has its own sign-in cookie (HttpOnly, set by /api/mcc/login).
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export async function api(path, { method = 'GET', body } = {}) {
  let r
  try {
    r = await fetch(`/api/mcc${path}`, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the Musabe API. Is it running?')
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(r.status, data.error || (r.status >= 500 ? 'The Musabe API is not answering.' : 'Something went wrong.'))
  return data
}
