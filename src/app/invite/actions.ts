'use server'
import { needsSignInAgain } from '../../modules/auth/session'
import { acceptInvitation, declineInvitation } from '../../modules/transfers/invite'
import { explain, known, SIGN_IN_AGAIN } from '../(members)/handovers/messages'

// The token comes from a hidden field of the form, never from a closure, and goes nowhere but the service: it is not logged, not returned and not put in a
// link. No redirect() and no refresh: the link is used up by the answer, so the page that comes back would say "cannot be used"; the form keeps what it
// answered and shows it. The service checks the person, a sign-in from the last 15 minutes, the address and the token.
export type Result = { done?: 'accepted' | 'declined'; error?: string; signIn?: boolean }

/** Runs one invitation answer and turns a refusal into words (messages.ts), with the sign-in offer when the sign-in is older than 15 minutes. */
async function answer(work: () => Promise<'accepted' | 'declined'>): Promise<Result> {
  try {
    return { done: await work() }
  } catch (error) {
    if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
    const { code, message } = (error ?? {}) as { code?: string; message?: string }
    const named = code ?? message ?? ''
    if (!known(named)) console.error('Invitation failed:', code ?? (error as Error)?.name)
    return { error: explain(named) }
  }
}
/** Accepts the invitation in the token field. Permission: the signed-in person must be the invited address (the service checks). Refusals as the service gives them. */
export async function acceptAction(_: Result, form: FormData): Promise<Result> {
  return answer(() => acceptInvitation(form.get('token')))
}
/** Declines the invitation in the token field. Permission and refusals as acceptAction(). */
export async function declineAction(_: Result, form: FormData): Promise<Result> {
  return answer(() => declineInvitation(form.get('token')))
}
