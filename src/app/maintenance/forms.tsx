'use client'
import { useActionState, useEffect, useRef } from 'react'
import { Field } from '../_ui/parts'
import { type Result } from './actions'

export function SignInForm({ action }: { action: (state: Result, form: FormData) => Promise<Result> }) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <Field label="Maintenance code"><input name="code" type="password" autoComplete="off" required /></Field>
    <div className="acts"><button aria-disabled={busy || undefined}>Open</button></div>
    <p role="status" className={result.error ? 'say bad' : 'say'}>{result.error}</p>
  </form>
}

// The server action itself goes to useActionState, so the form also works without JavaScript.
export function ActionForm({ action, label, busyLabel }: { action: (state: Result, form: FormData) => Promise<Result>; label: string; busyLabel: string }) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error) message.current?.focus() }, [result]) // the person who pressed the button hears what happened
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <div className="acts"><button aria-disabled={busy || undefined}>{busy ? busyLabel : label}</button></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : 'say'}>{result.error}</p>
  </form>
}
