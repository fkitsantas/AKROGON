'use server'
import { acceptLink } from '../../modules/members/link'
import { answering, type Answer } from '../_ui/answer'
import { MESSAGES } from '../members/messages'

// The token comes from a hidden field of the form and goes nowhere but the service: not logged, not returned, not put in a link. No redirect(): the link is used up by
// the answer, so the page that comes back would say "cannot be used"; the form keeps the answer.
export async function acceptLinkAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Link', MESSAGES, async () => {
    await acceptLink(form.get('token'))
    return { ok: 'Your sign-in is linked to your record. You will not be asked again.' }
  })
}
