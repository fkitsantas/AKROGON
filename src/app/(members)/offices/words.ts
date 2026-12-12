import type { Permission } from '../../../modules/offices/permissions'

// What the office screens say in plain words: permissions in groups with what each lets a person do, and days as a reader says them. History sentences are in audit/words.ts.
// Record<Permission, ...> makes a new permission a compile error here, so it cannot be left without words.
/** Words for one permission: a label, what it lets a person do, and optionally a warning. */
export type Words = { label: string; does: string; heavy?: string }
/** The plain words for every permission: its label, what it lets a person do, and the warning when it is a heavy one. */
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
  'members.view': { label: 'See the members', does: 'Open the list of members and see each one’s name, number and status.' },
  'members.create': { label: 'Add a member', does: 'Add a person to the lodge’s members.' },
  'members.invite': { label: 'Link a member’s sign-in', does: 'Invite a member to link their sign-in to their record, so that they can use the members’ area, and unlink it.' },
  'levels.set': { label: 'Set members’ degrees', does: 'Record the degree of a member and set their title. Nobody can do this for themselves, and the history shows who did it.', heavy: 'A member’s degree decides which files they can open.' },
  'files.manage': { label: 'Manage the files', does: 'Move, describe and remove the files kept for the body, up to the officer’s own degree and never above it.', heavy: 'A file is opened by every member of that degree and above.' },
  'members.delete': { label: 'Erase a former member’s data', does: 'Replace the name and remove the email of a person whose every membership has ended. Their membership, status and degree history stays, with no name. Copies in backups remain.', heavy: 'Erasure cannot be undone. Needs a sign-in from the last 15 minutes.' },
  'members.contact.view': { label: 'See members’ phone and address', does: 'See and change the phone number and the address of the members, when the lodge has switched them on.', heavy: 'Contact details are personal data. Give this only to the officers who must write to or call members.' },
  'candidates.manage': { label: 'Keep the candidates', does: 'Record who is proposed for membership and who proposed and seconded them, record the outcome the body reached, and make an elected candidate a member with their first degree.', heavy: 'A candidate who is not elected, or withdraws, loses their name and email when the outcome is recorded.' },
  'members.status': { label: 'Change a member’s status', does: 'Record a resignation, a suspension, an exclusion or a death, and bring a member back.' },
  'installation.elect': { label: 'Set the Master Elect', does: 'Choose who is to be Master next (the Principals in a chapter). The Master or the Secretary may do it. An Administrator may do it only while both their seats are empty.' },
  'meetings.view': { label: 'See the meetings', does: 'Open the calendar and see each meeting and the work to be done at it.' },
  'meetings.summon': { label: 'Send the summons', does: 'Prepare the summons of a meeting (the business, the dinner and its price) and send it to the members.' },
  'meetings.attend': { label: 'See the replies and record who came', does: 'See who has said they will come and the numbers for dinner, and record who was present afterwards.' },
  'meetings.door': { label: 'See the door sheet', does: 'See and print the sheet for the door of a meeting: the members and guests expected, the visitors announced and the numbers for dinner. Names only.' },
  'minutes.manage': { label: 'Keep the minutes', does: 'Write the minutes of a meeting that was held, confirm them once a later meeting approves them, correct them with a new version, and say which degree may read them.' },
  'clearance.manage': { label: 'Keep the clearance requests', does: 'Record that a member has asked for a clearance certificate, and withdraw the request. Nobody can refuse a certificate because a member is in arrears.' },
  'clearance.state': { label: 'Say whether a member is indebted', does: 'For a member who has asked for a clearance certificate, state whether he is indebted, to what date he has paid, and when a debt was discharged. Never for your own record.' },
  'mailbox.view': { label: 'Read the office’s mail', does: 'See the shared mail of the mailboxes this office owns.' },
  'mailbox.draft': { label: 'Draft replies', does: 'Also write replies in the office’s mailboxes and submit them for approval. Nothing is sent until someone with the right to send approves it.' },
  'mailbox.send': { label: 'Approve and send mail', does: 'Also approve a draft and send it from the office’s mailbox.' },
  'mailbox.manage': { label: 'Share the mailbox', does: 'Also give another office of the same body a level in this office’s mailboxes (read, draft or send), and take it away.' },
  'mailbox.connect': { label: 'Connect a mailbox', does: 'Connect the mailbox of an office, replace its saved password and pause it. This does not let the person read the mail or see the password.' },
  'meetings.edit': { label: 'Plan the meetings', does: 'Add, change and cancel meetings, and say what work is to be done at each.' },
}
/** The groups the permissions are shown in on the Permissions tab. */
export const GROUPS: { title: string; items: Permission[] }[] = [
  { title: 'Backups and updates', items: ['backups.manage', 'backups.restore', 'updates.manage', 'database.apply'] },
  { title: 'The lodge', items: ['settings.view', 'settings.edit', 'audit.view'] },
  { title: 'Offices and handovers', items: ['offices.view', 'offices.manage', 'transfers.manage', 'installation.elect'] },
  { title: 'Members', items: ['members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'members.contact.view', 'candidates.manage', 'levels.set'] },
  { title: 'Files', items: ['files.manage'] },
  { title: 'Clearance certificates', items: ['clearance.manage', 'clearance.state'] },
  { title: 'Tasks', items: ['tasks.manage'] },
  { title: 'Mailboxes', items: ['mailbox.view', 'mailbox.draft', 'mailbox.send', 'mailbox.manage', 'mailbox.connect'] },
  { title: 'Meetings', items: ['meetings.view', 'meetings.edit', 'meetings.summon', 'meetings.attend', 'meetings.door', 'minutes.manage'] },
]

// Days are read in the lodge's time zone (platform/zone.ts); a due date is a calendar day and is read as that date.
export { calendarDay as day, daysUntilCalendarDay as daysFrom } from '../../../platform/zone'

/** The one or two letters of an office's badge, taken from the first holder's address. */
export const initials = (email: string) => (email.split('@')[0] ?? '').split(/[._+-]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('') || '?'

// "A", "A and B", "A and 2 others".
export const holderLine = (emails: string[]) => emails.length < 3 ? emails.join(' and ') : `${emails[0]} and ${emails.length - 1} others`
/** `n` with its word in the right form: '1 office', '2 offices'. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
