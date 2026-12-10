// Server Actions of the members screens (list, member page, candidates, import, contact details).
// Each action is thin: it takes the body from the form, passes the form to one service function and turns the result or refusal into an Answer.
// The service checks the permission and the state itself; hiding a button or checking here decides nothing. No redirect() and no closed-over secrets.

'use server'
import { answering, type Answer } from '../../_ui/answer'
import { addCandidate, initiate, recordOutcome, removeCandidate } from '../../../modules/members/candidates'
import { setContactSetting, setContacts } from '../../../modules/members/contacts'
import { importMembers, previewImport, type ImportPreview } from '../../../modules/members/import'
import { addMember } from '../../../modules/members/service'
import { setLevel, setTitle, voidLevel } from '../../../modules/levels/service'
import { inviteToLink, unlink } from '../../../modules/members/link'
import { eraseMember } from '../../../modules/members/personal'
import { changeStatus } from '../../../modules/members/status'
import { refuse } from '../../../modules/members/shared'
import { isBody, type Body } from '../../../modules/offices/permissions'
import { MESSAGES } from './messages'

// The body is the page's (`?body=`), carried in a hidden field. It only says which body to act in: every service checks the permission there, so a forged value gains nothing.
const bodyOf = (form: FormData): Body => {
  const b = form.get('body')
  if (!isBody(b)) throw refuse('BAD_INPUT')
  return b
}

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. The body comes from the form, and the service checks it. No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and the page says where to go next.
/** Adds a member to the body, or makes an existing person of the other body a member too (members.create, checked by addMember). Returns the new member's id. */
export async function addMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    const { id } = await addMember(bodyOf(form), Object.fromEntries(form))
    return { ok: 'The member was added. They are on the list of members.', id }
  })
}

// The member and the new status come from the form (the service checks both); the body is the page's.
/** Changes a member's status (members.status, checked by changeStatus). The answer says whether the chapter was suspended too. */
export async function changeStatusAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    const { chapter } = await changeStatus(bodyOf(form), form.get('personId'), form.get('status'), Object.fromEntries(form))
    return { ok: `The status was changed.${chapter === 'changed' ? ' The member is suspended in the chapter too.' : chapter === 'not-permitted' ? ' The chapter’s own officer must change the status there.' : ''}` }
  })
}

// Both need a sign-in from the last 15 minutes. No redirect(): the page is drawn again from what is there now.
/** Sends a member the one-use link that ties their sign-in to their record (members.invite, checked by inviteToLink; needs a recent sign-in). The email is never put in the answer. */
export async function inviteAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await inviteToLink(bodyOf(form), form.get('personId'), form.get('email'))
    return { ok: 'The invitation is on its way. The link works once and ends after seven days.' }
  })
}
/** Cuts the tie between a record and its sign-in (members.invite, checked by unlink; needs a recent sign-in). */
export async function unlinkAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await unlink(bodyOf(form), form.get('personId'))
    return { ok: 'The sign-in is unlinked. It takes effect at the person’s next request.' }
  })
}

// Degrees and titles. Each needs levels.set, which the service checks; nobody can do any of them for themselves. Setting or withdrawing a degree needs a sign-in from the last 15 minutes.
/** Records a degree for a member (levels.set, checked by setLevel; never for oneself). */
export async function setLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setLevel(bodyOf(form), form.get('personId'), form.get('rank'), Object.fromEntries(form))
    return { ok: 'The degree was recorded.' }
  })
}
/** Withdraws a recorded degree. The row stays in the history (levels.set, checked by voidLevel). */
export async function voidLevelAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await voidLevel(bodyOf(form), form.get('rowId'), form.get('reason'))
    return { ok: 'The recorded degree was withdrawn. It stays in the history.' }
  })
}
/** Saves or clears the title a member is shown with (levels.set, checked by setTitle). */
export async function setTitleAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await setTitle(bodyOf(form), form.get('personId'), form.get('title'))
    return { ok: 'The title was saved.' }
  })
}

// Erasure needs a sign-in from the last 15 minutes and cannot be undone. No redirect(): the page is drawn again, and says the data is gone.
/** Erases the personal data of a former member (members.delete, checked by eraseMember; irreversible, needs a recent sign-in). */
export async function eraseMemberAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => {
    await eraseMember(bodyOf(form), form.get('personId'))
    return { ok: 'The personal data was erased. The membership and its history stay, with no name. A backup made earlier still holds it.' }
  })
}

