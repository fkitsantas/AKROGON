'use server'
import { cookies, headers } from 'next/headers'
import { ABSOLUTE_MS, CHALLENGE_COOKIE, SESSION_COOKIE, endSession, isToken, needsSignInAgain } from '../../modules/auth/session'
import { KNOWN_COOKIE } from '../../modules/auth/known'
import { claimRecoveryFile, redeemRecoveryCode } from '../../modules/auth/recovery'
import { beginPasskeySignIn, finishPasskeySignIn } from '../../modules/auth/passkeys'
import { requestCode, verifyCode } from '../../modules/auth/service'
import { becomeAdministrator } from '../../modules/offices/bootstrap'
import { BAD_ADDRESS, WRONG } from './words'

// No redirect() here (it can leak the session cookie on shared hosts): the answer says it is done, and the page navigates.
// Never close over a secret in these functions, and never put a code in an answer.
export type Result = { error?: string; message?: string; done?: boolean; asked?: boolean; email?: string }

const secure = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const
const UNAVAILABLE = 'Sign-in does not work at the moment. If Akrogon was just installed or updated, its database changes must be applied first.'
// One answer for everybody when the database cannot answer or the sign-in tables are not there yet; only the error code is logged.
const failsSoftly = async (work: () => Promise<Result>): Promise<Result> => {
  try { return await work() } catch (error) {
    console.error('Sign-in failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { error: UNAVAILABLE }
  }
}

/** Step 1: asks for a code for the address. The answer is the same for every address; nothing is sent unless the address can be used. */
export const askForCode = async (_: Result, form: FormData): Promise<Result> => failsSoftly(async () => {
  const jar = await cookies()
  const result = await requestCode(form.get('email'), jar.get(CHALLENGE_COOKIE)?.value, jar.get(KNOWN_COOKIE)?.value)
  if (!result.ok) return { error: BAD_ADDRESS, email: String(form.get('email') ?? '').slice(0, 120) }
  jar.set(CHALLENGE_COOKIE, result.browserToken, { ...secure, maxAge: 600 })
  return { asked: true, email: String(form.get('email') ?? '').trim().slice(0, 120) } // what the person typed, handed back to their own page: never stored, never in a URL or cookie
})

// Back to the first step: the challenge cookie goes, so a reload shows the first step again. The same answer for everybody.
export async function anotherAddress(): Promise<Result> {
  const jar = await cookies()
  jar.set(CHALLENGE_COOKIE, '', { ...secure, maxAge: 0 })
  return { done: true }
}

/** Step 2: checks the code and, if right, sets the session and the known-browser cookies. A wrong code gets one answer. */
export const enterCode = async (_: Result, form: FormData): Promise<Result> => failsSoftly(async () => {
  const jar = await cookies()
  const session = await verifyCode(jar.get(CHALLENGE_COOKIE)?.value, form.get('code'))
  if (!session) return { asked: true, error: WRONG }
  jar.set(SESSION_COOKIE, session.token, { ...secure, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
  jar.set(KNOWN_COOKIE, session.known.value, { ...secure, maxAge: session.known.maxAge }) // set only here, never when a code is asked for: asking must tell nothing about an address
  jar.set(CHALLENGE_COOKIE, '', { ...secure, maxAge: 0 }) // a __Host- cookie can only be changed with the same attributes, Secure included
  return { done: true }
})

// Passkeys: the page's script asks for options, the browser makes the signature, and the script sends it back. A failed or refused attempt gets one answer, and says the code still works.
const PASSKEY_FAILED = 'The passkey did not work. Use the emailed code instead.'
const PASSKEY_KEY = '__Host-akrogon_passkey' // the browser's own token for the per-browser limit; it opens nothing
/** Passkey sign-in, first half: the options for the browser. The service limits tries for each browser (LIMIT). */
export async function beginPasskeySignInAction(): Promise<{ options?: Record<string, unknown>; error?: string }> {
  try {
    const jar = await cookies()
    const begun = await beginPasskeySignIn((await headers()).get('host'), jar.get(PASSKEY_KEY)?.value)
    jar.set(PASSKEY_KEY, begun.browserToken, { ...secure, maxAge: 3600 })
    return { options: begun.options }
  } catch (error) {
    if ((error as { code?: string }).code === 'LIMIT') return { error: 'Passkeys are busy just now. Use the emailed code.' }
    console.error('Sign-in failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { error: PASSKEY_FAILED }
  }
}
/** Passkey sign-in, second half: the service verifies the signature; if right, the session cookie is set. */
export const finishPasskeySignInAction = async (response: Record<string, unknown>): Promise<Result> => failsSoftly(async () => {
  const session = await finishPasskeySignIn((await headers()).get('host'), response)
  if (!session) return { error: PASSKEY_FAILED }
  const jar = await cookies()
  jar.set(SESSION_COOKIE, session.token, { ...secure, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
  jar.set(CHALLENGE_COOKIE, '', { ...secure, maxAge: 0 })
  return { done: true }
})

// The person pressed "I made the file". The same words whatever happened to the file.
export async function pressRecoveryButton(): Promise<Result> {
  claimRecoveryFile()
  return { message: 'If the file recover was there, with an address on its first line, Akrogon has used it and made the file recover-code in the same folder. Open that file and enter the code below.' }
}
/** Signs in with the code from the recovery file (the file route for a host where email does not work yet). */
export const enterRecoveryCode = async (_: Result, form: FormData): Promise<Result> => failsSoftly(async () => {
  const session = await redeemRecoveryCode(form.get('code'))
  if (!session) return { error: WRONG }
  const jar = await cookies()
  jar.set(SESSION_COOKIE, session.token, { ...secure, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
  return { done: true }
})

/** Ends the session in the database and always clears the cookie, whatever the database says. */
export async function signOut(): Promise<Result> {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  let failed = false
  if (isToken(token)) try { await endSession(token) } catch (error) { failed = true; console.error('Sign-in failed:', (error as { code?: string }).code ?? (error as Error).name) }
  jar.set(SESSION_COOKIE, '', { ...secure, maxAge: 0 }) // the browser forgets the session whatever the database says
  return failed ? { error: UNAVAILABLE } : { done: true }
}

/** Makes the signed-in address the first Administrator. The service checks the pilot secret, that none exists yet and a sign-in from the last 15 minutes. */
export async function makeAdministrator(_: Result, form: FormData): Promise<Result> {
  try {
    const outcome = await becomeAdministrator(String(form.get('email') ?? ''))
    return outcome === 'done' ? { done: true } : { error: 'Somebody else became the Administrator first. Nothing was changed.' }
  } catch (error) {
    const code = (error as { code?: string }).code
    if (needsSignInAgain(error)) return { error: 'Sign out, then sign in again with a new code, and press the button within 15 minutes.' }
    if ((error as Error).message === 'FORBIDDEN') return { error: 'This is not possible now. If you are setting up Akrogon, open the setup page again and enter the setup code. If you use the pilot pages, enter the pilot secret in this browser first, then try again.' }
    console.error('Sign-in failed:', code ?? (error as Error).name)
    return { error: UNAVAILABLE }
  }
}
