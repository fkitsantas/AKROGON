'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { nextDelay, type Status } from './poll'

// Follows a job by asking `url` (JSON: { phase, step, of, done, failed }). It asks only while the tab is visible, slows down after a minute, and
// stops when the job is done or has failed. The words change only when the phase changes (one polite status, never a percentage). While the site
// restarts a failed request is expected, and the text says so. `doneHref`: where to go when it is done. Put a <noscript> meta refresh beside it.
export function StatusPoll({ url, label, base, doneHref }: { url: string; label: string; base?: number; doneHref?: string }) {
  const [status, setStatus] = useState<Status>({})
  const [restarting, setRestarting] = useState(false)
  const title = useId()
  const result = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const ask = async () => {
      if (stop) return
      if (document.visibilityState === 'visible') {
        try {
          const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) }) // a hung request during a restart must not end the polling
          if (!response.ok) throw new Error('not ready')
          const next = (await response.json()) as Status
          if (stop) return
          setStatus(next); setRestarting(false)
          if (next.done || next.failed) {
            if (next.done && doneHref) window.location.assign(doneHref)
            else result.current?.focus()
            return
          }
        } catch { if (!stop) setRestarting(true) }
      }
      timer = setTimeout(ask, nextDelay(Date.now() - started, base))
    }
    void ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [url, base, doneHref])
  const finished = status.done || status.failed
  return <div className="poll">
    <p id={title}><b>{label}</b></p>
    {status.step !== undefined && status.of ? <><progress value={status.step} max={status.of} aria-labelledby={title} /><p className="quiet">Step {status.step} of {status.of}</p></> : null}
    <p role="status" tabIndex={-1} ref={result} className={status.failed ? 'say bad' : 'say'}>
      {restarting ? 'The site is restarting. This is normal. Keep this page open.' : status.failed ? <><b>Problem: </b>{status.phase ?? 'It did not work.'}</> : finished ? (status.phase ?? 'Done.') : (status.phase ?? 'Working…')}
    </p>
  </div>
}
