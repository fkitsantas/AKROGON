// Server Actions of the office list: create, edit, move, archive, permissions and assignments.
// Thin: each passes the form to one service in modules/offices/service, which checks offices.manage (and, for permissions and seats, that the person holds what they hand out).

'use server'
import { answering, type Answer } from '../../_ui/answer'
import { archiveOffice, assignPerson, createOffice, editOffice, endAssignment, moveOffice, setPermissions, setSeats } from '../../../modules/offices/service'
import { isBody } from '../../../modules/offices/permissions'
import { MESSAGES } from './messages'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing.
// No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and a link in it says where to go.
/** The answer shape of every action here. */
export type Result = Answer

/** Runs the work and turns refusals into plain words (messages.ts). */
const run = (work: () => Promise<Result>) => answering('Offices', MESSAGES, work)
const field = (form: FormData, name: string) => form.get(name) ?? undefined
/** Says 'nothing changed' when the service reports 'unchanged'. */
const said = (result: string, saved: string): Result => ({ ok: result === 'unchanged' ? 'Nothing was different, so nothing was changed.' : saved })

/** Creates an office. Permission and refusals: createOffice() (`offices.manage`). The answer carries the new office's id. */
export async function createOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => ({ ok: 'The office was created.', id: (await createOffice(isBody(form.get('body')) ? (form.get('body') as 'lodge' | 'chapter') : 'lodge', Object.fromEntries(form))).id }))
}
// The two things on the Edit dialog, one button. What the form carries is what is done: the details when it has a name, the seats when it has seats. The details
// go first; if the seats are then refused, the details stay saved, and the answer names the seats.
/** Saves the office's details and its number of seats from the one Edit form. */
export async function saveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const saved: string[] = []
    if (form.has('name') && await editOffice(field(form, 'id'), Object.fromEntries(form)) === 'saved') saved.push('The office was saved.')
    if (form.has('seats') && await setSeats(field(form, 'id'), field(form, 'seats')) === 'saved') saved.push('The number of seats was saved.')
    return { ok: saved.length ? saved.join(' ') : 'Nothing was different, so nothing was changed.' }
  })
}
/** Moves an office up or down in the list. Permission and refusals: moveOffice() (`offices.manage`). */
export async function moveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => said(await moveOffice(field(form, 'id'), field(form, 'direction')), 'The office was moved.'))
}
/** Archives an office; its history is kept. Permission and refusals: archiveOffice() (`offices.manage`). */
export async function archiveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await archiveOffice(field(form, 'id')); return { ok: 'The office was archived. Its history is kept.' } })
}
/** Saves what one seat (holder or deputy) of an office may do. Permission and refusals: setPermissions(). */
export async function setPermissionsAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => said(await setPermissions(field(form, 'id'), field(form, 'capacity'), form.getAll('permission')), 'The permissions were saved.'))
}
/** Gives an office's seat to a person by address. Permission and refusals: assignPerson() (`offices.manage`). */
export async function assignPersonAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await assignPerson(field(form, 'id'), field(form, 'email'), field(form, 'capacity'), field(form, 'seat')); return { ok: 'The person was assigned.' } })
}
/** Ends one assignment; it stays in the history. Permission and refusals: endAssignment() (`offices.manage`). */
export async function endAssignmentAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await endAssignment(field(form, 'assignment')); return { ok: 'The assignment was ended. It stays in the history.' } })
}
