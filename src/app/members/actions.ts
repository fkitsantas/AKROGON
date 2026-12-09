'use server'
import { answering, type Answer } from '../_ui/answer'
import { addMember } from '../../modules/members/service'
import { setLevel, setTitle, voidLevel } from '../../modules/levels/service'
import { inviteToLink, unlink } from '../../modules/members/link'
import { eraseMember } from '../../modules/members/personal'
import { changeStatus } from '../../modules/members/status'
import { refuse } from '../../modules/members/shared'
import { isBody, type Body } from '../../modules/offices/permissions'
import { MESSAGES } from './messages'

// The body is the page's (`?body=`), carried in a hidden field. It only says which body to act in: every service checks the permission there, so a forged value gains nothing.
const bodyOf = (form: FormData): Body => {
  const b = form.get('body')
  if (!isBody(b)) throw refuse('BAD_INPUT')
  return b
}

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. The body comes from the form, and the service checks it. No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and the page says where to go next.
export async function addMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    const { id } = await addMember(bodyOf(form), Object.fromEntries(form))
    return { ok: 'The member was added. They are on the list of members.', id }
  })
}

// The member and the new status come from the form (the service checks both); the body is the page's.
export async function changeStatusAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    const { chapter } = await changeStatus(bodyOf(form), form.get('personId'), form.get('status'), Object.fromEntries(form))
    return { ok: `The status was changed.${chapter === 'changed' ? ' The member is suspended in the chapter too.' : chapter === 'not-permitted' ? ' The chapter’s own officer must change the status there.' : ''}` }
  })
}

// Both need a sign-in from the last 15 minutes. No redirect(): the page is drawn again from what is there now.
export async function inviteAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await inviteToLink(bodyOf(form), form.get('personId'), form.get('email'))
    return { ok: 'The invitation is on its way. The link works once and ends after seven days.' }
  })
}
export async function unlinkAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await unlink(bodyOf(form), form.get('personId'))
    return { ok: 'The sign-in is unlinked. It takes effect at the person’s next request.' }
  })
}

// Degrees and titles. Each needs levels.set, which the service checks; nobody can do any of them for themselves. Setting or withdrawing a degree needs a sign-in from the last 15 minutes.
export async function setLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setLevel(bodyOf(form), form.get('personId'), form.get('rank'), Object.fromEntries(form))
    return { ok: 'The degree was recorded.' }
  })
}
export async function voidLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await voidLevel(bodyOf(form), form.get('rowId'), form.get('reason'))
    return { ok: 'The recorded degree was withdrawn. It stays in the history.' }
  })
}
export async function setTitleAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setTitle(bodyOf(form), form.get('personId'), form.get('title'))
    return { ok: 'The title was saved.' }
  })
}

// Erasure needs a sign-in from the last 15 minutes and cannot be undone. No redirect(): the page is drawn again, and says the data is gone.
export async function eraseMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await eraseMember(bodyOf(form), form.get('personId'))
    return { ok: 'The personal data was erased. The membership and its history stay, with no name. A backup made earlier still holds it.' }
  })
}
