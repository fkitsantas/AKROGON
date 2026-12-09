// What each recorded action says in plain words. No database and no React: tests/audit-words.test.mjs reads this file and checks that every action code
// the modules write has a sentence here. An action that has none is shown as its code, quietly, never hidden.
export type Change = { from: unknown; to: unknown }
export type Said = { actor: string; office: string | null; action: string; recordId?: string; changes: Record<string, Change> | null }

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// A person in a change is an address, except in a handover, which keeps the id: then no name is guessed.
const person = (value: unknown) => { const t = text(value); return t && !UUID.test(t) ? t : 'a person' }
const officeOf = (c: Said['changes']) => text(c?.office?.to) ?? text(c?.office?.from) ?? text(c?.name?.to)
const the = (name: string | null) => (name ? `the office of ${name}` : 'an office')

// Who did it, in words. The hosting account is not a person.
export const actorName = (name: string) => (name === 'Pilot administrator' ? 'The hosting account' : name === 'Maintenance code' ? 'The maintenance code' : name === 'Scheduled handover' ? 'The schedule' : name)

type Say = (e: Said) => string
const SAYINGS: Record<string, Say> = {
  'lodge.settings.create': () => 'saved the lodge’s details for the first time',
  'lodge.settings.update': () => 'changed the lodge’s details',
  'lodge.look.set': (e) => `changed the look of the pages to ${e.changes?.look?.to === 'original' ? 'Original' : 'Full colour'}`,
  'backup.created': () => 'made a backup',
  'backup.downloaded': () => 'downloaded a backup',
  'backup.restored': () => 'restored the lodge from a backup',
  'update.started': (e) => `started the update to Akrogon ${e.recordId}`,
  'database.applied': () => 'brought the lodge’s records up to date',
  'office.administrator.first': () => 'became the first Administrator',
  'office.created': (e) => `added ${the(text(e.changes?.name?.to))}`,
  'office.edited': () => 'changed the details of an office',
  'office.seats.set': () => 'changed how many people can hold an office',
  'office.moved': () => 'moved an office in the list',
  'office.archived': () => 'archived an office',
  'office.permissions.set': () => 'changed what an office may do',
  'office.defaults.added': (e) => `added the usual offices${text(e.changes?.offices?.to) ? `: ${text(e.changes?.offices?.to)}` : ''}`,
  'office.assignment.started': (e) => `gave ${the(officeOf(e.changes))} to ${person(e.changes?.person?.to)}${e.changes?.capacity?.to === 'deputy' ? ' as deputy' : ''}`,
  'office.assignment.ended': (e) => `ended ${person(e.changes?.person?.from)}’s time in ${the(officeOf(e.changes))}`,
  'handover.risk.accepted': () => 'accepted the risk of leaving a handover item unfinished',
  'handover.item.done': () => 'marked a handover item done',
  'handover.item.reopened': () => 'reopened a handover item',
  'transfer.created': () => 'started a handover of an office',
  'transfer.edited': () => 'changed a handover',
  'transfer.submitted': () => 'sent a handover for approval',
  'transfer.approval.added': () => 'asked the Administrator to approve a handover',
  'transfer.approval.given': () => 'approved a handover',
  'transfer.approval.refused': () => 'refused a handover',
  'transfer.approval.replaced': () => 'gave an approval of a handover for someone else',
  'transfer.approved': () => 'approved a handover, and its invitation was queued',
  'transfer.invitation.queued': () => 'queued the invitation of a handover',
  'transfer.invitation.created': () => 'created the invitation of a handover',
  'transfer.invitation.resent': () => 'sent the invitation of a handover again',
  'transfer.accepted': () => 'accepted the invitation to an office',
  'transfer.declined': () => 'declined the invitation to an office',
  'transfer.rejected': () => 'refused a handover',
  'transfer.cancelled': () => 'cancelled a handover',
  'transfer.expired': () => 'saw an invitation to an office run out',
  'transfer.stalled': () => 'found a handover that cannot finish by itself',
  'transfer.continued': () => 'let a paused handover go on',
  'transfer.completed': () => 'completed a handover',
  'installation.elect.set': (e) => `chose ${person(e.changes?.elect?.to)} as the next ${text(e.changes?.office?.to) ?? 'holder'}`,
  'installation.elect.changed': (e) => `changed the choice of the next ${text(e.changes?.office?.to) ?? 'holder'} to ${person(e.changes?.elect?.to)}`,
  'installation.done': () => 'completed the Installation',
  'installation.item.set': (e) => `arranged ${the(officeOf(e.changes))} for the Installation`,
  'installation.items.kept': () => 'kept every office that was not yet decided, for the Installation',
  'installation.confirmed': () => 'confirmed the officers for the Installation',
  'installation.cancelled': () => 'cancelled the Installation',
  'installation.rescheduled': () => 'moved the time at which the Installation takes effect, with its meeting',
  'installation.late': () => 'found that the Installation had not taken effect an hour after its time',
  'installation.mail.resent': () => 'sent a welcome email again for the Installation',
  'installation.meeting.linked': () => 'linked the Installation to a meeting',
  'transfer.group.rescheduled': () => 'moved the date of a group of handovers',
  'office.assignment.renewed': () => 'renewed an office at the Installation',
  'transfer.group.created': () => 'started a group of handovers',
  'transfer.group.added': () => 'added a handover to a group',
  'transfer.group.submitted': () => 'sent a group of handovers for approval',
  'transfer.group.completed': () => 'completed a group of handovers',
  'transfer.group.cancelled': () => 'cancelled a group of handovers',
  'task.added': () => 'added a task',
  'task.completed': () => 'marked a task done',
  'task.reopened': () => 'reopened a task',
  'task.edited': () => 'changed a task',
  'auth.recovery.used': () => 'signed in with the recovery file',
  'auth.session.ended': () => 'signed out of a browser',
  'auth.sessions.others.ended': () => 'signed out of every other browser',
}
export const KNOWN = Object.keys(SAYINGS)

