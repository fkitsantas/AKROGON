'use client'
import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Field } from '../_ui/parts'
import { ASLEEP, useSlow } from '../slow'
import { anotherAddress, askForCode, enterCode, type Result } from './actions'
import { BAD_ADDRESS, GAP_MS, HINT } from './words'

const off = (busy: boolean) => (e: { preventDefault: () => void }) => { if (busy) e.preventDefault() }
const useAction = (action: (state: Result, form: FormData) => Promise<Result>) => useActionState<Result, FormData>(action, {})
const calm = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

// "Send a new code": a quiet button that shows when it can be used. The page counts from its own sending (it is mounted anew for each), so the
// count is the same for every address; the server's rule is the real one. The ticking number is hidden from a screen reader, which is told once.
function Resend({ email, run, busy, counting }: { email: string; run: (form: FormData) => void; busy: boolean; counting: boolean }) {
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  const left = counting ? start + GAP_MS - now : 0
  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => setNow(Date.now()), 1000)
    return () => clearTimeout(timer)
  }, [left, now])
  return <form action={run} onSubmit={(e) => { if (busy || left > 0) e.preventDefault() }}>
    <input type="hidden" name="email" value={email} />
    <button className="link" aria-disabled={busy || left > 0 || undefined}>{busy ? 'Sending…' : 'Send a new code'}{left > 0 && <span className="ticker" aria-hidden="true">&nbsp;in {clock(left)}</span>}</button>
    <span className="sr" role="status">{counting && left <= 0 ? 'You can ask for a new code now.' : ''}</span>
  </form>
}

