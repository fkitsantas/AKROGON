'use server'
import { answering, type Answer } from '../_ui/answer'
import { addMember } from '../../modules/members/service'
import { MESSAGES } from './messages'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. The body is the page's, written here and never read
// from the form. No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and the page says where to go next.
export async function addMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await addMember('lodge', Object.fromEntries(form))
    return { ok: 'The member was added. They are on the list of members.' }
  })
}