// "Maria Hill gave the office of Secretary to maria@example.org". An unknown action is the code itself, so nothing is ever hidden.
export function sentence(e: Said): { text: string; known: boolean } {
  const say = SAYINGS[e.action]
  return say ? { text: `${actorName(e.actor)} ${say(e)}`, known: true } : { text: `${actorName(e.actor)}: ${e.action}`, known: false }
}

// The names of the fields in a change of the lodge's details; other fields show as they are named.
const FIELDS: Record<string, string> = {
  lodgeName: 'Name of the lodge', lodgeNumber: 'Lodge number', jurisdiction: 'Jurisdiction', currency: 'Currency', financialYearStartMonth: 'Financial year starts in',
  financialYearStartDay: 'Day of the month the year starts', timezone: 'Time zone', dateFormat: 'Date format', language: 'Language', look: 'Look', decision: 'Decision', incoming: 'New holder', applied: 'Changes applied', name: 'Name', seats: 'Seats', position: 'Place in the list',
  capacity: 'Role', seat: 'Seat', person: 'Person', permission: 'Permission', permissions: 'Permissions', office: 'Office', status: 'Status', title: 'Title', notes: 'Notes', dueAt: 'Due',
}
// The statuses of a handover as the code keeps them, in words.
const VALUES: Record<string, string> = { awaiting_approval: 'waiting for approval', invited: 'waiting for the new holder' }
// Never raw JSON: a list reads as its items, a set of fields as "Name: value" pairs.
const shown = (value: unknown): string => Array.isArray(value) ? value.map(shown).join(', ') : typeof value === 'object' && value !== null ? Object.entries(value).map(([key, item]) => `${FIELDS[key] ?? key}: ${shown(item)}`).join('; ') : typeof value === 'string' ? VALUES[value] ?? value : String(value)
export function changeLine(name: string, { from, to }: Change): string {
  const label = FIELDS[name] ?? name
  if (from === null || from === undefined || from === '') return `${label}: was empty, now ${shown(to)}`
  if (to === null || to === undefined || to === '') return `${label}: ${shown(from)}, now empty`
  return `${label}: ${shown(from)} to ${shown(to)}`
}
