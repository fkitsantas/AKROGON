'use server'
import { cookies, headers } from 'next/headers'
import { answering, type Answer } from '../../_ui/answer'
import { endOtherSessions, endOwnSession } from '../../../modules/auth/sessions'
import { beginAddPasskey, finishAddPasskey, removePasskey, renamePasskey } from '../../../modules/auth/passkeys'
import { setAppearOffline } from '../../../modules/presence/service'
import { SESSION_COOKIE, requirePerson } from '../../../modules/auth/session'

// No redirect() here (it can leak the session cookie on shared hosts): the answer says what happened, and the page is drawn again, so the list is as it is now.
// These act only on the signed-in person's own sessions, passkeys and online setting; each service decides that itself. `endAction` serves two forms: `what` says which.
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

// Passkeys. Adding and removing need a code from the last 15 minutes (the service checks); the words for each refusal are here, the rule is not.
const PASSKEY_MESSAGES = {
  ...MESSAGES,
  SIGN_IN_AGAIN: 'Adding or removing a passkey needs a code from the last 15 minutes. Sign out, sign in with a new code, and try again.',
  INVALID: 'The passkey was not accepted. Try again, and use the screen lock, fingerprint or face of the device when it asks.',
  LIMIT: 'Too many passkeys, or too many tries this hour. Remove one you do not use, or try again later.',
  DUPLICATE: 'This passkey is already saved.',
  HOST: 'Passkeys cannot be used at this web address. Open the site at one of its listed addresses.',
}
/** Renames one of the person's own passkeys. The service needs a sign-in from the last 15 minutes. */
export async function renamePasskeyAction(_: Result, form: FormData): Promise<Result> {
  return answering('Naming a passkey', PASSKEY_MESSAGES, async () => { await renamePasskey(form.get('id'), form.get('name')); return { ok: 'The passkey has its new name.' } })
}
/** Removes one of the person's own passkeys. The service needs a sign-in from the last 15 minutes. */
export async function removePasskeyAction(_: Result, form: FormData): Promise<Result> {
  return answering('Removing a passkey', PASSKEY_MESSAGES, async () => { await removePasskey(form.get('id')); return { ok: 'The passkey is removed. The emailed code still works.' } })
}
// Called by the page's script, not by a form: a passkey cannot be made without the browser's own screen. Neither returns key material, and both answer in plain words.
export type Options = { options?: Record<string, unknown>; error?: string }
/** First half of adding a passkey: returns the browser options (no key material). */
export async function beginAddPasskeyAction(): Promise<Options> {
  const answer = await answering('Starting a passkey', PASSKEY_MESSAGES, async () => ({ id: JSON.stringify(await beginAddPasskey((await headers()).get('host'))) }))
  return answer.error ? { error: answer.error } : { options: JSON.parse(answer.id!) }
}
/** Second half: the service verifies the browser's response and saves the passkey under `name`. */
export async function finishAddPasskeyAction(name: string, response: Record<string, unknown>): Promise<Result> {
  return answering('Saving a passkey', PASSKEY_MESSAGES, async () => { await finishAddPasskey((await headers()).get('host'), name, response); return { ok: 'The passkey is saved. You can use it to sign in.' } })
}
