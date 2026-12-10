// Server Actions of the minutes. Thin: each passes the form to one minutes service function, which checks minutes.manage, the officer's degree and the minutes' state.

'use server'
import { answering, type Answer } from '../../_ui/answer'
import { confirmMinutes, draftMinutes, issueMinutesPdf, saveMinutes, setMinutesDegree } from '../../../modules/minutes/service'
import { MESSAGES } from './words'

// Each action only passes the form on: the service checks the permission, the degree and the state itself, so hiding a button decides nothing. No redirect(): the answer says what happened.
const run = (work: () => Promise<Answer>) => answering('Minutes', MESSAGES, work)

/** Starts the minutes of a held meeting. */
export async function draftMinutesAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await draftMinutes(form.get('meeting'), Object.fromEntries(form)); return { ok: 'The minutes are started.' } })
}
/** Saves a new version of draft minutes, or a correction (with a reason) of confirmed ones. The answer names the version number. */
export async function saveMinutesAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => ({ ok: `Saved as version ${(await saveMinutes(form.get('id'), Object.fromEntries(form))).version}.` }))
}
/** Confirms draft minutes at the next held meeting, with the name of the person who presided. */
export async function confirmMinutesAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await confirmMinutes(form.get('id'), Object.fromEntries(form)); return { ok: 'The minutes are confirmed. They can now be changed only by a correction.' } })
}
/** Changes the lowest degree that may read the minutes. The PDF in Files follows. */
export async function degreeMinutesAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await setMinutesDegree(form.get('id'), form.get('minRank')); return { ok: 'Done. Who may read the minutes has changed, and so has the PDF in Files, if there is one.' } })
}
/** Makes the PDF of confirmed minutes and files it in Files. */
export async function pdfMinutesAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await issueMinutesPdf(form.get('id')); return { ok: 'The PDF is in Files.' } })
}
