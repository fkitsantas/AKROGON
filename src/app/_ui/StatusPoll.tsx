'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { nextDelay, type Status } from './poll'

const LONG_MS = 120_000 // after this long without an answer the words say it takes longer than expected and what to do

// Follows a job by asking `url` (JSON: { phase, step, of, done, failed }). It asks only while the tab is visible, slows down after a minute, and
// stops when the job is done or has failed. The words change only when the phase changes (one polite status, never a percentage). While the site
// restarts a failed request is expected and the text says so; a refusal (401, 403) says to sign in again; after two minutes it says what to do.
// `doneHref`: where to go when it is done, after "Done" has been said. A <noscript> meta refresh may sit beside it (20 seconds or more, and a link
// to stop it) only on a page whose state ends the poll.
export function StatusPoll({ url, label, base, doneHref }: { url: string; label: string; base?: number; doneHref?: string }) {
  const [status, setStatus] = useState<Status>({})
  const [trouble, setTrouble] = useState<'restarting' | 'long' | 'signin' | null>(null)
  const title = useId()
  const result = useRef<HTMLParagraphElement>(null)
  const finished = !!(status.done || status.failed)
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const ask = async () => {
      if (stop) return
      if (document.visibilityState === 'visible') {
        try {
          const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) }) // a hung request during a restart must not end the polling
          if (response.status === 401 || response.status === 403) { setTrouble('signin'); return }
          if (!response.ok) throw new Error('not ready')
          const next = (await response.json()) as Status
          if (stop) return
          setStatus(next); setTrouble(null)
          if (next.done || next.failed) {
            if (next.done && doneHref) timer = setTimeout(() => window.location.assign(doneHref), 1500) // "Done" is read first
            return
          }
        } catch { if (!stop) setTrouble(Date.now() - started > LONG_MS ? 'long' : 'restarting') }
      }
      timer = setTimeout(ask, nextDelay(Date.now() - started, base))
    }
    void ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [url, base, doneHref])
  useEffect(() => { if (finished) result.current?.focus() }, [finished]) // after the new words are drawn
  return <div className="poll">
    <p id={title}><b>{label}</b></p>
    {status.step !== undefined && status.of ? <><progress value={status.step} max={status.of} aria-labelledby={title} /><p className="quiet">Step {status.step} of {status.of}</p></> : null}
    <p role="status" tabIndex={-1} ref={result} className={status.failed || trouble === 'signin' ? 'say bad' : 'say'}>
      {trouble === 'signin' ? <><b>Problem: </b>You are not signed in any more. <a href="/sign-in">Sign in again</a>; the work carries on.</>
        : trouble === 'long' ? 'This is taking longer than expected. Keep this page open, or come back in a few minutes. Your records are safe.'
        : trouble === 'restarting' ? 'The site is restarting. This is normal. Keep this page open.'
        : status.failed ? <><b>Problem: </b>{status.phase ?? 'It did not work.'}</>
        : finished ? (status.phase ?? 'Done.') : (status.phase ?? 'Working…')}
    </p>
  </div>
}
