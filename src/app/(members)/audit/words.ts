// What each recorded action says in plain words. No database and no React: tests/audit-words.test.mjs reads this file and checks that every action code
// the modules write has a sentence here. An action that has none is shown as its code, quietly, never hidden.
/** One field of a change, as the audit entry recorded it. */
export type Change = { from: unknown; to: unknown }
/** What `sentence` needs to say an entry: who, in which office, which action code and what changed. */
export type Said = { actor: string; kind?: string; office: string | null; action: string; recordId?: string; changes: Record<string, Change> | null }

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// A person in a change is an address, except in a handover, which keeps the id: then no name is guessed.
const person = (value: unknown) => { const t = text(value); return t && !UUID.test(t) ? t : 'a person' }
const officeOf = (c: Said['changes']) => text(c?.office?.to) ?? text(c?.office?.from) ?? text(c?.name?.to)
const the = (name: string | null) => (name ? `the office of ${name}` : 'an office')

// Who did it, in words. The hosting account is not a person.
/** Who did it, in words. The hosting account, the maintenance code and the schedule are not people: decided by the kind of actor the entry stores (set by the code, in src/modules/offices/guard.ts), never by the name: a person's name is their own. */
const SYSTEM: Record<string, string> = { 'pilot-administrator': 'The hosting account', 'maintenance-code': 'The maintenance code', schedule: 'The schedule' }
export const actorName = (name: string, kind?: string) => (kind && Object.hasOwn(SYSTEM, kind) ? SYSTEM[kind]! : name)

