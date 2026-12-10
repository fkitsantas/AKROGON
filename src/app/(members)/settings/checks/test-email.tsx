'use client'
import { useActionState } from 'react'
import { ActionButton } from '../../../_ui/ActionButton'
import { testEmail, type MailAnswer } from '../actions'

// Sends one test email. The answer is written where the person is looking, in words, and is a live region that exists before its text.
// Without JavaScript it is a plain form, and the answer is in the page that comes back.
export function TestEmail() {
  const [answer, run] = useActionState<MailAnswer, FormData>(testEmail, {})
  return <form action={run}>
    <div className="acts"><ActionButton working="Sending the test email…">Send a test email</ActionButton></div>
    <p role={answer.text && !answer.ok ? 'alert' : 'status'} className={answer.ok ? 'say ok' : answer.text ? 'say bad' : 'say'}>{answer.text && !answer.ok && <b>Problem: </b>}{answer.text}</p>
  </form>
}
