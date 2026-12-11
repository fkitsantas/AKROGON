'use client'
import { useActionState, useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { ASLEEP, startSlowTimer, useSlow } from '../slow'
import { Field } from '../_ui/parts'
import type { Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
const where = (next?: string) => (next?.startsWith('/setup') || next?.startsWith('/settings') ? next : '/setup')
// After this long the person is told that waiting is normal for a host that was asleep, and what to do if it does not end.
const LONG_MS = 20_000
const WAITING = ' Still working. A website that was asleep can need up to a minute. If nothing has changed after that, reload this page and try again: nothing has been lost.'

// One form of the wizard. The server action goes to useActionState, so the form also works without JavaScript: the answer is then
// shown in the page, with a link to carry on. With JavaScript a finished step reloads the page, which shows the next one.
// While it works the button stays focusable (aria-disabled) and a second press is ignored; what it is doing is said in the status
// paragraph, which a screen reader reads out. An error takes the focus and is tied to the fields by aria-describedby. `own`: the error is
// drawn by a field of its own (and the focus goes there), so the status paragraph does not repeat it.
function useStep(action: Run, working: string, own = false) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  const id = useId()
  const slow = useSlow(busy)
  const [long, setLong] = useState(false)
  const typed = useRef<FormData>(null) // what was typed, kept here only: the server never sends a password or a code back
  const sent = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!busy) return
    const stop = startSlowTimer(() => setLong(true), LONG_MS)
    return () => { stop(); setLong(false) }
  }, [busy])
  useEffect(() => {
    if (result.done) { // after a test email the page stays long enough to be read: it says where the email went
      const wait = setTimeout(() => window.location.assign(where(result.next)), result.sent ? 4000 : 0)
      return () => clearTimeout(wait)
    }
    if (result.error) {
      const put = () => { const saved = typed.current; if (saved) for (const el of sent.current?.elements ?? []) if (el instanceof HTMLInputElement && el.name && !el.value && !['hidden', 'checkbox', 'radio', 'file'].includes(el.type)) { const v = saved.get(el.name); if (typeof v === 'string') el.value = v } }
      put(); requestAnimationFrame(put) // React empties the boxes when the action ends
      if (!own) message.current?.focus()
    }
  }, [result, own])
  const field = (name: string) => result.error && !own && (!result.field || result.field === name)
    ? { 'aria-describedby': id, 'aria-invalid': result.field === name ? true : undefined } : {}
  const submit = (event: FormEvent) => { if (busy) return event.preventDefault(); sent.current = event.currentTarget as HTMLFormElement; typed.current = new FormData(sent.current) }
  const button = { 'aria-disabled': busy || undefined }
  const status = <p id={id} role="status" tabIndex={-1} ref={message} className={result.error && !busy && !own ? 'say bad' : 'say'}>
    {busy ? <>{working}{slow && ASLEEP}{long && WAITING}</> : <>
      {result.error && !own && <b>Problem: </b>}{!own && result.error}
      {result.link && <> <a href={result.link.href}>{result.link.text}</a>.</>}
      {result.done && <>{result.sent && <><strong>The test email was sent to {result.sent}.</strong> Open it to check that it arrived. </>}Done. Opening the next step… <a href={where(result.next)}>Continue</a></>}
    </>}
  </p>
  return { result, run, field, submit, button, status, busy }
}

/** A wizard form with one button and its answer in place. */
export function SetupForm({ action, label, working, children }: { action: Run; label: string; working: string; children?: ReactNode }) {
  const { run, submit, button, status } = useStep(action, working)
  return <form action={run} onSubmit={submit}>
    {children}
    <div className="acts"><button {...button}>{label}</button></div>
    {status}
  </form>
}

// A password box with a Show button. It is hidden again when the form is sent. It gets the id and the ties that Field gives its control.
function PasswordBox(props: InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const form = box.current?.form
    const hide = () => setShown(false)
    form?.addEventListener('submit', hide)
    return () => form?.removeEventListener('submit', hide)
  }, [])
  return <span className="se-pw">
    <input {...props} ref={box} type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} />
    <button type="button" className="plain" aria-pressed={shown} aria-controls={props.id} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
  </span>
}

// A name that cPanel made has the account name and an underscore in front of it. A name without one is probably not the full name: say so
// after the person leaves the box, as a hint and never as a refusal.
function CpanelName({ tip, ...props }: InputHTMLAttributes<HTMLInputElement> & { tip: string }) {
  const [short, setShort] = useState(false)
  const leave = (e: FocusEvent<HTMLInputElement>) => setShort(!!e.currentTarget.value && !e.currentTarget.value.includes('_'))
  return <>
    <input {...props} onBlur={leave} onInput={(e) => { if (short && e.currentTarget.value.includes('_')) setShort(false) }} aria-describedby={[props['aria-describedby'], short && `${props.id}-tip`].filter(Boolean).join(' ') || undefined} />
    {short && <span className="hint se-tip" id={`${props.id}-tip`}>{tip}</span>}
  </>
}

