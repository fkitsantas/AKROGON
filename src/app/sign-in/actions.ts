'use server'
import { cookies } from 'next/headers'
import { ABSOLUTE_MS, CHALLENGE_COOKIE, SESSION_COOKIE, endSession, isToken } from '../../modules/auth/session'
import { claimRecoveryFile, redeemRecoveryCode } from '../../modules/auth/recovery'
import { requestCode, verifyCode } from '../../modules/auth/service'
import { becomeAdministrator } from '../../modules/offices/bootstrap'

// No redirect() here (it can leak the session cookie on shared hosts): the answer says it is done, and the page navigates.
// Never close over a secret in these functions, and never put a code in an answer.
export type Result = { error?: string; message?: string; done?: boolean; asked?: boolean }

const secure = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const
const SAME_ANSWER = 'If that address can be used, a code has been sent to it. Enter the code below. It works once, for 10 minutes, in this browser.'
const WRONG = 'That code did not work. Check it, or ask for a new one.'

export async function askForCode(_: Result, form: FormData): Promise<Result> {
  const jar = await cookies()
  const result = await requestCode(form.get('email'), jar.get(CHALLENGE_COOKIE)?.value)
  if (!result.ok) return { error: 'Enter one email address, for example name@example.org.' }
  jar.set(CHALLENGE_COOKIE, result.browserToken, { ...secure, maxAge: 600 })
  return { asked: true, message: SAME_ANSWER }
}

export async function enterCode(_: Result, form: FormData): Promise<Result> {
  const jar = await cookies()
  const session = await verifyCode(jar.get(CHALLENGE_COOKIE)?.value, form.get('code'))
  if (!session) return { asked: true, error: WRONG }
  jar.set(SESSION_COOKIE, session.token, { ...secure, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
  jar.set(CHALLENGE_COOKIE, '', { ...secure, maxAge: 0 }) // a __Host- cookie can only be changed with the same attributes, Secure included
  return { done: true }
}

// The person pressed "I made the file". The same words whatever happened to the file.
export async function pressRecoveryButton(): Promise<Result> {
  claimRecoveryFile()
  return { message: 'If the file recover was there, with an address on its first line, Akrogon has used it and made the file recover-code in the same folder. Open that file and enter the code below.' }
}
export async function enterRecoveryCode(_: Result, form: FormData): Promise<Result> {
  const session = await redeemRecoveryCode(form.get('code'))
  if (!session) return { error: WRONG }
  const jar = await cookies()
  jar.set(SESSION_COOKIE, session.token, { ...secure, maxAge: Math.floor(ABSOLUTE_MS / 1000) })
  return { done: true }
}

export async function signOut(): Promise<Result> {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (isToken(token)) await endSession(token)
  jar.set(SESSION_COOKIE, '', { ...secure, maxAge: 0 })
  return { done: true }
}

export async function makeAdministrator(_: Result, form: FormData): Promise<Result> {
  try {
    const outcome = await becomeAdministrator(String(form.get('email') ?? ''))
    return outcome === 'done' ? { done: true } : { error: 'Somebody else became the Administrator first. Nothing was changed.' }
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'SIGN_IN_AGAIN') return { error: 'Sign out, then sign in again with a new code, and press the button within 15 minutes.' }
    if ((error as Error).message === 'FORBIDDEN') return { error: 'This is not possible now. Open the pilot page with the pilot secret in this browser, sign in here, then try again.' }
    console.error('Making the first Administrator failed:', code ?? (error as Error).name)
    return { error: 'It did not work. Nothing was changed. Try again.' }
  }
}
