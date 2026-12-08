'use client'
import { useActionState, useEffect, useRef } from 'react'
import { applyChanges, type Applied } from './actions'

export function ApplyForm({ count }: { count: number }) {
  const [result, run, busy] = useActionState<Applied, FormData>(applyChanges, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.done) window.location.assign('/updates'); else if (result.error) message.current?.focus() }, [result])
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <p>{count} database change{count === 1 ? ' is' : 's are'} waiting. Akrogon first makes a checked backup, which can take a few minutes, and closes the site to visitors while it works.</p>
    <div className="acts"><button aria-disabled={busy || undefined}>{busy ? 'Applying…' : 'Apply the database changes'}</button></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : 'say'}>{result.error}</p>
  </form>
}
