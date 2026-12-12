'use client'
import { useEffect, useRef, useState } from 'react'
import { say } from './say'
import { sendUnread } from './unread'

// New notices shown the moment they are written, while a members' page is open (#190). One EventSource to /api/notices/stream while the tab is visible (closed when
// hidden, opened again when shown). If the host buffers (no `ready` within 5 s), the server says it is busy or refuses, or EventSource is missing, it asks
// /api/notices every 15 s instead. Each new notice is said in the page's polite live region (#said) and shown in a small dismissible message that links to it.
// It never moves the focus (except when a message is dismissed: then to the next message or the main part). Escape on a message dismisses it. Several at once are said as one summary. Without script nothing changes: the Notices page is the way. The answers carry kind, words and link only.
const POLL_MS = 15_000, READY_MS = 5_000, BURST_MS = 400
type Item = { id: string; text: string; href: string; at: string; unread?: number }

export function LiveNotices() {
  const [items, setItems] = useState<Item[]>([])
  const cursor = useRef<string | null>(null)
  const seen = useRef(new Set<string>())
  useEffect(() => {
    let stop = false, source: EventSource | undefined, timer: ReturnType<typeof setTimeout> | undefined, wait: ReturnType<typeof setTimeout> | undefined
    const burst: Item[] = []
    let flush: ReturnType<typeof setTimeout> | undefined
    let polling = false // once the stream has failed on this page, the rest of its life is polling
    const deliver = (list: Item[]) => {
      const fresh = list.filter((n) => !seen.current.has(n.id))
      fresh.forEach((n) => seen.current.add(n.id))
      if (!fresh.length) return
      setItems((now) => [...now, ...fresh].slice(-3))
      burst.push(...fresh) // notices that arrive together (one answer, or a few stream events) are said once
      clearTimeout(flush)
      flush = setTimeout(() => { say(burst.length === 1 ? (burst[0]?.text ?? "") : `${burst.length} new notices`); burst.length = 0 }, BURST_MS)
    }
    const close = () => { source?.close(); source = undefined; clearTimeout(wait); clearTimeout(timer) }
    const poll = async () => {
      clearTimeout(timer)
      if (stop || document.hidden) return
      try {
        const response = await fetch('/api/notices' + (cursor.current ? `?since=${encodeURIComponent(cursor.current)}` : ''), { credentials: 'same-origin', cache: 'no-store' })
        if (response.status === 401 || response.status === 403) { stop = true; return } // signed out or idle: no more asking
        if (response.ok) { const answer = (await response.json()) as { latest: Item[]; cursor: string; unread: number }; cursor.current = answer.cursor; sendUnread(answer.unread); deliver(answer.latest) }
      } catch { /* offline for a moment: ask again later */ }
      if (!stop) timer = setTimeout(poll, POLL_MS)
    }
    const fallBack = () => { close(); polling = true; void poll() }
    const open = () => {
      close()
      if (stop || document.hidden) return
      if (polling || typeof EventSource === 'undefined') return fallBack()
      source = new EventSource('/api/notices/stream' + (cursor.current ? `?since=${encodeURIComponent(cursor.current)}` : ''))
      wait = setTimeout(fallBack, READY_MS) // a host that buffers never delivers the first event
      source.addEventListener('ready', (event) => { clearTimeout(wait); const ready = JSON.parse((event as MessageEvent<string>).data) as { now: string; unread: number }; cursor.current ??= ready.now; sendUnread(ready.unread) }) // the server's clock: a notice written while the tab is hidden is found when it shows again
      source.addEventListener('notice', (event) => { const n = JSON.parse((event as MessageEvent<string>).data) as Item; cursor.current = n.at; if (typeof n.unread === 'number') sendUnread(n.unread); deliver([n]) })
      // An ended stream reconnects by itself (readyState CONNECTING). A refusal (signed out, busy, wrong answer) closes it for good: poll, which also notices a sign-out.
      source.onerror = () => { if (source?.readyState === EventSource.CLOSED) fallBack() }
    }
    const shown = () => { if (document.hidden) close(); else open() }
    open()
    document.addEventListener('visibilitychange', shown)
    return () => { stop = true; close(); clearTimeout(flush); document.removeEventListener('visibilitychange', shown) }
  }, [])
  const drop = (id: string) => setItems((list) => list.filter((n) => n.id !== id))
  // Dismissing removes the focused button: the focus goes to the next message's link, else to the page's main part.
  const dismiss = (li: HTMLElement) => {
    const next = li.nextElementSibling?.querySelector('a')
    drop(li.dataset.id ?? '')
    requestAnimationFrame(() => (next?.isConnected ? next : document.getElementById('main'))?.focus())
  }
  return <ul className="live" aria-label="New notices" onKeyDown={(e) => { const li = (e.target as HTMLElement).closest('li'); if (e.key === 'Escape' && li) dismiss(li) }}>{items.map((n) => <li key={n.id} data-id={n.id} className="toast">
    <a href={n.href} onClick={() => drop(n.id)}>{n.text}</a>
    <button type="button" className="link" onClick={(e) => dismiss(e.currentTarget.closest('li')!)}>Dismiss<span className="sr">: {n.text}</span></button>
  </li>)}</ul>
}
