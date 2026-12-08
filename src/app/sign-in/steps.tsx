'use client'
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react'
import { Field } from '../_ui/parts'
import { ASLEEP, useSlow } from '../slow'
import { anotherAddress, askForCode, enterCode, type Result } from './actions'
import { CODE_MS, GAP_MS, clock } from './timing'

const BAD_ADDRESS = 'Enter one email address, for example name@example.org.'
const off = (busy: boolean) => (e: { preventDefault: () => void }) => { if (busy) e.preventDefault() }
const useAction = (action: (state: Result, form: FormData) => Promise<Result>) => useActionState<Result, FormData>(action, {})

// Counts from the moment its own answer arrived (it is mounted anew for each): no server time, so no difference between addresses.
function Countdown({ children }: { children: (untilNew: number, untilEnd: number) => ReactNode }) {
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <>{children(start + GAP_MS - now, start + CODE_MS - now)}</>
}

// Sign-in in two steps, one card. Step 1 asks for the address; step 2 asks for the code. The server shows step 2 on a reload because the
// challenge cookie is there (it is there whether or not the address was known, so the page tells nothing). The address typed is kept in this
// page's state only: never in the URL or in a cookie. Without JavaScript each step is a form that posts, and the same page shows the answer.
export function SignInSteps({ next, hasChallenge }: { next?: string; hasChallenge: boolean }) {
  const [ask, askRun, asking] = useAction(askForCode)
  const [more, moreRun, moreBusy] = useAction(askForCode)
  const [again, againRun, going] = useAction(anotherAddress)
  const [entered, enterRun, entering] = useAction(enterCode)
  const [step, setStep] = useState<1 | 2>(again.done ? 1 : ask.error && !ask.asked ? 1 : ask.asked || more.asked || entered.asked || hasChallenge ? 2 : 1)
  const [note, setNote] = useState<string>()
  // The step follows the newest answer. Worked out while rendering, from the answers that changed, rather than in an effect.
  const [seen, setSeen] = useState({ ask, more, again })
  const [round, setRound] = useState(0) // a new round restarts the countdown
  if (seen.ask !== ask || seen.more !== more || seen.again !== again) {
    setSeen({ ask, more, again })
    if (again !== seen.again) setStep(1)
    else if ((ask !== seen.ask && ask.asked) || (more !== seen.more && more.asked)) { setStep(2); setRound(round + 1) }
    else if (ask !== seen.ask && ask.error) setStep(1)
  }
  const email = more.email ?? ask.email
  const emailBox = useRef<HTMLInputElement>(null)
  const codeBox = useRef<HTMLInputElement>(null)
  const autoSent = useRef(false)
  const changed = useRef(false)
  const slow = useSlow(asking || entering)

  useEffect(() => { if (entered.done) window.location.assign(next ?? '/sign-in') }, [entered, next])
  useEffect(() => { if (entered.error) { autoSent.current = false; codeBox.current?.focus() } }, [entered])
  useEffect(() => { // the focus goes to the box of the new step, but not when the page was only loaded
    if (!changed.current) { changed.current = true; return }
    (step === 2 ? codeBox : emailBox).current?.focus()
  }, [step])

  const shownAddressError = note ?? (asking ? undefined : ask.error)

  return <>
    <p className="sr" role="status">{step === 2 ? 'If this address can be used, a code is on its way to it. Enter it in the box.' : ''}</p>
    {step === 1 ? <form className="step" key="ask" action={askRun} onSubmit={off(asking)}>
      <Field label="Email address" error={shownAddressError} errorId="field-error">
        <input ref={emailBox} name="email" type="email" autoComplete="email" maxLength={120} defaultValue={email} required
          aria-invalid={shownAddressError ? true : undefined} aria-describedby={shownAddressError ? 'field-error' : undefined}
          onBlur={(e) => setNote(e.currentTarget.value && !e.currentTarget.validity.valid ? BAD_ADDRESS : undefined)}
          onChange={(e) => { if (note && e.currentTarget.validity.valid) setNote(undefined) }} />
      </Field>
      <div className="acts"><button className={asking ? 'working' : undefined} aria-disabled={asking || undefined}>{asking ? 'Sending…' : 'Send me a code'}</button></div>
      <p role="status" className="say">{asking ? <>Sending the code…{slow && ASLEEP}</> : null}</p>
    </form> : <div className="step stack" key="code">
      <h2>Enter your code</h2>
      <p>{email ? <>If <strong>{email}</strong> can be used, a code is on its way to it.</> : 'If the address you typed can be used, a code is on its way to it.'}</p>
      <form action={enterRun} onSubmit={off(entering)}>
        <Field label="Code from the email" hint="Eight digits. Spaces are fine." error={entered.error && !entering ? entered.error : undefined} errorId="field-error">
          <input ref={codeBox} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} required
            aria-invalid={entered.error ? true : undefined} aria-describedby={entered.error ? 'field-error' : undefined}
            onChange={(e) => {
              const digits = e.currentTarget.value.replace(/\D/g, '').length
              if (digits < 8) autoSent.current = false
              else if (!autoSent.current && !entering) { autoSent.current = true; e.currentTarget.form?.requestSubmit() } // pasted or suggested: sent once, the button stays
            }} />
        </Field>
        <div className="acts"><button className={entering ? 'working' : undefined} aria-disabled={entering || undefined}>{entering ? 'Signing in…' : 'Sign in'}</button></div>
        <p role="status" className="say">{entering ? <>Checking the code…{slow && ASLEEP}</> : null}</p>
      </form>
      <Countdown key={round}>{(untilNew, untilEnd) => <>
        {round > 0 && (untilEnd > 0 ? <p className="quiet timer" aria-hidden="true">This code works for another <b>{clock(untilEnd)}</b>.</p> : <p role="status" className="say bad"><b>Problem: </b>This code has ended. Press Send a new code.</p>)}
        <div className="acts again">
          {email && <form action={moreRun} onSubmit={(e) => { if (moreBusy || (round > 0 && untilNew > 0)) e.preventDefault() }}>
            <input type="hidden" name="email" value={email} />
            <button className="link" aria-disabled={moreBusy || (round > 0 && untilNew > 0) || undefined}>{moreBusy ? 'Sending…' : round > 0 && untilNew > 0 ? `Send a new code in ${clock(untilNew)}` : 'Send a new code'}</button>
          </form>}
          <form action={againRun} onSubmit={off(going)}><button className="link" aria-disabled={going || undefined}>Use another address</button></form>
        </div>
      </>}</Countdown>
      {more.asked && !moreBusy && <p className="say ok">A new code is on its way, if this address can be used.</p>}
      {more.error && !moreBusy && <p role="alert" className="say bad"><b>Problem: </b>{more.error}</p>}
      {!email && <p className="quiet">To get a new code, use another address.</p>}
    </div>}
  </>
}
