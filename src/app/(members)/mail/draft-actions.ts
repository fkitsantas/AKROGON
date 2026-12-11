'use server'
import { answering, type Answer } from '../../_ui/answer'
import { approveDraft, createDraft, removeAttachment, recallDraft, releaseDraft, startEditing, finishEditing, resolveUncertain, returnDraft, saveDraft, submitDraft, withdrawDraft } from '../../../modules/mailbox/drafts'
import { MAIL_MESSAGES } from './words'

// Each action only passes the form on: the service checks the level, the revision and the state itself. No redirect(), and nothing is closed over. Nothing here sends: approval
// queues a job that the next tick runs, no sooner than 15 seconds later, and "Withdraw" stops it until then.
const run = (work: () => Promise<Answer>) => answering('Mail', MAIL_MESSAGES, work)
const text = (form: FormData, name: string) => form.get(name)

export async function createDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => ({ ok: 'The draft is saved.', id: (await createDraft(text(form, 'mailbox'), Object.fromEntries(form))).id }))
}
// Saves the draft as a new revision; refused if someone else saved first.
export async function saveDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await saveDraft(text(form, 'draft'), Object.fromEntries(form)); return { ok: 'Saved.' } })
}
// Sends the draft for approval, or straight to the queue when the person may send.
export async function submitDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => ({ ok: (await submitDraft(text(form, 'draft'), text(form, 'revision'), text(form, 'ack'), text(form, 'note'))).state === 'approved' ? 'Queued. It is sent at the next check, at least 15 seconds from now, and you can still withdraw it until then.' : 'Sent for approval.' }))
}
// Takes a submitted draft back so the author can edit it again.
export async function recallDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await recallDraft(text(form, 'draft'), text(form, 'revision')); return { ok: 'Taken back. You can edit it again.' } })
}
// Sends a submitted draft back to its author with a note.
export async function returnDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await returnDraft(text(form, 'draft'), text(form, 'revision'), text(form, 'note')); return { ok: 'Sent back with your note.' } })
}
// Approves the draft; it is sent later, after a short delay in which it can be withdrawn.
export async function approveDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await approveDraft(text(form, 'draft'), text(form, 'revision'), text(form, 'ack')); return { ok: 'Approved. It is sent at the next check, at least 15 seconds from now, and you can still withdraw it until then.' } })
}
// Stops an approved draft that has not been sent yet.
export async function withdrawDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await withdrawDraft(text(form, 'draft')); return { ok: 'Withdrawn. Nothing was sent.' } })
}
// Releases a held draft to be checked and sent again.
export async function releaseDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await releaseDraft(text(form, 'draft'), text(form, 'ack')); return { ok: 'Released. It is looked at again before it is sent.' } })
}
// Settles a send whose outcome is unknown: send again, or mark it delivered.
export async function resolveDraftAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await resolveUncertain(text(form, 'draft'), text(form, 'outcome')); return { ok: form.get('outcome') === 'again' ? 'Queued to be sent again, with the same message number.' : 'Marked as delivered.' } })
}
// Takes one attachment off the draft.
export async function removeAttachmentAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await removeAttachment(text(form, 'draft'), text(form, 'file'), text(form, 'revision')); return { ok: 'Removed from the draft.' } })
}
// Takes the edit lease on the draft; others can edit it after five minutes without a save.
export async function startEditingAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await startEditing(text(form, 'draft')); return { ok: 'You are editing. Others can edit it after five minutes without a save.' } })
}
// Gives the edit lease back.
export async function finishEditingAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await finishEditing(text(form, 'draft')); return { ok: 'Finished. Others can edit it now.' } })
}
