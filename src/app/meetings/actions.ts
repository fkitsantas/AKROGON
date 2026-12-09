'use server'
import { refresh } from 'next/cache'
import type { Answer } from '../_ui/answer'
import { needsSignInAgain } from '../../modules/auth/session'
import { addItem, createFromPattern, createMeeting, editMeeting, moveItem, removeItem, setMeetingStatus } from '../../modules/meetings/service'
import { explain, known, SIGN_IN_AGAIN } from './words'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. No redirect() (it can leak the session
// cookie on shared hosts): the answer says what happened, and a link in it says where to go. Nothing is closed over.
export type Result = Answer

async function run(work: () => Promise<Result>): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    refresh() // a refusal often means the page is out of date: draw it again from what is there now
    if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
    const { code, message, detail } = (error ?? {}) as { code?: string; message?: string; detail?: unknown }
    const named = code ?? message ?? '' // FORBIDDEN has no code: its message is only looked up, never shown or logged
    if (!known(named)) console.error('Meetings failed:', code ?? (error as Error)?.name)
    return { error: explain(named, detail) }
  }
}
const field = (form: FormData, name: string) => form.get(name) ?? undefined
const saved = (result: string, text: string): Result => ({ ok: result === 'unchanged' ? 'Nothing was different, so nothing was changed.' : text })

export async function createMeetingAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => ({ ok: 'The meeting is on the calendar.', id: (await createMeeting(field(form, 'body'), Object.fromEntries(form))).id }))
}
export async function editMeetingAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => saved(await editMeeting(field(form, 'id'), field(form, 'version'), Object.fromEntries(form)), 'The meeting is saved.'))
}
export async function statusAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const done = await setMeetingStatus(field(form, 'id'), field(form, 'status'), field(form, 'version'))
    // A meeting that the Installation hangs on, marked held: say whether the officers changed.
    if (done === 'applied') return { ok: 'The meeting is held, and the Installation has taken effect: the new officers hold their offices now.' }
    if (done === 'waiting') return { ok: 'The meeting is held, but the Installation has not taken effect yet. It will at the next scheduled run, within about 15 minutes, or the Master Elect can make it take effect from the Installation page. If it does not, the Master and the Administrator are told.' }
    return { ok: 'The meeting is updated.' }
  })
}
// The list gives a standard name ("t:" and the id for a type the lodge added); a name typed in the box wins.
export async function addItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const own = String(field(form, 'own') ?? '').trim(), pick = String(field(form, 'pick') ?? '')
    const what = own ? { title: own } : pick.startsWith('t:') ? { typeId: pick.slice(2) } : { title: pick }
    await addItem(field(form, 'id'), { ...what, detail: field(form, 'detail') })
    return { ok: 'The work is added to the meeting.' }
  })
}
export async function removeItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await removeItem(field(form, 'id'), field(form, 'item')); return { ok: 'Removed.' } })
}
export async function moveItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => saved(await moveItem(field(form, 'id'), field(form, 'item'), field(form, 'direction')), 'Moved.'))
}
// The pattern comes again with the form (the server works the list out again); `days` are the days that were shown, `keep` the ticked ones.
export async function savePatternAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const pattern = { nth: field(form, 'nth'), weekday: field(form, 'weekday'), months: form.getAll('months'), startYear: field(form, 'startYear'), firstMonth: field(form, 'firstMonth'), start: field(form, 'start'), end: field(form, 'end') }
    const keep = new Set(form.getAll('keep').map(String)), skip = String(field(form, 'days') ?? '').split(',').filter((d) => d && !keep.has(d))
    const { created, skipped } = await createFromPattern(field(form, 'body'), pattern, skip)
    if (!created) return { error: 'Nothing was added: every ticked meeting is already on the calendar, or none was ticked.' }
    return { ok: `${created === 1 ? 'One meeting was' : `${created} meetings were`} added to the calendar.${skipped ? ` ${skipped} left out or already there.` : ''}` }
  })
}