// The import of a list, in steps, with nothing kept on the server: 'read' takes the file, 'preview' checks it with the chosen columns, 'import' does it. The text of the file goes back to the page in
// a hidden box between the steps (the page is never cached). Both services check members.create themselves.
/** What the import form is told after each step: the file's text, its preview and which step comes next. Nothing is kept on the server. */
export type ImportState = Answer & { csv?: string; preview?: ImportPreview; step?: 'map' | 'check' | 'done' }
const IMPORT_MESSAGES = { ...MESSAGES, BAD_INPUT: 'Choose a file, and say which columns hold the first name and the last name (each column only once).' }
/** One step of the member import: 'read' (file to preview), 'preview' (check with the chosen columns) or 'import' (members.create, checked again by importMembers). The file is limited to 256 KB. */
export async function importAction(_: ImportState, form: FormData): Promise<ImportState> {
  let state: ImportState = {}
  const answer = await answering('Members', IMPORT_MESSAGES, async () => {
    const body = bodyOf(form), step = form.get('step')
    const file = form.get('file')
    if (step === 'read') {
      if (!(file instanceof File) || file.size === 0) throw refuse('BAD_INPUT')
      if (file.size > 256 * 1024) throw refuse('TOO_BIG')
      const csv = await file.text()
      state = { csv, preview: await previewImport(body, csv), step: 'map' }
      return {}
    }
    const csv = form.get('csv'), get = Object.fromEntries(form)
    if (step === 'preview') { state = { csv: String(csv), preview: await previewImport(body, csv, get), step: 'check' }; return {} }
    if (step !== 'import') throw refuse('BAD_INPUT')
    const { imported } = await importMembers(body, csv, get)
    return { ok: `${imported} members were added to the list of members.` }
  })
  if (!answer.error) return answer.ok ? { ...answer, step: 'done' } : state
  // A refusal keeps the person where they were: the file comes back with the columns as guessed, when it can still be read.
  const csv = form.get('csv')
  const again = typeof csv === 'string' ? await previewImport(bodyOf(form), csv).catch(() => undefined) : undefined
  return { error: answer.error, ...(again ? { csv: csv as string, preview: again, step: 'map' as const } : {}) }
}

// Candidates (#144). Each needs candidates.manage in the body, which the service checks. No ballot: the outcome is the one the body reached.
/** Records a person proposed for membership (candidates.manage, checked by addCandidate). */
export async function addCandidateAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { await addCandidate(bodyOf(form), Object.fromEntries(form)); return { ok: 'The candidate was recorded.' } })
}
/** Records the outcome the body reached for a candidate (candidates.manage). A candidate not elected, or withdrawn, loses name and address. */
export async function recordOutcomeAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { await recordOutcome(bodyOf(form), form.get('candidateId'), form.get('outcome'), Object.fromEntries(form)); return { ok: 'The outcome was recorded. A candidate who was not elected, or withdrew, no longer has a name or an address here.' } })
}
/** Makes an elected candidate a member with the first degree (candidates.manage, checked by initiate). Returns the new member's id. */
export async function initiateAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { const { id } = await initiate(bodyOf(form), form.get('candidateId'), Object.fromEntries(form)); return { ok: 'The member was made, with the first degree.', id } })
}
/** Removes a candidate (candidates.manage, checked by removeCandidate). */
export async function removeCandidateAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { await removeCandidate(bodyOf(form), form.get('candidateId')); return { ok: 'The candidate was removed.' } })
}

// Contact details (#144). The switch needs settings.edit, the values members.contact.view; both are checked by the service, and the values are never put in the answer.
/** Saves a member's phone and address (members.contact.view, checked by setContacts, and only when the body keeps contact details). */
export async function setContactsAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { await setContacts(bodyOf(form), form.get('personId'), Object.fromEntries(form)); return { ok: 'The contact details were saved.' } })
}
/** Switches the keeping of phone and address on or off for the body (settings.edit, checked by setContactSetting). */
export async function setContactSettingAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Members', MESSAGES, async () => { await setContactSetting(bodyOf(form), form.get('on') === 'yes'); return { ok: form.get('on') === 'yes' ? 'Phone and address can now be kept for the members.' : 'Phone and address are no longer shown or changed. What was stored stays until the person is erased.' } })
}
