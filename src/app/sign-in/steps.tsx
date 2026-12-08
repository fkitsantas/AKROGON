'use client'
import { useActionState, useEffect, useRef, useState } from 'react'
import { Field } from '../_ui/parts'
import { ASLEEP, useSlow } from '../slow'
import { anotherAddress, askForCode, enterCode, type Result } from './actions'
import { BAD_ADDRESS, RULE } from './words'

const off = (busy: boolean) => (e: { preventDefault: () => void }) => { if (busy) e.preventDefault() }
const useAction = (action: (state: Result, form: FormData) => Promise<Result>) => useActionState<Result, FormData>(action, {})

// Sign-in in two steps, one card. Step 1 asks for the address; step 2 asks for the code. The server shows step 2 on a reload because the
// challenge cookie is there (it is there whether or not the address was known, so the page tells nothing). The address typed is kept in this
// page's state only: never in the URL or in a cookie. Without JavaScript each step is a form that posts, and the same page shows the answer.
// What it says is true for every address and says nothing about one: a code is sent only if the address can be used, and there are limits (RULE).
export function SignInSteps({ next, hasChallenge }: { next?: string; hasChallenge: boolean }) {
  const [ask, askRun, asking] = useAction(askForCode)
  const [more, moreRun, moreBusy] = useAction(askForCode)
  const [again, againRun, going] = useAction(anotherAddress)
  const [entered, enterRun, entering] = useAction(enterCode)
  const [step, setStep] = useState<1 | 2>(again.done ? 1 : ask.error && !ask.asked ? 1 : ask.asked || more.asked || entered.asked || hasChallenge ? 2 : 1)
  const [note, setNote] = useState<string>()
  // The step follows the newest answer. Worked out while rendering, from the answers that changed, rather than in an effect.
  const [seen, setSeen] = useState({ ask, more, again })
  if (seen.ask !== ask || seen.more !== more || seen.again !== again) {
    setSeen({ ask, more, again })
    if (again !== seen.again) setStep(1)
    else if ((ask !== seen.ask && ask.asked) || (more !== seen.more && more.asked)) setStep(2)
    else if (ask !== seen.ask && ask.error) setStep(1)
  }
  const email = more.email ?? ask.email
  const emailBox = useRef<HTMLInputElement>(null)
  const codeBox = useRef<HTMLInputElement>(null)
  const changed = useRef(false)
  const slow = useSlow(asking || entering || moreBusy)

  useEffect(() => { if (entered.done) window.location.assign(next ?? '/sign-in') }, [entered, next])
  useEffect(() => { if (entered.error) codeBox.current?.focus() }, [entered])
  useEffect(() => { if (ask.error && !ask.asked) emailBox.current?.focus() }, [ask])
  useEffect(() => { // the focus goes to the box of the new step, but not when the page was only loaded
    if (!changed.current) { changed.current = true; return }
    (step === 2 ? codeBox : emailBox).current?.focus()
  }, [step])

  const addressError = note ?? (asking ? undefined : ask.error)
  const wait = (what: string) => <>{what}{slow && ASLEEP}</>

  return step === 1 ? <form className="step stack" key="ask" action={askRun} onSubmit={off(asking)}>
    <p className="quiet">Step 1 of 2</p>
    <Field label="Your email address" error={addressError}>
      <input ref={emailBox} name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} inputMode="email" maxLength={120} defaultValue={email} required
        onBlur={(e) => setNote(e.currentTarget.value && !e.currentTarget.validity.valid ? BAD_ADDRESS : undefined)}
        onChange={(e) => { if (note && e.currentTarget.validity.valid) setNote(undefined) }} />
    </Field>
    <div className="acts"><button className={asking ? 'working' : undefined} aria-disabled={asking || undefined}>{asking ? 'Sending…' : 'Send me a code'}</button></div>
    <p role="status" className="say">{asking ? wait('Sending the code. This can take up to a minute.') : null}</p>
  </form> : <div className="step stack" key="code">
    <p className="quiet">Step 2 of 2</p>
    <h2>Enter your code</h2>
    <p>{email ? <>If <strong>{email}</strong> can be used, a code is on its way.</> : 'If the address you typed can be used, a code is on its way.'} {RULE}</p>
    <form action={againRun} onSubmit={off(going)}><button className="link" aria-disabled={going || undefined}>Use a different address</button></form>
    <form className="stack" action={enterRun} onSubmit={off(entering)}>
      <Field label="Code from the email" hint="Eight numbers. Spaces are fine." error={entered.error && !entering ? entered.error : undefined}>
        <input ref={codeBox} name="code" inputMode="numeric" pattern="[0-9 ]*" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={12} required />
      </Field>
      <div className="acts"><button className={entering ? 'working' : undefined} aria-disabled={entering || undefined}>{entering ? 'Signing in…' : 'Sign in'}</button></div>
      <p role="status" className="say">{entering ? wait('Checking the code.') : entered.done ? 'You are signed in. Opening your page…' : null}</p>
    </form>
    {email && <form action={moreRun} onSubmit={off(moreBusy)}>
      <input type="hidden" name="email" value={email} />
      <button className="link" aria-disabled={moreBusy || undefined}>Send a new code</button>
    </form>}
    <p role="status" className="say">{moreBusy ? wait('Sending the code. This can take up to a minute.') : more.asked ? 'If this address can be used, a new code is on its way. Use only the newest email.' : null}</p>
    {more.error && !moreBusy && <p role="alert" className="say bad"><b>Problem: </b>{more.error}</p>}
    {!email && <p className="quiet">To get a new code, use a different address.</p>}
  </div>
}
