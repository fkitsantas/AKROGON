'use server'
import { needsSignInAgain } from '../../modules/auth/session'
import { acceptLink } from '../../modules/members/link'
import type { Answer } from '../_ui/answer'
import { GENERIC } from '../_ui/answer'
import { SIGN_IN_AGAIN } from '../(members)/handovers/messages'
import { MESSAGES } from '../(members)/members/messages'

// The token comes from a hidden field of the form and goes nowhere but the service: not logged, not returned, not put in a link. No redirect() and no refresh: the link is
// used up by the answer, so the page drawn again would say "cannot be used"; the form keeps its own answer.
export async function acceptLinkAction(_: Answer, form: FormData): Promise<Answer> {
  try {
    await acceptLink(form.get('token'))
    return { ok: 'Your sign-in is linked to your record. You will not be asked again.' }
  } catch (error) {
    if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
    const code = (error as { code?: string }).code ?? (error as Error).message
    if (!(code in MESSAGES)) console.error('Link failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { error: MESSAGES[code] ?? GENERIC }
  }
}
