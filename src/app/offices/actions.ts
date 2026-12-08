'use server'
import { refresh } from 'next/cache'
import { addDefaultOffices, archiveOffice, assignPerson, createOffice, editOffice, endAssignment, moveOffice, setPermissions, setSeats } from '../../modules/offices/service'
import { explain, known } from './messages'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing.
// No redirect() (it can leak the session cookie on shared hosts): the answer says what happened, and a link in it says where to go.
export type Result = { ok?: string; error?: string; id?: string }

async function run(work: () => Promise<Result>): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as Error).message // FORBIDDEN has no code; the message is only looked up, never shown or logged
    if (!known(code)) console.error('Offices failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { error: explain(code) }
  }
}
const field = (form: FormData, name: string) => form.get(name) ?? undefined
const said = (result: string, saved: string): Result => ({ ok: result === 'unchanged' ? 'Nothing was different, so nothing was changed.' : saved })

export async function createOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => ({ ok: 'The office was created.', id: (await createOffice(Object.fromEntries(form))).id }))
}
// The two things on the Edit dialog, one button. What the form carries is what is done: the details when it has a name, the seats when it has seats. The details
// go first; if the seats are then refused, the details stay saved, and the answer names the seats.
export async function saveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const saved: string[] = []
    if (form.has('name') && await editOffice(field(form, 'id'), Object.fromEntries(form)) === 'saved') saved.push('The office was saved.')
    if (form.has('seats') && await setSeats(field(form, 'id'), field(form, 'seats')) === 'saved') saved.push('The number of seats was saved.')
    return { ok: saved.length ? saved.join(' ') : 'Nothing was different, so nothing was changed.' }
  })
}
export async function moveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => said(await moveOffice(field(form, 'id'), field(form, 'direction')), 'The office was moved.'))
}
export async function archiveOfficeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await archiveOffice(field(form, 'id')); return { ok: 'The office was archived. Its history is kept.' } })
}
export async function setPermissionsAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => said(await setPermissions(field(form, 'id'), field(form, 'capacity'), form.getAll('permission')), 'The permissions were saved.'))
}
export async function assignPersonAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await assignPerson(field(form, 'id'), field(form, 'email'), field(form, 'capacity'), field(form, 'seat')); return { ok: 'The person was assigned.' } })
}
export async function endAssignmentAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await endAssignment(field(form, 'assignment')); return { ok: 'The assignment was ended. It stays in the history.' } })
}
export async function addDefaultOfficesAction(): Promise<Result> {
  return run(async () => {
    const added = await addDefaultOffices()
    return { ok: added.length ? `Added ${added.length} ${added.length === 1 ? 'office' : 'offices'}: ${added.join(', ')}.` : 'Every office in the starting set already exists, so nothing was added.' }
  })
}
