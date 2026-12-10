'use client'
import { useActionState, useEffect, useRef } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { applyChanges, type Applied } from './actions'

/** The "Apply the database changes" form; on success it goes back to /updates. */
export function ApplyForm({ count }: { count: number }) {
  const [result, run] = useActionState<Applied, FormData>(applyChanges, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.done) window.location.assign('/updates'); else if (result.error) message.current?.focus() }, [result])
  return <form action={run}>
    <p>{count} database change{count === 1 ? ' is' : 's are'} waiting. Akrogon first makes a checked backup, which can take a few minutes, and closes the site to visitors while it works. The site opens again by itself when it is done. If something fails, the maintenance page says so and offers to put the backup back.</p>
    <div className="acts"><ActionButton working="Applying…">Apply the database changes</ActionButton></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : 'say'}>{result.error && <><b>Problem: </b>{result.error}</>}</p>
  </form>
}
