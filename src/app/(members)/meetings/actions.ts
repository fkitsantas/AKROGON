// Server Actions of the calendar: meetings, their work items and the season pattern.
// Each action is thin: the form is passed to the meetings service through run() (run.ts), which turns a refusal into words. The service checks the permission (meetings.edit in the meeting's body) and the state itself.
// No redirect() and nothing closed over.

'use server'
import { addItem, createFromPattern, createMeeting, editMeeting, moveItem, removeItem, setMeetingStatus } from '../../../modules/meetings/service'
import { field, run, type Result } from './run'

/** Says 'nothing changed' when the service reports 'unchanged', and otherwise the given text. */
const saved = (result: string, text: string): Result => ({ ok: result === 'unchanged' ? 'Nothing was different, so nothing was changed.' : text })

/** Puts one meeting on the calendar (meetings.edit, checked by createMeeting). Returns the new meeting's id. */
export async function createMeetingAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => ({ ok: 'The meeting is on the calendar.', id: (await createMeeting(field(form, 'body'), Object.fromEntries(form))).id }))
}
/** Saves changes to a meeting. The form carries the version it was drawn from; a stale version is refused as CHANGED. */
export async function editMeetingAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => saved(await editMeeting(field(form, 'id'), field(form, 'version'), Object.fromEntries(form)), 'The meeting is saved.'))
}
/** Marks a meeting planned, held or cancelled. Marking an Installation meeting held can make the new officers take effect, and the answer says whether it did. */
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
/** Adds an item of work to a meeting, from the standard list, the lodge's own types or free text. */
export async function addItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const own = String(field(form, 'own') ?? '').trim(), pick = String(field(form, 'pick') ?? '')
    const what = own ? { title: own } : pick.startsWith('t:') ? { typeId: pick.slice(2) } : { title: pick }
    await addItem(field(form, 'id'), { ...what, detail: field(form, 'detail') })
    return { ok: 'The work is added to the meeting.' }
  })
}
/** Removes an item of work from a meeting. */
export async function removeItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await removeItem(field(form, 'id'), field(form, 'item')); return { ok: 'Removed.' } })
}
/** Moves an item of work up or down in the meeting's order. */
export async function moveItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => saved(await moveItem(field(form, 'id'), field(form, 'item'), field(form, 'direction')), 'Moved.'))
}
// The pattern comes again with the form (the server works the list out again); `days` are the days that were shown, `keep` the ticked ones.
/** Creates the ticked meetings of a season pattern. Meetings already on the calendar are left alone. */
export async function savePatternAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const pattern = { nth: field(form, 'nth'), weekday: field(form, 'weekday'), months: form.getAll('months'), startYear: field(form, 'startYear'), firstMonth: field(form, 'firstMonth'), start: field(form, 'start'), end: field(form, 'end') }
    const keep = new Set(form.getAll('keep').map(String)), skip = String(field(form, 'days') ?? '').split(',').filter((d) => d && !keep.has(d))
    const { created, skipped } = await createFromPattern(field(form, 'body'), pattern, skip)
    if (!created) return { error: 'Nothing was added: every ticked meeting is already on the calendar, or none was ticked.' }
    return { ok: `${created === 1 ? 'One meeting was' : `${created} meetings were`} added to the calendar.${skipped ? ` ${skipped} left out or already there.` : ''}` }
  })
}
