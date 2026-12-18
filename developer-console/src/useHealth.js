import { useEffect, useState } from 'react'

const EVERY = 15000
const KEEP = 40

// Checks GET /api/health now and every 15 seconds while the page is open. Read-only: nothing is changed.
export function useHealth() {
  const [checks, setChecks] = useState([])
  useEffect(() => {
    let stop = false
    async function check() {
      const t0 = performance.now()
      let ok = false, api = false, database = false
      try {
        const r = await fetch('/api/health', { cache: 'no-store' })
        const body = await r.json().catch(() => ({}))
        api = typeof body.ok === 'boolean' // the Musabe API answered (not the dev proxy failing)
        ok = r.ok && body.ok === true
        database = body.database === 'connected'
      } catch { /* API not reachable */ }
      if (stop) return
      const entry = { at: new Date(), ok, api, database, ms: Math.round(performance.now() - t0) }
      setChecks((c) => [...c, entry].slice(-KEEP))
    }
    check()
    const id = setInterval(check, EVERY)
    return () => { stop = true; clearInterval(id) }
  }, [])
  return checks
}
