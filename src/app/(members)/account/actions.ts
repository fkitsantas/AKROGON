'use server'
import { cookies } from 'next/headers'
import { answering, type Answer } from '../../_ui/answer'
import { endOtherSessions, endOwnSession } from '../../../modules/auth/sessions'
import { setAppearOffline } from '../../../modules/presence/service'
import { SESSION_COOKIE, requirePerson } from '../../../modules/auth/session'

// No redirect() here (it can leak the session cookie on shared hosts): the answer says what happened, and the page is drawn again, so the list is as it is now.
// Both act on the signed-in person's own sessions only, and the service decides that itself. One action for the page's forms: `what` says which.
export type Result = Answer
const MESSAGES = { FORBIDDEN: 'This did not work. If you are signed out, sign in again and try again.' }

/**
 * Ends every other session, or one of the signed-in person's own (`what` is 'others' or 'one'). Permission: any signed-in person (requirePerson);
 * the service limits the change to their own sessions. Clears this browser's cookie when it ends this browser. Refusals show the FORBIDDEN text.
 */
export async function endAction(_: Result, form: FormData): Promise<Result> {
  return answering('Ending sessions', MESSAGES, async () => {
  await requirePerson()
  if (form.get('what') === 'presence') {
    const hide = form.get('to') === 'offline'
    await setAppearOffline(hide)
    return { ok: hide ? 'You now appear offline. Nobody sees you in the list of who is online.' : 'You now show as online to the people who hold an office.' }
  }
  if (form.get('what') === 'others') {
    await endOtherSessions()
    return { ok: 'Signed out of every other browser. You are still signed in here.' }
  }
  const { current } = await endOwnSession(form.get('id'))
  if (current) (await cookies()).set(SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 })
  return { ok: 'Signed out of that browser. It can no longer use your account.' }
  })
}
