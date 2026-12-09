'use server'
import { answering, type Answer } from '../_ui/answer'
import { addMember } from '../../modules/members/service'
import { setLevel, setTitle, voidLevel } from '../../modules/levels/service'
import { inviteToLink, unlink } from '../../modules/members/link'
import { eraseMember } from '../../modules/members/personal'
import { changeStatus } from '../../modules/members/status'
import { MESSAGES } from './messages'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. The body is the page's, written here and never read
// from the form. No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and the page says where to go next.
export async function addMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await addMember('lodge', Object.fromEntries(form))
    return { ok: 'The member was added. They are on the list of members.' }
  })
}

// The member and the new status come from the form (the service checks both); the body is the page's.
export async function changeStatusAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    const { chapter } = await changeStatus('lodge', form.get('personId'), form.get('status'), Object.fromEntries(form))
    return { ok: `The status was changed.${chapter === 'changed' ? ' The member is suspended in the chapter too.' : chapter === 'not-permitted' ? ' The chapter’s own officer must change the status there.' : ''}` }
  })
}

// Both need a sign-in from the last 15 minutes. No redirect(): the page is drawn again from what is there now.
export async function inviteAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await inviteToLink('lodge', form.get('personId'), form.get('email'))
    return { ok: 'The invitation is on its way. The link works once and ends after seven days.' }
  })
}
export async function unlinkAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await unlink('lodge', form.get('personId'))
    return { ok: 'The sign-in is unlinked. It takes effect at the person’s next request.' }
  })
}

// Degrees and titles. Each needs levels.set, which the service checks; nobody can do any of them for themselves. Setting or withdrawing a degree needs a sign-in from the last 15 minutes.
export async function setLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setLevel('lodge', form.get('personId'), form.get('rank'), Object.fromEntries(form))
    return { ok: 'The degree was recorded.' }
  })
}
export async function voidLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await voidLevel('lodge', form.get('rowId'), form.get('reason'))
    return { ok: 'The recorded degree was withdrawn. It stays in the history.' }
  })
}
export async function setTitleAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setTitle('lodge', form.get('personId'), form.get('title'))
    return { ok: 'The title was saved.' }
  })
}

// Erasure needs a sign-in from the last 15 minutes and cannot be undone. No redirect(): the page is drawn again, and says the data is gone.
export async function eraseMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await eraseMember('lodge', form.get('personId'))
    return { ok: 'The personal data was erased. The membership and its history stay, with no name. A backup made earlier still holds it.' }
  })
}
