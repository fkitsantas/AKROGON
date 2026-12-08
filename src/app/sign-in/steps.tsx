'use client'
import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Field } from '../_ui/parts'
import { say } from '../_ui/say'
import { ASLEEP, useSlow } from '../slow'
import { anotherAddress, askForCode, enterCode, type Result } from './actions'
import { AGAIN, BAD_ADDRESS, GAP_MS, HINT, LASTS } from './words'

const off = (busy: boolean) => (e: { preventDefault: () => void }) => { if (busy) e.preventDefault() }
const useAction = (action: (state: Result, form: FormData) => Promise<Result>) => useActionState<Result, FormData>(action, {})
const calm = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

// "Send a new code": a quiet button that shows when it can be used. The page counts from its own sending (it is mounted anew for each), so the
// count is the same for every address; the server's rule is the real one. The ticking number is hidden from a screen reader, which is told once.
function Resend({ email, run, busy, counting, round }: { email: string; run: (form: FormData) => void; busy: boolean; counting: boolean; round: number }) {
  const [left, setLeft] = useState(counting ? GAP_MS : 0)
  useEffect(() => { // a new sending (a new round) starts the count again in this same button, so the focus stays where it is
    if (!counting) return
    const end = Date.now() + GAP_MS
    let timer: ReturnType<typeof setTimeout>
    const tick = () => { const rest = end - Date.now(); setLeft(rest); if (rest > 0) timer = setTimeout(tick, 1000) }
    timer = setTimeout(tick, 0)
    return () => clearTimeout(timer)
  }, [counting, round])
  return <form action={run} onSubmit={(e) => { if (busy || left > 0) e.preventDefault(); if (!busy && left > 0) say(`A new code can be asked for in ${clock(left)}.`) }}>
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
  const [stale, setStale] = useState(false) // after a wrong code nothing is sent by itself until a new code is asked for
  const [typed, setTyped] = useState(false) // the person has typed since the last answer: the old error goes
  const [edited, setEdited] = useState(false) // the same for the code: a wrong code's message goes when the person types again
  const js = useSyncExternalStore(() => () => {}, () => true, () => false) // false while the server draws it and without script: the hint about the eighth digit is a thing script does
  const [email, setEmail] = useState(more.email ?? ask.email) // the address of the answer that came last
  // The step and the line follow the newest answer. Worked out while rendering, from the answers that changed, rather than in an effect.
  const [seen, setSeen] = useState({ ask, more, again, entered })
  if (seen.ask !== ask || seen.more !== more || seen.again !== again || seen.entered !== entered) {
    setSeen({ ask, more, again, entered })
    if (more !== seen.more && more.email) setEmail(more.email)
    else if (ask !== seen.ask && ask.email) setEmail(ask.email)
    if (ask !== seen.ask) setTyped(false)
    if (entered !== seen.entered) setEdited(false)
    if (entered !== seen.entered && entered.error) setStale(true)
    if ((ask !== seen.ask && ask.asked) || (more !== seen.more && more.asked)) setStale(false)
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
  const pressing = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const slow = useSlow(asking || entering || moreBusy)

  useEffect(() => {
    if (!entered.done) return
    // Not cancelled when this unmounts: the answer redraws the page as the signed-in page, which removes this form, and the person must still be taken on.
    setTimeout(() => window.location.assign(next ?? '/home'), 0)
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
    setEdited(true)
    const digits = box.value.replace(/\D/g, '').slice(0, 8)
    const text = digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits
    if (box.value !== text) { // the caret stays after the same digit, so correcting one in the middle does not move it
      const before = box.value.slice(0, box.selectionStart ?? box.value.length).replace(/\D/g, '').length
      const at = before > 4 ? before + 1 : before
      box.value = text
      if (document.activeElement === box) box.setSelectionRange(at, at)
    }
    clearTimeout(timer.current)
    if (digits.length === 8 && !stale && text !== lastSent.current && !entering) { // typed, pasted or suggested: sent once, after a moment; the button stays
      setAuto(true)
      timer.current = setTimeout(() => { setAuto(false); box.form?.requestSubmit() }, 300)
    } else setAuto(false)
  }

  const unavailable = ask.error && ask.error !== BAD_ADDRESS ? ask.error : undefined // not a fault of the address: not marked on the box
  const addressError = note ?? (asking || typed ? undefined : ask.error === BAD_ADDRESS ? ask.error : undefined)
  const wait = (what: string) => <>{what}{slow && ASLEEP}</>
  const line = auto || entering ? wait('Checking the code…')
    : entered.done ? 'You are signed in. Opening your page…'
    : moreBusy ? wait('Sending the code. This can take up to a minute.')
    : shown === 'error' && entered.error && !edited ? `${entered.error} ${AGAIN}`
    : shown === 'unavailable' && more.error ? more.error
    : shown === 'resent' ? 'If this address can be used, a new code is on its way.'
    : js ? HINT : ''
  const bad = shown === 'error' && !!entered.error && !entering && !auto && !edited

  return <div ref={wrap}>
    {step === 1 ? <div className={`step signin ${way}`} key="ask">
      {h1 && <h1>Sign in</h1>}
      <form action={askRun} noValidate onSubmit={(e) => { // our own words at the box, not the browser's bubble; the server checks again
        if (asking) return e.preventDefault()
        const box = emailBox.current
        if (box && (!box.value.trim() || !box.validity.valid)) { e.preventDefault(); setNote(box.value.trim() ? BAD_ADDRESS : 'Type your email address.'); box.focus() }
      }}>
      <Field label="Your email address" error={addressError}>
        <input ref={emailBox} name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} inputMode="email" maxLength={120} defaultValue={email} required
          onFocus={() => { pressing.current = false }} onBlur={(e) => { if (!pressing.current) setNote(e.currentTarget.value && !e.currentTarget.validity.valid ? BAD_ADDRESS : undefined) }} // not while the button is being pressed with a pointer: the error would move it from under the finger (Tab to it is a plain leaving)
          onChange={(e) => { setTyped(true); if (note && e.currentTarget.validity.valid) setNote(undefined) }} />
      </Field>
      <button className={asking ? 'working' : undefined} aria-disabled={asking || undefined} onPointerDown={() => { pressing.current = true }} onPointerUp={() => { pressing.current = false }} onPointerCancel={() => { pressing.current = false }}>{asking ? 'Sending…' : 'Send me a code'}</button>
      <p role="status" className={unavailable && !asking && !typed ? 'say bad' : 'say'}>{asking ? wait('Sending the code. This can take up to a minute.') : typed ? null : unavailable ? <><b>Problem: </b>{unavailable}</> : null}</p>
      </form>
      {recovery}
    </div> : <div className={`step signin ${way}`} key="code">
      <form action={againRun} onSubmit={off(going)}><button className="link back" aria-disabled={going || undefined}>Change address</button></form>
      {h1 ? <h1>Check your email</h1> : <h3>Check your email</h3>}
      <p id={`${id}-sent`}>{email ? <>If <strong>{email}</strong> can be used, a code is on its way.</> : 'If the address you typed can be used, a code is on its way.'} {LASTS}</p>
      <form action={enterRun} onSubmit={(e) => { if (entering) e.preventDefault(); else lastSent.current = codeBox.current?.value ?? '' }}>
        <div className="field">
          <label htmlFor={`${id}-code`}>Your eight-digit code</label>
          <input ref={codeBox} id={`${id}-code`} className="codebox" name="code" inputMode="numeric" pattern="[0-9 ]*" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={12} placeholder="0000 0000" required
            aria-invalid={bad || undefined} aria-describedby={`${id}-sent ${id}-state`} onInput={onCode} />
          <p id={`${id}-state`} role="status" aria-live={bad ? 'off' : 'polite'} className={bad ? 'say bad state' : 'say state quiet'}>{bad && <b className="sr">Problem: </b>}{line}</p>
        </div>
        <button className={entered.done ? 'tick' : entering ? 'working' : undefined} aria-disabled={entering || entered.done || undefined}>{entered.done ? 'Signed in ✓' : entering ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="row">
        {email && <Resend round={round} email={email} run={moreRun} busy={moreBusy} counting={round > 0} />}
        {recovery}
      </div>
      {!email && <p className="quiet">To get a new code, change the address.</p>}
    </div>}
  </div>
}
