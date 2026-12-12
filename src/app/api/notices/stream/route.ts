import { headers } from 'next/headers'
import { liveReader, parseCursor } from '../../../../modules/notices/service'
import { onWake } from '../../../../modules/notices/wake'

// Live notices as Server-Sent Events (#190). The truth is the notices table: while a stream is open it asks for the person's notices newer than its cursor every
// second (one indexed query); the in-process wake-up (modules/notices/wake.ts) only makes that check come sooner. A stream lasts at most 45 s and then ends with a
// retry hint, so the browser reconnects with Last-Event-ID (the cursor): that keeps it inside Cloudflare's 100 s limit and a shared host's entry-process limit.
// At most CAP streams a process; over that, 503 and the page falls back to polling /api/notices. Same rules as the poll: signed in, same origin, never cached,
// the session's idle time is not moved. A host that buffers responses never delivers `ready`, and the page falls back to polling too.
const MAX_MS = 45_000, BEAT_MS = 15_000, CHECK_MS = 1_000, CAP = 25, LOOKBACK_MS = 10_000 // a notice committed late carries an earlier time than one already sent; the ids sent on this stream stop a repeat
// shortcut: a notice whose transaction stays open longer than LOOKBACK_MS can still be missed by the stream; the Notices page and the next ready's unread count show it. Upgrade only if a change ever holds a transaction that long.
const HEADERS = { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' }
const NO_STORE = { 'cache-control': 'no-store' }
let open = 0 // a plain counter for this process: a limit, not data anything depends on
const refuse = (status: number, extra: Record<string, string> = {}) => Response.json({ error: status === 401 ? 'sign-in' : status === 403 ? 'forbidden' : 'busy' }, { status, headers: { ...NO_STORE, ...extra } })

export async function GET(request: Request) {
  const h = await headers()
  const origin = request.headers.get('origin')
  const site = h.get('sec-fetch-site')
  if ((site && site !== 'same-origin') || (!site && (!origin || new URL(origin).host !== h.get('host')))) return refuse(403)
  let reader: Awaited<ReturnType<typeof liveReader>>
  try { reader = await liveReader() } catch { return refuse(503) }
  if (!reader) return refuse(401)
  if (open >= CAP) return refuse(503, { 'retry-after': '30', 'x-live': 'busy' })
  open++
  const live = reader
  const resume = parseCursor(h.get('last-event-id')) ?? parseCursor(new URL(request.url).searchParams.get('since'))
  let cursor = resume ?? new Date()
  const floor = resume ? 0 : cursor.getTime() // a fresh connection starts at now: the look-back must not reach back before it, or it would repeat what the person has seen
  const sent = new Set<string>()
  const text = new TextEncoder()
  let finish = () => {}
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let done = false, checking = false
      const timers: ReturnType<typeof setInterval>[] = []
      const write = (chunk: string) => { if (!done) try { controller.enqueue(text.encode(chunk)) } catch { finish() } }
      const unwake = onWake(() => { void check() })
      finish = () => {
        if (done) return
        done = true; open--
        timers.forEach(clearInterval); unwake(); request.signal.removeEventListener('abort', finish)
        try { controller.close() } catch { /* already closed */ }
      }
      const check = async () => {
        if (done || checking) return
        checking = true
        try {
          if (!(await live.alive())) return finish() // signed out, session ended or expired, person gone: no more delivery
          const fresh = (await live.after(new Date(Math.max(cursor.getTime() - LOOKBACK_MS, floor)))).filter((n) => !sent.has(n.id))
          const unread = fresh.length ? await live.unread() : 0 // every notice event carries the count, for the badge
          for (const n of fresh) {
            sent.add(n.id)
            if (new Date(n.at) > cursor) cursor = new Date(n.at)
            write(`id: ${n.at}\nevent: notice\ndata: ${JSON.stringify({ ...n, unread })}\n\n`)
          }
        } catch { /* the database is away for a moment: the next check tries again */ } finally { checking = false }
      }
      request.signal.addEventListener('abort', finish)
      write(`retry: 1000\nevent: ready\ndata: ${JSON.stringify({ unread: await live.unread().catch(() => 0), now: cursor.toISOString() })}\n\n`)
      timers.push(setInterval(() => void check(), CHECK_MS), setInterval(() => write(': keep-alive\n\n'), BEAT_MS), setTimeout(() => { write('retry: 1000\n\n'); finish() }, MAX_MS) as unknown as ReturnType<typeof setInterval>)
      void check()
    },
    cancel() { finish() },
  })
  return new Response(body, { headers: HEADERS })
}
