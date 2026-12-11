'use client'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Online } from '../../modules/presence/names'

// "N online" at the foot of every page of the members' area (#115). Without script it is a plain link to /online, which lists the same people. With script it
// becomes a button that opens the list in place, and asks /api/presence every 15 s while the tab is visible (the answer is the list, and also this person's own
// last contact). When the page is closed a beacon says so, so the person drops from the list at once. It is shown by office, never by an address.
const EVERY_MS = 15_000
const URL_ = '/api/presence'
const Dots = ({ people }: { people: Online[] }) => <span className="dots" aria-hidden="true">{people.slice(0, 3).map((p, i) => <span key={i}>{p.initials}</span>)}</span>

// The "N online" line and its list; a link without script, a button with it.
export function Presence({ initial }: { initial: Online[] }) {
  const [people, setPeople] = useState(initial)
  const ready = useSyncExternalStore(() => () => {}, () => true, () => false) // false in the first HTML and until script runs: the link; then the button
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      clearTimeout(timer)
      if (!document.hidden) {
        try {
          const response = await fetch(URL_, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
          if (response.status === 403) { stop = true; return } // signed out or no office: no more asking
          if (response.ok) setPeople(((await response.json()) as { online: Online[] }).online)
        } catch { /* offline for a moment: keep what is shown */ }
      }
      if (!stop) timer = setTimeout(ask, EVERY_MS)
    }
    const visible = () => { if (!document.hidden && !stop) void ask() }
    const leave = () => { navigator.sendBeacon?.(URL_ + '?leave') }
    void ask()
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('pagehide', leave)
    return () => { stop = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); window.removeEventListener('pagehide', leave) }
  }, [])
  const label = <><Dots people={people} /><span>{people.length} online</span></>
  // Escape closes the list wherever the focus is: a mouse click does not focus the button in Safari, so a listener on the pill alone would miss it.
  useEffect(() => {
    if (!open) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open])
  return <div className="presence">
    {open && <div className="sheet presence-list" id="online-list">
      {people.length ? <ul>{people.map((p, i) => <li key={i}><span className="avatar" aria-hidden="true">{p.initials}</span>{p.name}</li>)}</ul> : <p className="quiet">Nobody else is online now.</p>}
      <p><a href="/account/sessions">Appear offline</a></p>
    </div>}
    {ready ? <button type="button" ref={button} className="glass pill" aria-expanded={open} aria-controls={open ? 'online-list' : undefined} onClick={() => setOpen(!open)}>{label}</button>
      : <a className="glass pill" href="/online">{label}</a>}
  </div>
}
