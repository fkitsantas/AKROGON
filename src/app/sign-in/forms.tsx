'use client'
import { useActionState, useEffect, useId, useRef, type ReactNode } from 'react'
import { Field } from '../_ui/parts'
import { ASLEEP, useSlow } from '../slow'
import { enterRecoveryCode, makeAdministrator, signOut, pressRecoveryButton, type Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
// A finished sign-in or sign-out reloads the page; the server action itself goes to the form, so it also works without JavaScript.
// `next`: where a finished form goes. The setup wizard reuses these forms and goes back to /setup (its cookie is private to that path).
function useForm(action: Run, next = '/sign-in') {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.done) window.location.assign(next); else if (result.error) message.current?.focus() }, [result, next])
  return { result, run, busy, message }
}
// An error takes the focus, so it is read once, by the focus: it is not live as well. Anything else is a status.
function Status({ result, message, busy, id }: { result: Result; message: React.RefObject<HTMLParagraphElement | null>; busy: boolean; id?: string }) {
  const slow = useSlow(busy)
  return <p id={id} role="status" aria-live={result.error && !busy ? 'off' : undefined} tabIndex={-1} ref={message} className={result.error && !busy ? 'say bad' : 'say'}>{busy ? <>Working…{slow && ASLEEP}</> : <>{result.error && <b>Problem: </b>}{result.error ?? result.message}</>}</p>
}

const off = (busy: boolean) => (e: { preventDefault: () => void }) => { if (busy) e.preventDefault() }

export function RecoveryButton({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(pressRecoveryButton, next)
  return <form action={run} onSubmit={off(busy)}><div className="acts"><button aria-disabled={busy || undefined}>I made the file</button></div><Status result={result} message={message} busy={busy} /></form>
}
export function RecoveryCodeForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(enterRecoveryCode, next)
  const state = useId()
  return <form action={run} onSubmit={off(busy)}>
    <Field label="Recovery code"><input name="code" autoComplete="one-time-code" maxLength={40} required aria-describedby={state} aria-invalid={(result.error && !busy) || undefined} /></Field>
    <div className="acts"><button aria-disabled={busy || undefined}>Use the recovery code</button></div>
    <Status result={result} message={message} busy={busy} id={state} />
  </form>
}
export function SignOutForm({ plain }: { plain?: boolean } = {}) {
  const { run, busy } = useForm(signOut)
  return <form action={run} onSubmit={off(busy)}><button className={plain ? 'plain' : undefined} aria-disabled={busy || undefined}>Sign out</button></form>
}
export function AdministratorForm({ email, children, next }: { email: string; children?: ReactNode; next?: string }) {
  const { result, run, busy, message } = useForm(makeAdministrator, next)
  return <form action={run} onSubmit={off(busy)}>
    {children}
    <input type="hidden" name="email" value={email} />
    <div className="acts"><button aria-disabled={busy || undefined}>Make {email} the Administrator</button></div>
    <Status result={result} message={message} busy={busy} />
  </form>
}