type Say = (e: Said) => string
const SAYINGS: Record<string, Say> = {
  'lodge.settings.create': (e) => `saved the ${e.recordId === '2' ? 'chapter' : 'lodge'}’s details for the first time`,
  'lodge.settings.update': (e) => `changed the ${e.recordId === '2' ? 'chapter' : 'lodge'}’s details`,
  'lodge.shared.update': () => 'changed the settings that the lodge and the chapter share',
  'files.quota.set': () => 'changed the space for files',
  'lodge.look.set': (e) => `changed the look of the pages to ${LOOKS[String(e.changes?.look?.to)] ?? 'Lodge room'}`,
  'setup.bodies.saved': (e) => `chose what this installation runs: ${e.changes?.runs?.to === 'both' ? 'a lodge and its chapter' : e.changes?.runs?.to === 'chapter' ? 'a chapter' : 'a lodge'}`,
  'body.added': (e) => `added the ${e.recordId === '2' ? 'chapter' : 'lodge'} to this installation`,
  'body.closed': (e) => `closed the ${e.recordId === '2' ? 'chapter' : 'lodge'}: its offices were archived and its seats ended`,
  'body.reopened': (e) => `brought the ${e.recordId === '2' ? 'chapter' : 'lodge'} back, with its offices and no seats`,
  'backup.created': () => 'made a backup',
  'backup.downloaded': () => 'downloaded a backup',
  'backup.restored': () => 'restored the lodge from a backup',
  'update.started': (e) => `started the update to Akrogon ${e.recordId}`,
  'update.automatic': (e) => (e.changes?.automatic?.to ? 'switched on automatic updates' : 'switched off automatic updates'),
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
  'file.added': () => 'added a file',
  'file.moved': () => 'moved a file to another degree',
  'file.removed': () => 'removed a file',
  'file.damaged': () => 'found a file that is missing or no longer matches what was stored',
  'file.edited': () => 'changed the title or description of a file',
  'minutes.drafted': () => 'started the minutes of a meeting',
  'minutes.saved': () => 'saved a new version of draft minutes',
  'minutes.corrected': () => 'corrected confirmed minutes with a new version',
  'minutes.confirmed': () => 'confirmed the minutes of a meeting',
  'minutes.degree': () => 'changed the degree that may read minutes',
  'minutes.pdf': () => 'made the PDF of confirmed minutes',
  'clearance.opened': () => 'recorded a request for a clearance certificate',
  'clearance.stated': () => 'stated whether a member who asked for a clearance certificate is indebted',
  'clearance.issued': () => 'made the clearance certificate of a member',
  'clearance.delivered': () => 'recorded how a clearance certificate was given to the member',
  'clearance.withdrawn': () => 'withdrew a request for a clearance certificate',
  'mailbox.connected': () => 'connected a mailbox to an office',
  'mailbox.password.replaced': () => 'replaced the saved password of a mailbox',
  'mailbox.paused': () => 'paused a mailbox',
  'mailbox.resumed': () => 'started a mailbox again',
  'mailbox.granted': () => 'gave an office a level in a mailbox, or changed it',
  'mailbox.grant.ended': () => 'ended the level an office had in a mailbox',
  'mailbox.client.granted': () => 'let a person use a mailbox in their own mail client',
  'mailbox.client.reallowed': () => 'allowed a person to be shown the login of a mailbox once more',
  'mailbox.client.ended': () => 'ended a person’s leave to use a mailbox in their own mail client',
  'mailbox.client.revealed': () => 'was shown the login of a mailbox, for their own mail client',
  'mailbox.removed': () => 'removed the connection of a mailbox',
  'mail.draft.created': () => 'started a draft of an email',
  'mail.draft.saved': () => 'saved changes to a draft of an email',
  'mail.draft.submitted': () => 'sent a draft of an email for approval, or queued it',
  'mail.draft.recalled': () => 'took a draft of an email back for editing',
  'mail.draft.returned': () => 'sent a draft of an email back with a note',
  'mail.draft.finished': () => 'finished editing a draft of an email',
  'mail.draft.editing': () => 'started editing a draft of an email',
  'mail.draft.approved': () => 'approved an email to be sent',
  'mail.draft.withdrawn': () => 'withdrew a draft of an email, or stopped it before it was sent',
  'mail.draft.released': () => 'released an email that was held back',
  'mail.uncertain.delivered': () => 'said that an email of unknown outcome was delivered',
  'mail.uncertain.again': () => 'sent an email of unknown outcome again',
  'mail.held': () => 'an approved email was held back before sending',
  'mail.deferred': () => 'an approved email was put off for a few minutes because the mailbox has sent many in the last hour',
  'mail.sending': () => 'began sending an approved email',
  'mail.sent': () => 'an approved email was sent',
  'mail.retry': () => 'an approved email could not be handed over and will be tried again',
  'mail.failed': () => 'an approved email could not be sent and was given up',
  'mail.uncertain': () => 'an email was being sent when the connection failed: it is not known whether it arrived',
  'mail.message.deleted': () => 'deleted a message in a mailbox (it is removed from the mail server afterwards)',
  'mail.thread.deleted': () => 'deleted a whole conversation in a mailbox (it is removed from the mail server afterwards)',
  'mail.delete.retried': () => 'asked again for deleted messages to be removed from the mail server',
  'mail.delete.done': () => 'a deleted message was removed from the mail server',
  'mail.delete.failed': () => 'a deleted message could not be removed from the mail server and was given up',
  'member.added': () => 'added a member',
  'candidate.added': () => 'recorded a candidate',
  'candidate.outcome': () => 'recorded the outcome for a candidate',
  'candidate.initiated': () => 'made an elected candidate a member',
  'candidate.removed': () => 'removed a candidate',
  'member.contacts.set': () => 'changed a member’s contact details',
  'member.contacts.switched': () => 'switched the keeping of members’ phone and address',
  'member.imported': () => 'imported members from a file',
  'member.exported': () => 'took the list of members as a file',
  'member.link.invited': () => 'invited a member to link their sign-in',
  'member.link.created': () => 'made a link for a member to sign in with',
  'member.linked': () => 'linked a sign-in to a member’s record',
  'member.unlinked': () => 'unlinked a sign-in from a member’s record',
  'member.level.set': () => 'recorded a member’s degree',
  'member.level.voided': () => 'withdrew a recorded degree of a member',
  'member.title.set': (e) => e.changes?.title?.to === 'cleared' ? 'removed a member’s chosen title' : 'chose a member’s title',
  'member.status': () => 'changed the status of a member',
  'member.erased': () => 'erased the personal data of a former member',
  'task.added': () => 'added a task',
  'task.completed': () => 'marked a task done',
  'task.reopened': () => 'reopened a task',
  'task.edited': () => 'changed a task',
  'auth.recovery.used': () => 'signed in with the recovery file',
  'auth.session.ended': () => 'signed out of a browser',
  'auth.presence.hidden': () => 'chose to appear offline',
  'auth.presence.shown': () => 'chose to show as online again',
  'auth.sessions.others.ended': () => 'signed out of every other browser',
  'auth.passkey.added': (e) => `added a passkey${text(e.changes?.name?.to) ? ` called ${text(e.changes?.name?.to)}` : ''}`,
  'auth.passkey.renamed': (e) => `renamed a passkey to ${text(e.changes?.name?.to)}`,
  'auth.passkey.removed': () => 'removed a passkey',
  'auth.passkey.refused': () => 'was refused a sign-in with a passkey that may have been copied',
}
/** Every action code that has a sentence. A test checks the modules write no code outside it. */
export const KNOWN = Object.keys(SAYINGS)