// Sign-in in two steps, one card, the same size in both. Step 1 asks for the address; step 2 asks for the code. The server shows step 2 on a
// reload because the challenge cookie is there (it is there whether or not the address was known, so the page tells nothing). The address typed
// is kept in this page's state only: never in the URL or in a cookie. Without JavaScript each step is a form that posts, and the same page
// shows the answer. What it says is true for every address and says nothing about one. `h1`: this component draws the page's one heading.
// shortcut: the code box is formatted as it is typed and the caret goes to the end when a space is added; upgrade only if that is reported.
export function SignInSteps({ next, hasChallenge, h1, recovery }: { next?: string; hasChallenge: boolean; h1?: boolean; recovery?: ReactNode }) {
  const [ask, askRun, asking] = useAction(askForCode)
  const [more, moreRun, moreBusy] = useAction(askForCode)
  const [again, againRun, going] = useAction(anotherAddress)
  const [entered, enterRun, entering] = useAction(enterCode)
  const [step, setStep] = useState<1 | 2>(again.done ? 1 : ask.error && !ask.asked ? 1 : ask.asked || more.asked || entered.asked || hasChallenge ? 2 : 1)
  const [way, setWay] = useState<'fwd' | 'back'>('fwd')
  const [shown, setShown] = useState<'hint' | 'error' | 'resent' | 'unavailable'>(entered.error ? 'error' : more.asked ? 'resent' : more.error ? 'unavailable' : 'hint')
  const [round, setRound] = useState(0) // a new round restarts the countdown
  const [note, setNote] = useState<string>()
  const [auto, setAuto] = useState(false)
  const [email, setEmail] = useState(more.email ?? ask.email) // the address of the answer that came last
  // The step and the line follow the newest answer. Worked out while rendering, from the answers that changed, rather than in an effect.
  const [seen, setSeen] = useState({ ask, more, again, entered })
  if (seen.ask !== ask || seen.more !== more || seen.again !== again || seen.entered !== entered) {
    setSeen({ ask, more, again, entered })
    if (more !== seen.more && more.email) setEmail(more.email)
    else if (ask !== seen.ask && ask.email) setEmail(ask.email)
    if (again !== seen.again) { setStep(1); setWay('back') }
    else if ((ask !== seen.ask && ask.asked) || (more !== seen.more && more.asked)) { setStep(2); setWay('fwd'); setRound(round + 1); setShown(more !== seen.more ? 'resent' : 'hint') }
    else if (ask !== seen.ask && ask.error) setStep(1)
    else if (entered !== seen.entered && entered.error) setShown('error')
    else if (more !== seen.more && more.error) setShown('unavailable')
  }
  const id = useId()
  const emailBox = useRef<HTMLInputElement>(null)
  const codeBox = useRef<HTMLInputElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  const changed = useRef(false)
  const lastSent = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const slow = useSlow(asking || entering || moreBusy)

  useEffect(() => {
    if (!entered.done) return
    const timer = setTimeout(() => window.location.assign(next ?? '/sign-in'), calm() ? 0 : 600) // the tick on the button is seen first
    return () => clearTimeout(timer)
  }, [entered, next])
  useEffect(() => { // a wrong code stays in the box, selected, so one digit can be corrected
    const box = codeBox.current
    if (!entered.error || !box) return
    const put = () => { if (box.value && box.value !== lastSent.current) return; box.value = lastSent.current; box.focus(); box.select() } // not over what has been typed since
    put(); const frame = requestAnimationFrame(put)
    box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake')
    return () => cancelAnimationFrame(frame)
  }, [entered])
  useEffect(() => { if (ask.error && !ask.asked) emailBox.current?.focus() }, [ask])
  useEffect(() => { // the focus goes to the box of the new step, but not when the page was only loaded
    if (!changed.current) { changed.current = true; return }
    (step === 2 ? codeBox : emailBox).current?.focus()
  }, [step])
  useEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => { // the card's height follows the change
    const el = wrap.current
    if (!el) return
    const now = el.offsetHeight
    if (height.current && height.current !== now && !calm() && el.animate) {
      el.style.overflow = 'hidden'
      el.animate([{ height: `${height.current}px` }, { height: `${now}px` }], { duration: 200, easing: 'ease-out' }).finished.then(() => { el.style.overflow = '' }, () => { el.style.overflow = '' })
    }
    height.current = now
  })

  const onCode = (e: FormEvent<HTMLInputElement>) => {
    const box = e.currentTarget
    const digits = box.value.replace(/\D/g, '').slice(0, 8)
    const text = digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits
    if (box.value !== text) box.value = text
    clearTimeout(timer.current)
    if (digits.length === 8 && text !== lastSent.current && !entering) { // typed, pasted or suggested: sent once, after a moment; the button stays
      setAuto(true)
      timer.current = setTimeout(() => { setAuto(false); box.form?.requestSubmit() }, 300)
    } else setAuto(false)
  }

  const addressError = note ?? (asking ? undefined : ask.error)
  const wait = (what: string) => <>{what}{slow && ASLEEP}</>
  const line = auto || entering ? wait('Checking the code…')
    : entered.done ? 'You are signed in. Opening your page…'
    : moreBusy ? wait('Sending the code. This can take up to a minute.')
    : shown === 'error' && entered.error ? entered.error
    : shown === 'unavailable' && more.error ? more.error
    : shown === 'resent' ? 'If this address can be used, a new code is on its way.'
    : HINT
  const bad = shown === 'error' && !!entered.error && !entering && !auto

  return <div ref={wrap}>
    <p className="sr" role="status">{step === 2 ? 'Check your email. If this address can be used, a code is on its way.' : ''}</p>
    {step === 1 ? <div className={`step signin ${way}`} key="ask">
      {h1 && <h1>Sign in</h1>}
      <form action={askRun} onSubmit={off(asking)}>
      <Field label="Your email address" error={addressError}>
        <input ref={emailBox} name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} inputMode="email" maxLength={120} defaultValue={email} required
          onBlur={(e) => setNote(e.currentTarget.value && !e.currentTarget.validity.valid ? BAD_ADDRESS : undefined)}
          onChange={(e) => { if (note && e.currentTarget.validity.valid) setNote(undefined) }} />
      </Field>
      <button className={asking ? 'working' : undefined} aria-disabled={asking || undefined}>{asking ? 'Sending…' : 'Send me a code'}</button>
      <p role="status" className="say">{asking ? wait('Sending the code. This can take up to a minute.') : null}</p>
      </form>
      {recovery}
    </div> : <div className={`step signin ${way}`} key="code">
      <form action={againRun} onSubmit={off(going)}><button className="link back" aria-disabled={going || undefined}>Change address</button></form>
      {h1 ? <h1>Check your email</h1> : <h3>Check your email</h3>}
      <p>{email ? <>If <strong>{email}</strong> can be used, a code is on its way.</> : 'If the address you typed can be used, a code is on its way.'}</p>
      <form action={enterRun} onSubmit={(e) => { if (entering) e.preventDefault(); else lastSent.current = codeBox.current?.value ?? '' }}>
        <div className="field">
          <label htmlFor={`${id}-code`}>Your eight-digit code</label>
          <input ref={codeBox} id={`${id}-code`} className="codebox" name="code" inputMode="numeric" pattern="[0-9 ]*" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={12} placeholder="0000 0000" required
            aria-invalid={bad || undefined} aria-describedby={`${id}-state`} onInput={onCode} />
          <p id={`${id}-state`} role="status" aria-live={bad ? 'off' : 'polite'} className={bad ? 'say bad state' : 'say state quiet'}>{bad && <b className="sr">Problem: </b>}{line}</p>
        </div>
        <button className={entered.done ? 'tick' : entering ? 'working' : undefined} aria-disabled={entering || entered.done || undefined}>{entered.done ? 'Signed in ✓' : entering ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="row">
        {email && <Resend key={round} email={email} run={moreRun} busy={moreBusy} counting={round > 0} />}
        {recovery}
      </div>
      {!email && <p className="quiet">To get a new code, change the address.</p>}
    </div>}
  </div>
}