// The code screen has one field, and its error sits under it. "Looks complete" is a length check only: the server decides whether the code is right.
export function CodeForm({ action }: { action: Run }) {
  const { result, run, submit, button, status } = useStep(action, 'Checking the code…', true)
  const box = useRef<HTMLInputElement>(null)
  const [complete, setComplete] = useState(false)
  useEffect(() => { if (result.error) box.current?.focus() }, [result])
  return <form action={run} onSubmit={submit}>
    <Field id="code" label="Setup code" hint="One line of letters and numbers. Paste it as it is." error={result.error}>
      <input ref={box} name="code" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={200} required className="se-code" autoFocus
        onChange={(e) => setComplete(/[0-9a-f]{32}/i.test(e.currentTarget.value))} />
      <span className="se-ok" role="status">{complete ? '✓ Looks complete' : ''}</span>
    </Field>
    <div className="acts"><button {...button}>Continue</button></div>
    {status}
  </form>
}

// Everything but the password comes back after an error, so it need not be typed again. The password is never sent to the browser.
export function DatabaseForm({ action, address }: { action: Run; address: string }) {
  const { result, run, field, submit, button, status } = useStep(action, 'Checking the database. This can take a few seconds…')
  const v = result.values ?? {}
  const tip = 'cPanel names usually look like account_lodge. Check that you typed the full name.'
  const again = result.error ? 'Type the password again.' : undefined
  return <form action={run} onSubmit={submit}>
    <input type="hidden" name="address" value={address} />
    <fieldset className="pick">
      <legend>Kind of database</legend>
      <label><input type="radio" name="server" value="mysql" defaultChecked={v.server !== 'postgres'} {...field('server')} /> MariaDB or MySQL (cPanel calls both &ldquo;MySQL&rdquo;)</label>
      <label><input type="radio" name="server" value="postgres" defaultChecked={v.server === 'postgres'} /> PostgreSQL</label>
    </fieldset>
    <Field label="Database name" hint={<>The full name, with the account prefix, as cPanel lists it, such as <code>account_lodge</code></>}><CpanelName tip={tip} name="dbname" defaultValue={v.dbname ?? ''} autoComplete="off" maxLength={64} required {...field('dbname')} /></Field>
    <Field label="Database user" hint="The full name, with the account prefix"><CpanelName tip={tip} name="user" defaultValue={v.user ?? ''} autoComplete="off" maxLength={80} required {...field('user')} /></Field>
    <Field label="Password of that user" hint={again ?? 'Kept in a private file on your hosting account, and never shown again'}><PasswordBox name="password" maxLength={200} required {...field('password')} /></Field>
    <details className="how sheet" open={v.server === 'postgres' || (!!result.error && ['host', 'port', undefined].includes(result.field)) || undefined}>
      <summary>Server and port (most hosts need no change)</summary>
      <div className="two">
        <Field label="Database server" hint="Usually localhost"><input name="host" defaultValue={v.host ?? 'localhost'} autoComplete="off" required {...field('host')} /></Field>
        <Field label="Port" hint="Usually empty"><input name="port" inputMode="numeric" defaultValue={v.port ?? ''} autoComplete="off" {...field('port')} /></Field>
      </div>
    </details>
    <div className="acts"><button {...button}>Check the database and save</button></div>
    {status}
  </form>
}

// A mail account has an address, and the rest follows from it: the server is usually mail.<its domain>, the sender is the account, and the test goes to the
// person. Only empty boxes are filled, once the address is typed, and the person can change any of them.
const fill = (form: HTMLFormElement | null) => {
  const address = String((form?.elements.namedItem('user') as HTMLInputElement | null)?.value ?? '').trim()
  const domain = address.split('@')[1]
  if (!form || !domain) return
  for (const [name, value] of [['host', `mail.${domain}`], ['from', address], ['to', address]] as const) {
    const box = form.elements.namedItem(name)
    if (box instanceof HTMLInputElement && !box.value) box.value = value
  }
}

