'use client'
import { useEffect, useRef, useState } from 'react'
import type { Online } from '../../modules/auth/presence-rules'
import { MoreMenu } from './MoreMenu'
import { say } from './say'

const EVERY_MS = 20_000

// The pill at the bottom right of the members' area: who else is online (#115), near-live and never instant. It asks every 20 seconds while the page is visible, at once when
// it becomes visible again, and sends a beacon when the page is left. A change of the count is said once, politely; the polls themselves are silent. A failed answer
// keeps what was shown; a refusal (signed out, or in no body) hides the pill (a lost connection simply stops the person's own contact, and the server drops it after a minute). Drawn only once there is an answer.
export function Presence() {
  const [people, setPeople] = useState<Online['people'] | null>(null)
  const last = useRef<number | null>(null)
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      clearTimeout(timer)
      if (stop || document.hidden) return // resumed by visibilitychange
      try {
        const response = await fetch('/api/presence', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
        if (response.status === 401 || response.status === 403) { if (!stop) setPeople(null); return } // signed out, or in no body: no pill, and stop asking
        if (response.ok) {
          const next = ((await response.json()) as Online).people
          if (stop) return
          setPeople(next)
          if (last.current !== null && last.current !== next.length) say(next.length ? `${next.length} online` : 'Nobody else is online')
          last.current = next.length
        }
      } catch { /* kept as it was */ }
      if (!stop) timer = setTimeout(ask, EVERY_MS)
    }
    const wake = () => { if (!document.hidden) void ask() }
    const leave = () => { navigator.sendBeacon?.('/api/presence/leave') }
    void ask()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pageshow', wake) // back from the browser's cache
    window.addEventListener('pagehide', leave)
    return () => { stop = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); window.removeEventListener('pageshow', wake); window.removeEventListener('pagehide', leave) }
  }, [])
  if (!people) return null
  return <MoreMenu className="here glass">
    <summary aria-label={`Who is online: ${people.length ? `${people.length} online` : 'only you'}`}>
      <span aria-hidden="true">{people.length ? `${people.length} online` : 'Only you'}</span>
      <span className="ini" aria-hidden="true">{people.slice(0, 3).map((p, i) => <b key={i}>{p.initials}</b>)}</span>
    </summary>
    <div className="here-box sheet">
      <p><b>Online now</b></p>
      {people.length ? <ul className="rows">{people.map((p, i) => <li key={i}><b aria-hidden="true">{p.initials}</b>{p.name}</li>)}</ul> : <p className="quiet">Nobody else is online. You are never listed here.</p>}
    </div>
  </MoreMenu>
}
