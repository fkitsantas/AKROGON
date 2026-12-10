'use client'
// Forms of the maintenance page. These are the page's own, simpler than _ui/ActionForm.tsx, because the site is closed and little of the shared frame exists.
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import { ActionButton } from '../_ui/ActionButton'
import { Field } from '../_ui/parts'
import { type Result } from './actions'

type Act = (state: Result, form: FormData) => Promise<Result>

/** The code box that opens the maintenance session. */
export function SignInForm({ action }: { action: Act }) {
  const [result, run] = useActionState<Result, FormData>(action, {})
  return <form action={run}>
    <Field label="Maintenance code" hint="Letters and numbers, as written in the file."><input name="code" type="password" autoComplete="off" required aria-invalid={result.error ? true : undefined} /></Field>
    <div className="acts"><ActionButton working="Checking the code…">Open</ActionButton></div>
    <p role="status" className={result.error ? 'say bad' : 'say'}>{result.error && <><b>Problem: </b>{result.error}</>}</p>
  </form>
}

// The server action itself goes to useActionState, so the form also works without JavaScript. `lost` names what the act throws away: the person
// ticks a box that says so (a plain required box, so it also works without script) before the button does anything.
export function ActionForm({ action, label, busyLabel, tone, lost }: { action: Act; label: string; busyLabel: string; tone?: 'plain' | 'danger'; lost?: ReactNode }) {
  const [result, run] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error) message.current?.focus() }, [result]) // the person who pressed the button hears what happened
  return <form action={run} className="ca-act">
    {lost && <label className="ca-ok"><input type="checkbox" required /><span>{lost}</span></label>}
    <div className="acts"><ActionButton className={tone} working={busyLabel}>{label}</ActionButton></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : 'say'}>{result.error && <><b>Problem: </b>{result.error}</>}</p>
  </form>
}
