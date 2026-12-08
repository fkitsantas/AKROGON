import type { Permission } from '../../modules/offices/permissions'

// What the office screens say in plain words: permissions in groups with what each lets a person do, history as sentences, days as a reader says them.
// Record<Permission, ...> makes a new permission a compile error here, so it cannot be left without words.
export type Words = { label: string; does: string; heavy?: string }
export const WORDS: Record<Permission, Words> = {
  'backups.manage': { label: 'Make and download backups', does: 'Make a copy of all the lodge’s records, list the copies and download them.' },
  'backups.restore': { label: 'Restore a backup', does: 'Put the lodge’s records back as they were when a backup was made. Anything recorded since is lost.', heavy: 'Anyone who holds this can replace all the lodge’s records.' },
  'updates.manage': { label: 'Install new versions of Akrogon', does: 'Check whether a new version is ready, and install it.' },
  'database.apply': { label: 'Bring the records up to date', does: 'Finish an update by preparing the lodge’s records for it. The site is closed to visitors while this works.', heavy: 'Anyone who holds this can close the site while the records are changed.' },
  'settings.view': { label: 'See the lodge settings', does: 'Read the lodge’s name, its year and its other settings.' },
  'settings.edit': { label: 'Change the lodge settings', does: 'Change the lodge’s name, its year and its other settings.' },
  'audit.view': { label: 'See the history of changes', does: 'Read who changed what in the lodge, and when.' },
  'offices.view': { label: 'See the offices and who holds them', does: 'Open the list of offices and see the people in each.' },
  'offices.manage': { label: 'Manage the offices', does: 'Add, change and archive offices, set what each may do, and put people in or out of them.', heavy: 'Anyone who holds this can make anyone an officer.' },
  'tasks.manage': { label: 'Keep the tasks of the office', does: 'See, add, tick off and change the tasks of the office they hold.' },
  'transfers.manage': { label: 'Hand over offices', does: 'Start, send, cancel and complete the handover of an office to a new person.' },
}
export const GROUPS: { title: string; items: Permission[] }[] = [
  { title: 'Backups and updates', items: ['backups.manage', 'backups.restore', 'updates.manage', 'database.apply'] },
  { title: 'The lodge', items: ['settings.view', 'settings.edit', 'audit.view'] },
  { title: 'Offices and handovers', items: ['offices.view', 'offices.manage', 'transfers.manage'] },
  { title: 'Tasks', items: ['tasks.manage'] },
]

const UTC = 'UTC'
export const day = (value: string) => new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: UTC })
export const clock = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: UTC }) + ' UTC'
const midnight = (value: Date | string) => { const d = new Date(value); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) }
// Whole days from `now` to the day of `value` (negative: in the past).
export const daysFrom = (value: string, now: Date) => Math.round((midnight(value) - midnight(now)) / 86_400_000)
export const heading = (value: string, now: Date) => {
  const n = daysFrom(value, now)
  return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(Math.abs(n) > 300 ? { year: 'numeric' } : {}), timeZone: UTC })
}

export const initials = (email: string) => (email.split('@')[0] ?? '').split(/[._+-]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('') || '?'

// "A", "A and B", "A and 2 others".
export const holderLine = (emails: string[]) => emails.length < 3 ? emails.join(' and ') : `${emails[0]} and ${emails.length - 1} others`
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const SENTENCES: Record<string, string> = {
  'office.created': 'The office was added', 'office.edited': 'The office was changed', 'office.moved': 'The office was moved in the list', 'office.archived': 'The office was archived',
  'office.seats.set': 'The number of seats was changed', 'office.permissions.set': 'What the office may do was changed',
  'office.assignment.started': 'Someone was put in the office', 'office.assignment.ended': 'Someone left the office',
  'office.defaults.added': 'The usual offices were added', 'office.administrator.first': 'The first Administrator was set',
  'task.added': 'A task was added', 'task.completed': 'A task was marked done', 'task.reopened': 'A task was opened again', 'task.edited': 'A task was changed',
}
// The sentence for an entry. The words come from the table; a kind that is not in it is made readable ("transfer.group.created" becomes "Transfer group created").
// Who was put in or left completes the two assignment entries. Tasks are never named: the history holds no titles.
export function sentence(action: string, changes: Record<string, { from: unknown; to: unknown }> | null): string {
  const base = SENTENCES[action] ?? action.replaceAll(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase())
  const person = changes?.person
  if (action === 'office.assignment.started' && typeof person?.to === 'string') return `${person.to} was assigned${changes?.capacity?.to === 'deputy' ? ' as deputy' : ''}`
  if (action === 'office.assignment.ended' && typeof person?.from === 'string') return `${person.from} left the office`
  return base
}
export const show = (value: unknown) => (value === null || value === '' || value === undefined ? 'nothing' : String(value))
