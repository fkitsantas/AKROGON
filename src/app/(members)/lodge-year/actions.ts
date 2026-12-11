'use server'
import { needsSignInAgain } from '../../../modules/auth/session'
import { clearLodgeYearDate, setLodgeYearDate } from '../../../modules/lodgeyear/service'
import { answering, type Answer } from '../../_ui/answer'
import { MESSAGES, SIGN_IN_AGAIN } from './words'

// Thin: the service checks the permission itself, so hiding a button decides nothing. No redirect(): the answer says what happened.
const field = (form: FormData, name: string) => form.get(name) ?? undefined
const run = async (work: () => Promise<Answer>): Promise<Answer> => {
  try { return await answering('Lodge year', MESSAGES, work) } catch (error) { if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }; throw error }
}

// Saves the date of one event of the lodge year; the reminders follow it.
export async function setDateAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => {
    const done = await setLodgeYearDate(field(form, 'body'), field(form, 'kind'), Object.fromEntries(form))
    return { ok: done === 'unchanged' ? 'Nothing was different, so nothing was changed.' : 'The date is saved.' }
  })
}
// Removes the date of one event, so nobody is reminded of it.
export async function clearDateAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await clearLodgeYearDate(field(form, 'body'), field(form, 'kind')); return { ok: 'The date is removed. Nobody will be reminded of it.' } })
}