// "Maria Hill gave the office of Secretary to maria@example.org". An unknown action is the code itself, so nothing is ever hidden.
/** One entry as a sentence. `known` is false for a code with no words, which is then shown as the code. */
export function sentence(e: Said): { text: string; known: boolean } {
  const say = SAYINGS[e.action]
  return say ? { text: `${actorName(e.actor, e.kind)} ${say(e)}`, known: true } : { text: `${actorName(e.actor, e.kind)}: ${e.action}`, known: false }
}

// The names of the fields in a change of the lodge's details; other fields show as they are named.
const FIELDS: Record<string, string> = {
  lodgeName: 'Name of the lodge', lodgeNumber: 'Lodge number', jurisdiction: 'Jurisdiction', currency: 'Currency', sharedName: 'Name for both', joinStyle: 'How the blue and the red meet', financialYearStartMonth: 'Financial year starts in',
  financialYearStartDay: 'Day of the month the year starts', timezone: 'Time zone', details: 'Details recorded', dateFormat: 'Date format', language: 'Language', look: 'Look', decision: 'Decision', incoming: 'New holder', applied: 'Changes applied', name: 'Name', seats: 'Seats', position: 'Place in the list',
  capacity: 'Role', seat: 'Seat', person: 'Person', permission: 'Permission', permissions: 'Permissions', office: 'Office', status: 'Status', title: 'Title', notes: 'Notes', dueAt: 'Due',
}
// The same fields in the history of the chapter's details.
const CHAPTER: Record<string, string> = { lodgeName: 'Name of the chapter', lodgeNumber: 'Chapter number' }
// The statuses of a handover as the code keeps them, in words.
const VALUES: Record<string, string> = { awaiting_approval: 'waiting for approval', invited: 'waiting for the new holder' }
// Never raw JSON: a list reads as its items, a set of fields as "Name: value" pairs.
const shown = (value: unknown): string => Array.isArray(value) ? value.map(shown).join(', ') : typeof value === 'object' && value !== null ? Object.entries(value).map(([key, item]) => `${FIELDS[key] ?? key}: ${shown(item)}`).join('; ') : typeof value === 'string' ? VALUES[value] ?? value : String(value)
const LOOKS: Record<string, string> = { full: 'Lodge room', original: 'Daylight' } // the stored values of the look, by the names people see
/** One changed field as 'Label: old to new'. The chapter has its own names for two fields. */
export function changeLine(name: string, change: Change, body: 'lodge' | 'chapter' = 'lodge'): string {
  const { from, to } = name === 'look' ? { from: LOOKS[String(change.from)] ?? change.from, to: LOOKS[String(change.to)] ?? change.to } : change
  const label = body === 'chapter' && name in CHAPTER ? CHAPTER[name]! : (FIELDS[name] ?? name)
  if (from === null || from === undefined || from === '') return `${label}: was empty, now ${shown(to)}`
  if (to === null || to === undefined || to === '') return `${label}: ${shown(from)}, now empty`
  return `${label}: ${shown(from)} to ${shown(to)}`
}
