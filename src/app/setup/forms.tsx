'use client'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import type { Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
// One form of the wizard. The server action goes to useActionState, so the form also works without JavaScript (the page then shows
// where things stand). A finished step reloads the page, which shows the next one; an error is announced and takes the focus.
function useStep(action: Run) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (result.done) window.location.assign(result.next?.startsWith('/setup') || result.next?.startsWith('/settings') ? result.next : '/setup')
    else if (result.error) message.current?.focus()
  }, [result])
  return { result, run, busy, message }
}

export function SetupForm({ action, label, busyLabel, children }: { action: Run; label: string; busyLabel?: string; children?: ReactNode }) {
  const { result, run, busy, message } = useStep(action)
  return <form action={run}>
    {children}
    <p><button disabled={busy}>{busy ? (busyLabel ?? label) : label}</button></p>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}

// Everything but the password comes back after an error, so it need not be typed again. The password is never sent to the browser.
export function DatabaseForm({ action, address }: { action: Run; address: string }) {
  const { result, run, busy, message } = useStep(action)
  const v = result.values ?? {}
  return <form action={run}>
    <input type="hidden" name="address" value={address} />
    <fieldset>
      <legend>Kind of database</legend>
      <p><label><input type="radio" name="server" value="mysql" defaultChecked={v.server !== 'postgres'} /> MariaDB or MySQL (cPanel calls both &ldquo;MySQL&rdquo;)</label></p>
      <p><label><input type="radio" name="server" value="postgres" defaultChecked={v.server === 'postgres'} /> PostgreSQL</label></p>
    </fieldset>
    <p><label>Database server <input name="host" defaultValue={v.host ?? 'localhost'} autoComplete="off" required /></label></p>
    <p><label>Port (leave empty if you do not know) <input name="port" inputMode="numeric" defaultValue={v.port ?? ''} autoComplete="off" /></label></p>
    <p><label>Database name <input name="dbname" defaultValue={v.dbname ?? ''} autoComplete="off" maxLength={64} required /></label></p>
    <p><label>Database user <input name="user" defaultValue={v.user ?? ''} autoComplete="off" maxLength={80} required /></label></p>
    <p><label>Password of that user <input name="password" type="password" autoComplete="off" maxLength={200} /></label></p>
    <p><button disabled={busy}>{busy ? 'Trying the database…' : 'Try the database and save'}</button></p>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}

export function EmailForm({ action }: { action: Run }) {
  const { result, run, busy, message } = useStep(action)
  const v = result.values ?? {}
  return <form action={run}>
    <p><label>Mail server <input name="host" defaultValue={v.host ?? ''} autoComplete="off" required /></label></p>
    <p><label>Port (465 or 587; leave empty for 587) <input name="port" inputMode="numeric" defaultValue={v.port ?? ''} autoComplete="off" /></label></p>
    <p><label>User name of the mail account <input name="user" defaultValue={v.user ?? ''} autoComplete="off" maxLength={120} required /></label></p>
    <p><label>Password of the mail account <input name="password" type="password" autoComplete="off" maxLength={200} required /></label></p>
    <p><label>Messages come from this address <input name="from" type="email" defaultValue={v.from ?? ''} autoComplete="off" maxLength={120} required /></label></p>
    <p><label>Send the test message to <input name="to" type="email" defaultValue={v.to ?? ''} autoComplete="email" maxLength={120} required /></label></p>
    <p><button disabled={busy}>{busy ? 'Sending the test message…' : 'Send a test message and save'}</button></p>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}
