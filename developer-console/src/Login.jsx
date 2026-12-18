import { useState } from 'react'
import { api } from './api.js'

export default function Login({ onIn, notice }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(notice || '')

  async function submit(e) {
    e.preventDefault()
    if (!username.trim() || !password) { setError('Write your username and password.'); return }
    setBusy(true); setError('')
    try {
      onIn(await api('/login', { method: 'POST', body: { username: username.trim(), password } }))
    } catch (err) {
      setError(err.message); setPassword('')
    } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit} noValidate>
        <img className="login-logo" src="/musabe-logo.png" alt="Musabe Schools" width="88" height="88" />
        <div className="login-title">
          <h1>Control Center</h1>
          <p className="muted">Musabe Schools · developer only</p>
        </div>
        <label className="field">
          <span>Username</span>
          <input autoFocus autoComplete="username" autoCapitalize="none" spellCheck="false" value={username}
            onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <span className="field-row">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="field-btn" onClick={() => setShow(!show)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          <span className={busy ? 'btn-label busy' : 'btn-label'}>{busy ? 'Signing in' : 'Sign in'}</span>
        </button>
        <p className="muted small center">This console is separate from the school accounts.</p>
      </form>
    </div>
  )
}
