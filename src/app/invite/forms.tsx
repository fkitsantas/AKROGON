'use client'
import { usePathname } from 'next/navigation'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import { ActionButton } from '../_ui/ActionButton'
import { Confirm, Notice } from '../_ui/parts'
import { acceptAction, declineAction, type Result } from './actions'

// The two answers to an invitation. After one of them the link is used up, so this form keeps its own answer and shows it in place of the buttons.
// `intro`: the heading and the facts, `after`: the small print. Both go once the person has answered, so the old explanation never stands above the answer.
export function InviteAnswer({ token, office, intro, after }: { token: string; office: string; intro: ReactNode; after: ReactNode }) {
  const [accepted, accept] = useActionState<Result, FormData>(acceptAction, {})
  const [declined, decline] = useActionState<Result, FormData>(declineAction, {})
  const here = usePathname()
  const message = useRef<HTMLParagraphElement>(null)
  const done = accepted.done ?? declined.done
  const error = accepted.error ?? declined.error
  const signIn = accepted.signIn ?? declined.signIn
  const heading = useRef<HTMLDivElement>(null)
  useEffect(() => { if (done) heading.current?.focus(); else if (error) message.current?.focus() }, [done, error])
  if (done) return <div ref={heading} tabIndex={-1}>
    <h1>Your answer</h1>
    {done === 'accepted'
      ? <Notice tone="ok" label="You have accepted." role="status">Nothing changes for you yet: the lodge will make you the holder of {office} when it completes the handover, and you will have a notice. You will not be asked again. <a href="/notices">Your notices</a></Notice>
      : <Notice tone="info" label="You have declined." role="status">The lodge has been told. Nobody was given access.</Notice>}
  </div>
  return <>
    {intro}
    <form action={accept}>
      <input type="hidden" name="token" value={token} />
      <ActionButton working="Accepting…">Accept the office of {office}</ActionButton>
    </form>
    <Confirm summary="Decline…">
      <p>Declining ends the invitation. You cannot undo it: the lodge would have to start again.</p>
      <form action={decline}>
        <input type="hidden" name="token" value={token} />
        <ActionButton working="Declining…" className="danger">Decline the office of {office}</ActionButton>
      </form>
    </Confirm>
    <p role="status" tabIndex={-1} ref={message} aria-live={error ? 'off' : undefined} className={error ? 'say bad' : 'say'}>
      {error && <><b>Problem: </b>{error}{signIn && <> <a href={here}>Sign in again</a></>}</>}
    </p>
    {after}
  </>
}
