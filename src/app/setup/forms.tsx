'use client'
import { useActionState, useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react'
import { ASLEEP, useSlow } from '../slow'
import { Field } from '../_ui/parts'
import type { Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
const where = (next?: string) => (next?.startsWith('/setup') || next?.startsWith('/settings') ? next : '/setup')

// One form of the wizard. The server action goes to useActionState, so the form also works without JavaScript: the answer is then
// shown in the page, with a link to carry on. With JavaScript a finished step reloads the page, which shows the next one.
// While it works the button stays focusable (aria-disabled) and a second press is ignored; what it is doing is said in the status
// paragraph, which a screen reader reads out. An error takes the focus and is tied to the fields by aria-describedby.
function useStep(action: Run, working: string) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  const id = useId()
  const slow = useSlow(busy)
  useEffect(() => {
    if (result.done) window.location.assign(where(result.next))
    else if (result.error) message.current?.focus()
  }, [result])
  const field = (name: string) => result.error && (!result.field || result.field === name)
    ? { 'aria-describedby': id, 'aria-invalid': result.field === name ? true : undefined } : {}
  const submit = (event: FormEvent) => { if (busy) event.preventDefault() }
  const button = { 'aria-disabled': busy || undefined }
  const status = <p id={id} role="status" tabIndex={-1} ref={message} className={result.error && !busy ? 'say bad' : 'say'}>
    {busy ? <>{working}{slow && ASLEEP}</> : <>
      {result.error && <b>Problem: </b>}{result.error}
      {result.link && <> <a href={result.link.href}>{result.link.text}</a>.</>}
      {result.done && <>Done. <a href={where(result.next)}>Continue</a></>}
    </>}
  </p>
  return { result, run, field, submit, button, status }
}

export function SetupForm({ action, label, working, children }: { action: Run; label: string; working: string; children?: ReactNode }) {
  const { run, submit, button, status } = useStep(action, working)
  return <form action={run} onSubmit={submit}>
    {children}
    <div className="acts"><button {...button}>{label}</button></div>
    {status}
  </form>
}

// The code screen is a SetupForm with one field, which needs the same tie between the error and the field.
export function CodeForm({ action }: { action: Run }) {
  const { run, field, submit, button, status } = useStep(action, 'Checking the code…')
  return <form action={run} onSubmit={submit}>
    <Field label="Setup code" hint="The one line in setup-code.txt. Paste it as it is."><input name="code" autoComplete="off" spellCheck={false} maxLength={200} required {...field('code')} /></Field>
    <div className="acts"><button {...button}>Continue</button></div>
    {status}
  </form>
}

// Everything but the password comes back after an error, so it need not be typed again. The password is never sent to the browser.
export function DatabaseForm({ action, address }: { action: Run; address: string }) {
  const { result, run, field, submit, button, status } = useStep(action, 'Trying the database. This can take a few seconds…')
  const v = result.values ?? {}
  return <form action={run} onSubmit={submit}>
    <input type="hidden" name="address" value={address} />
    <fieldset className="pick">
      <legend>Kind of database</legend>
      <label><input type="radio" name="server" value="mysql" defaultChecked={v.server !== 'postgres'} {...field('server')} /> MariaDB or MySQL (cPanel calls both &ldquo;MySQL&rdquo;)</label>
      <label><input type="radio" name="server" value="postgres" defaultChecked={v.server === 'postgres'} /> PostgreSQL</label>
    </fieldset>
    <div className="two">
      <Field label="Database server"><input name="host" defaultValue={v.host ?? 'localhost'} autoComplete="off" required {...field('host')} /></Field>
      <Field label="Port"><input name="port" inputMode="numeric" placeholder="Usual" defaultValue={v.port ?? ''} autoComplete="off" aria-label="Port (leave empty if you do not know)" {...field('port')} /></Field>
    </div>
    <Field label="Database name" hint={<>The full name, with the account prefix, as cPanel lists it, such as <code>account_lodge</code></>}><input name="dbname" defaultValue={v.dbname ?? ''} autoComplete="off" maxLength={64} required {...field('dbname')} /></Field>
    <Field label="Database user" hint="The full name, with the account prefix"><input name="user" defaultValue={v.user ?? ''} autoComplete="off" maxLength={80} required {...field('user')} /></Field>
    <Field label="Password of that user" hint="Kept in a private file on your hosting account, and never shown again"><input name="password" type="password" autoComplete="off" maxLength={200} required {...field('password')} /></Field>
    <div className="acts"><button {...button}>Try the database and save</button></div>
    {status}
  </form>
}

export function EmailForm({ action }: { action: Run }) {
  const { result, run, field, submit, button, status } = useStep(action, 'Sending the test message. This can take up to a minute…')
  const v = result.values ?? {}
  return <form action={run} onSubmit={submit}>
    <div className="two">
      <Field label="Outgoing mail server"><input name="host" defaultValue={v.host ?? ''} autoComplete="off" required {...field('host')} /></Field>
      <Field label="Port"><input name="port" inputMode="numeric" placeholder="587" defaultValue={v.port ?? ''} autoComplete="off" aria-label="Port (465 or 587; leave empty for 587)" {...field('port')} /></Field>
    </div>
    <Field label="User name" hint="The full email address of the account"><input name="user" defaultValue={v.user ?? ''} autoComplete="off" maxLength={120} required {...field('user')} /></Field>
    <Field label="Password of the mail account"><input name="password" type="password" autoComplete="off" maxLength={200} required {...field('password')} /></Field>
    <Field label="Messages come from this address"><input name="from" type="email" defaultValue={v.from ?? ''} autoComplete="off" maxLength={120} required {...field('from')} /></Field>
    <Field label="Send the test message to"><input name="to" type="email" defaultValue={v.to ?? ''} autoComplete="email" maxLength={120} required {...field('to')} /></Field>
    <div className="acts"><button {...button}>Send a test message and save</button></div>
    {status}
  </form>
}