// The setup step that tests the lodge's email: fills in the usual server names from the address, sends one message.
export function EmailForm({ action }: { action: Run }) {
  const { result, run, field, submit, button, status } = useStep(action, 'Sending the test email. This can take up to a minute…')
  const v = result.values ?? {}
  return <form action={run} onSubmit={(e) => { fill(e.currentTarget); submit(e) }}>
    <Field label="Email address of the account" hint={<>The account you made in cPanel, for example <code>akrogon@your-lodge.org</code></>}><input name="user" inputMode="email" defaultValue={v.user ?? ''} autoComplete="off" maxLength={120} required onBlur={(e) => fill(e.currentTarget.form)} {...field('user')} /></Field>
    <Field label="Password of that account" hint={result.error ? 'Type the password again.' : undefined}><PasswordBox name="password" maxLength={200} required {...field('password')} /></Field>
    <Field label="Send the test email to" hint="Use an address you can open now"><input name="to" type="email" defaultValue={v.to ?? ''} autoComplete="email" maxLength={120} required {...field('to')} /></Field>
    <details className="how sheet" open={!!result.error || !!v.host || undefined}>
      <summary>Server, port and sender (filled in from the address)</summary>
      <div className="two">
        <Field label="Outgoing mail server" hint="For example mail.your-lodge.org"><input name="host" defaultValue={v.host ?? ''} autoComplete="off" {...field('host')} /></Field>
        <Field label="Port" hint="465 or 587"><input name="port" inputMode="numeric" placeholder="587" defaultValue={v.port ?? ''} autoComplete="off" {...field('port')} /></Field>
      </div>
      <Field label="Messages come from this address"><input name="from" type="email" defaultValue={v.from ?? ''} autoComplete="off" maxLength={120} {...field('from')} /></Field>
    </details>
    <div className="acts"><button {...button}>Send a test email and save</button></div>
    {status}
  </form>
}

// What the installation runs. Every box is on the page whatever is chosen, so the form works without script; the server reads only the boxes of the bodies chosen. The
// answer keeps what was typed. The way the blue and the red meet matters only for both.
export function BodiesForm({ action }: { action: Run }) {
  const { result, run, field, submit, button, status } = useStep(action, 'Saving…')
  const v = result.values ?? {}
  return <form action={run} onSubmit={submit}>
    <fieldset className="pick">
      <legend>This installation runs</legend>
      <label><input type="radio" name="run" value="lodge" defaultChecked={!v.run || v.run === 'lodge'} {...field('run')} /> A lodge</label>
      <label><input type="radio" name="run" value="chapter" defaultChecked={v.run === 'chapter'} /> A chapter</label>
      <label><input type="radio" name="run" value="both" defaultChecked={v.run === 'both'} /> A lodge and its chapter</label>
    </fieldset>
    <p className="quiet">Fill in the boxes of what you run. You can add or take away a chapter later in Settings.</p>
    <div className="two for-lodge">
      <Field label="Name of the lodge" hint="For example Lodge of Fidelity"><input name="lodgeName" defaultValue={v.lodgeName ?? ''} maxLength={120} autoComplete="off" {...field('lodgeName')} /></Field>
      <Field label="Number of the lodge" hint="For example No. 3"><input name="lodgeNumber" defaultValue={v.lodgeNumber ?? ''} maxLength={16} autoComplete="off" {...field('lodgeNumber')} /></Field>
    </div>
    <div className="two for-chapter">
      <Field label="Name of the chapter" hint="For example Chapter of Fidelity"><input name="chapterName" defaultValue={v.chapterName ?? ''} maxLength={120} autoComplete="off" {...field('chapterName')} /></Field>
      <Field label="Number of the chapter" hint="For example No. 3"><input name="chapterNumber" defaultValue={v.chapterNumber ?? ''} maxLength={16} autoComplete="off" {...field('chapterNumber')} /></Field>
    </div>
    <details className="how sheet" open={v.run === 'both' || undefined}>
      <summary>Only for a lodge and its chapter</summary>
      <Field label="A name for both" hint="Shown at the top of the menu for a person who belongs to both. Leave empty to use the lodge’s name."><input name="sharedName" defaultValue={v.sharedName ?? ''} maxLength={120} autoComplete="off" {...field('sharedName')} /></Field>
      <fieldset className="pick">
        <legend>How the blue of the lodge and the red of the chapter meet</legend>
        <label><input type="radio" name="joinStyle" value="soft" defaultChecked={v.joinStyle !== 'line'} /> A soft edge, where one colour fades into the other</label>
        <label><input type="radio" name="joinStyle" value="line" defaultChecked={v.joinStyle === 'line'} {...field('joinStyle')} /> A thin gold line between them</label>
      </fieldset>
    </details>
    <div className="acts"><button {...button}>Save and continue</button></div>
    {status}
  </form>
}
