'use server'
import { cookies } from 'next/headers'
import { endOtherSessions, endOwnSession } from '../../modules/auth/sessions'
import { SESSION_COOKIE, requirePerson } from '../../modules/auth/session'

// No redirect() here (it can leak the session cookie on shared hosts): the answer says it is done, and the form shows the page again.
// Both act on the signed-in person's own sessions only, and the service decides that itself.
export type Result = { error?: string; message?: string; done?: boolean }
const FAILED = 'This did not work. If you are signed out, sign in again and try again.'
const fail = (error: unknown): Result => {
  if ((error as Error)?.message !== 'FORBIDDEN') console.error('Ending sessions failed:', (error as { code?: string })?.code ?? (error as Error)?.name)
  return { error: FAILED }
}

export async function endSessionAction(_: Result, form: FormData): Promise<Result> {
  try {
    await requirePerson()
    const { current } = await endOwnSession(form.get('id'))
    if (current) (await cookies()).set(SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 })
    return { done: true, message: 'That session has ended.' }
  } catch (error) { return fail(error) }
}

export async function endOthersAction(): Promise<Result> {
  try {
    await requirePerson()
    await endOtherSessions()
    return { done: true, message: 'Every other session has ended.' }
  } catch (error) { return fail(error) }
}
