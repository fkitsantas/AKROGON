'use client'
import { useActionState, useEffect, useRef } from 'react'
import { applyChanges, type Applied } from './actions'

export function ApplyForm({ count }: { count: number }) {
  const [result, run, busy] = useActionState<Applied, FormData>(applyChanges, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.done) window.location.assign('/updates'); else if (result.error) message.current?.focus() }, [result])
  return <form action={run}>
    <p>{count} database change{count === 1 ? ' is' : 's are'} waiting. Akrogon first makes a checked backup, which can take a few minutes, and closes the site to visitors while it works.</p>
    <p><button disabled={busy}>{busy ? 'Applying…' : 'Apply the database changes'}</button></p>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}
