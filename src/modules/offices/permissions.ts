// Permissions are defined in code (docs/authentication-and-permissions.md). A lodge chooses which office holds which of these, and cannot invent others.
// Only a permission that some module enforces today is in PERMISSIONS, and only those are offered on the screens. The others are in PLANNED_PERMISSIONS,
// for the documents: a lodge must not be shown a switch that does nothing.

/** The fixed id of the Administrator office. No migration makes its row: the first Administrator's action does. */
export const ADMIN_OFFICE_ID = 'a3d1c0de-0000-4000-8000-000000000001'
/** Its name. No other office, in either body, may take it. */
export const ADMIN_OFFICE_NAME = 'Administrator'

/**
 * A body is a lodge or a chapter (docs/research/craft-and-royal-arch-design.md). Offices, handovers and what they grant belong to one body. The Administrator office
 * belongs to the whole installation: its scope is 'installation', and its holder acts in every open body.
 */
export const BODIES = ['lodge', 'chapter'] as const
export type Body = (typeof BODIES)[number]
/** A body, or 'installation' for the Administrator office, which belongs to both. */
export type Scope = Body | 'installation'
/** Narrows an unknown value to a body. */
export const isBody = (value: unknown): value is Body => (BODIES as readonly unknown[]).includes(value)

/**
 * Four permissions are about the whole installation and are held through any seat. The others are held in one body: a permission granted by a lodge office
 * opens nothing of the chapter's, and the reverse.
 */
export const INSTALLATION_PERMISSIONS = [
  'backups.manage', // make, list and download backups
  'backups.restore',
  'updates.manage', // check for and install updates
  'database.apply', // apply database changes
] as const
/** Permissions held in one body: a lodge seat grants nothing in the chapter. Each is enforced by some service. */
export const BODY_PERMISSIONS = [
  'settings.view',
  'settings.edit',
  'audit.view',
  'offices.view', // the offices, their holders and their history
  'offices.manage', // create, edit, reorder and archive offices; set their permissions; assign people
  'tasks.manage', // read and change the tasks of an office the person holds (requirePermissionIn: never another office's)
  'transfers.manage', // start, send, resend, cancel and complete handovers of offices, and Installations of them
  'members.view', // the list and the page of the members of the body
  'members.create', // add a person as a member of the body
  'members.status', // resign, suspend, exclude, mark deceased or restore a member of the body
  'members.invite', // invite a person to link their sign-in to their record, and unlink it
  'levels.set', // record or void the degree of another member of the body, and set their title (never their own)
  'members.contact.view', // see and change the phone and address of the members of the body, when the body keeps them
  'candidates.manage', // record a candidate, the outcome the body reached, and make an elected candidate a member (initiate, exalt)
  'members.delete', // erase a member's personal data once every membership has ended (anonymise); the history stays
  'files.manage', // add, move and remove the files of the body, at or below the person's own degree in it (never above)
  'installation.elect', // set, or change, the Master Elect (the Principals Elect of a chapter); held by the Master and the Secretary, and an Administrator only while both seats are empty
  'meetings.view', // the body's calendar of meetings and the work to be done at each
  'meetings.edit', // make, change, cancel and plan the work of the body's meetings
  'meetings.summon', // prepare and send the summons of a meeting
  'meetings.attend', // see the replies and the dining numbers of a meeting, and record who was present
  'meetings.door', // see the door sheet of a meeting (names, no contacts): the Inner Guard and the Tyler
  'mailbox.view', // the office's own level 1 in its mailboxes: see the shared threads (mailbox access is computed in src/modules/mailbox/access.ts)
  'mailbox.draft', // level 2: also write and submit drafts
  'mailbox.send', // level 3: also approve and send
  'mailbox.manage', // level 4: also grant and end other offices' levels in the mailbox
  'mailbox.connect', // connect an office's mailbox, replace its password, pause it; gives no right to read any message or to see its password (the Administrator holds it and reads nothing; only the Administrator office may allow a person to use the mailbox in their own mail client, #192)
  'minutes.manage', // draft, correct and confirm the minutes of the body's meetings, set the degree that may read them, and make their PDF
  'clearance.manage', // record and withdraw a member's request for a clearance certificate (Rule 175), and see the requests of the body
  'clearance.state', // state whether a member who asked for a certificate is indebted, to what date, and when a debt was discharged (the Treasurer's)
] as const
/** Every permission a lodge may give, and the only ones offered on the screens. */
export const PERMISSIONS = [...INSTALLATION_PERMISSIONS, ...BODY_PERMISSIONS] as const
export type InstallationPermission = (typeof INSTALLATION_PERMISSIONS)[number]
export type BodyPermission = (typeof BODY_PERMISSIONS)[number]
export type Permission = InstallationPermission | BodyPermission
/** True for a permission of the whole installation, which needs no body. */
export const isInstallationPermission = (permission: Permission): permission is InstallationPermission => (INSTALLATION_PERMISSIONS as readonly string[]).includes(permission)
/** The scope a record is asked in: a body, 'installation' or 'any' (see heldIn). */
export type RecordScope = Scope | 'any'
type Seat = { body: Scope; permissions: readonly Permission[] }
/**
 * What a person holds in one scope, from their seats (each with the scope of its office and what it grants), given the bodies that are open. The one place that adds seats
 * together: nothing else may flat-map the permissions of the seats. The scopes:
 *  - a body ('lodge', 'chapter'): the seats of that body and the Administrator's, and only while that body is open: a closed body counts for nothing;
 *  - 'installation' (a record of the Administrator office, or what is done to the whole installation): everything from a seat of the Administrator office, the permissions
 *    of the whole installation from any seat, and a permission of a body only when it is held in EVERY open body. A lodge's officer, or a chapter's, alone does not
 *    count for what belongs to both. With one body open this is that body's;
 *  - 'any' (a record that does not exist): what is held in at least one open body, so that nobody learns anything from the answer.
 * With no body open, or none that can be read, only the Administrator's seat holds anything, and only the host's permissions.
 */
export function heldIn(holds: readonly Seat[], scope: RecordScope, open: readonly Body[]): Set<Permission> {
  // A closed body gives no right, whatever the permission: its seats do not count, the Administrator's always does.
  const live = holds.filter((h) => h.body === 'installation' || open.includes(h.body as Body))
  const inBody = (body: Body): Permission[] => (open.includes(body) ? live.filter((h) => h.body === body || h.body === 'installation').flatMap((h) => h.permissions) : [])
  const host = (seats: readonly Seat[]) => seats.flatMap((h) => h.permissions).filter((p) => (INSTALLATION_PERMISSIONS as readonly string[]).includes(p))
  if (scope === 'lodge' || scope === 'chapter') return new Set(inBody(scope))
  if (scope === 'any') return new Set(open.flatMap(inBody))
  const admin = holds.filter((h) => h.body === 'installation')
  if (!open.length) return new Set(host(admin)) // the bodies cannot be read, or none is open: only the Administrator's seat, and only for the host's permissions
  const everywhere = open.map((body) => new Set(inBody(body)))
  return new Set([...admin.flatMap((h) => h.permissions), ...host(live), ...BODY_PERMISSIONS.filter((p) => everywhere.every((set) => set.has(p)))])
}

/**
 * The bodies that are open, from the rows of lodge_settings (slot 1 the lodge, slot 2 the chapter). The lodge is open unless its row exists and is closed (a lodge that never
 * saved its settings has no row); the chapter is open only if its row exists and is not closed. An installation with only a chapter says so by a closed row for the lodge.
 */
export const openFrom = (rows: readonly { slot: number; closedAt?: Date | null }[]): Body[] => {
  const lodge = rows.find((r) => r.slot === 1), chapter = rows.find((r) => r.slot === 2)
  return [...(lodge?.closedAt ? [] : ['lodge' as const]), ...(chapter && !chapter.closedAt ? ['chapter' as const] : [])]
}

/**
 * What a call of the guard must say besides the permission: nothing for an installation permission, and the body (or, for a record of the Administrator office,
 * 'installation') for any other. A call without it does not compile.
 */
export type ScopeArgs<P extends Permission> = [P] extends [InstallationPermission] ? [] : [RecordScope] // not spread over a union: a permission that might be a body's needs a scope

/**
 * What the table "Default offices" in authentication-and-permissions.md names, and no module enforces yet. Not offered by the interface.
 */
export const PLANNED_PERMISSIONS = [
  'members.edit', 'documents.manage', 'finance.view', 'finance.manage',
  'welfare.manage', 'transfers.approve',
] as const

/** The words each permission has on the screens. */
export const LABELS: Record<Permission, string> = {
  'backups.manage': 'Make, list and download backups (whole installation, both bodies)',
  'backups.restore': 'Restore a backup (whole installation, both bodies)',
  'updates.manage': 'Check for and install updates (whole installation, both bodies)',
  'database.apply': 'Apply database changes (whole installation, both bodies)',
  'settings.view': 'See the lodge settings',
  'settings.edit': 'Change the lodge settings',
  'audit.view': 'See the history of changes',
  'offices.view': 'See the offices and who holds them',
  'offices.manage': 'Create and change offices, their permissions and who holds them',
  'tasks.manage': 'See and change the tasks of the office',
  'transfers.manage': 'Start, send, cancel and complete handovers of offices',
  'members.view': 'See the members and their status',
  'members.create': 'Add a member',
  'members.status': 'Change a member’s status: resignation, suspension, exclusion, death, return',
  'members.invite': 'Invite a member to link their sign-in to their record, and unlink it',
  'levels.set': 'Record a member’s degree and set their title',
  'members.contact.view': 'See and change members’ phone and address',
  'candidates.manage': 'Record candidates for membership, the outcome the lodge reached, and make an elected candidate a member',
  'members.delete': 'Erase a former member’s personal data, keeping the history',
  'files.manage': 'Add, move and remove the files of the body, up to the officer’s own degree',
  'installation.elect': 'Set the Master Elect (the Principals Elect in a chapter)',
  'meetings.view': 'See the calendar of meetings and the work to be done',
  'meetings.edit': 'Make and change meetings and the work to be done at them',
  'meetings.summon': 'Prepare and send the summons of a meeting',
  'meetings.attend': 'See the replies and the dining numbers, and record who was present',
  'meetings.door': 'See the door sheet of a meeting: who is expected, the visitors and the dinner numbers',
  'mailbox.view': 'See the shared mail of the office’s own mailboxes',
  'mailbox.draft': 'Also write drafts of replies in the office’s mailboxes, for approval',
  'mailbox.send': 'Also approve and send mail from the office’s mailboxes',
  'mailbox.manage': 'Also give other offices of the body a level in the office’s mailboxes, and end it',
  'mailbox.connect': 'Connect an office’s mailbox, replace its password and pause it (this gives no right to read its mail or to see its password)',
  'minutes.manage': 'Write, correct and confirm the minutes, and say which degree may read them',
  'clearance.manage': 'Record and withdraw requests for clearance certificates',
  'clearance.state': 'State whether a member asking for a clearance certificate is indebted',
}

/** Whether a seat is the holder's or a deputy's. Each has its own permissions. */
export type Capacity = 'holder' | 'deputy'
/** Both capacities, holder first. */
export const CAPACITIES: readonly Capacity[] = ['holder', 'deputy']
/** Narrows an unknown value to a permission that is offered. */
export const isPermission = (value: unknown): value is Permission => (PERMISSIONS as readonly unknown[]).includes(value)

/**
 * The holder of the Administrator office always has these, whatever the table says: it is the floor that cannot be lost, and the only way to get into a copy whose
 * permission table is empty or missing (a restored older backup, or an update not yet applied). The office is for looking after the website, so its set is a WRITTEN
 * list, not "every permission": a permission added later is not in it unless somebody adds it here, or says in NOT_FOR_ADMINISTRATOR that it is not for the office
 * (a test fails until one of the two is done). Today it holds the host's permissions and settings, history, offices, tasks, handovers and the Elect; every one in NOT_FOR_ADMINISTRATOR is left out. Every other grant is a row.
 */
export const ADMINISTRATOR_PERMISSIONS: readonly Permission[] = [
  'backups.manage', 'backups.restore', 'updates.manage', 'database.apply',
  'settings.view', 'settings.edit', 'audit.view', 'offices.view', 'offices.manage', 'tasks.manage', 'transfers.manage', 'installation.elect', 'mailbox.connect',
]
/** Permissions that are not for the Administrator office (members, files, calendar, minutes). The Administrator may seat OTHER people who hold them, never themself (assignPerson). */
export const NOT_FOR_ADMINISTRATOR: readonly Permission[] = ['mailbox.view', 'mailbox.draft', 'mailbox.send', 'mailbox.manage', 'members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'members.contact.view', 'candidates.manage', 'levels.set', 'files.manage', 'meetings.view', 'meetings.edit', 'meetings.summon', 'meetings.attend', 'meetings.door', 'minutes.manage', 'clearance.manage', 'clearance.state'] // the office is for the website, not for the lodge's people (owner's decision, 8 December 2026) and the calendar is the lodge's own
/** What a seat always grants, whatever the table says: only the Administrator office's holder has any. */
export const fixedPermissions = (officeId: string, capacity: Capacity): readonly Permission[] => officeId === ADMIN_OFFICE_ID && capacity === 'holder' ? ADMINISTRATOR_PERMISSIONS : []

/**
 * The starting set: the officers of a Craft lodge under the United Grand Lodge of England, in the order of its Rule 104, then two that the rule does not name.
 * Added by the first Administrator's action and by a button, never by a migration. Only permissions that some module enforces today (the rest of the table in
 * authentication-and-permissions.md is planned). Every holder gets tasks.manage and the calendar to see (the Master, the Secretary and the Director of Ceremonies also edit it), and nothing more, except what the Master and the Secretary had before:
 * the Master sees the offices and the settings and manages handovers, the Secretary sees the settings; and the members: the Master sees them, the Secretary sees, adds, changes the status of and links them, the Membership Officer sees, adds and links them. The Master, the Secretary and the Membership Officer also set degrees (owner's decision, 8 December 2026: the Master sets the Secretary's own). The Master and the Secretary also set the Master Elect (installation.elect). The Administrator is not here: the first Administrator's action makes it.
 * `role` is stored on the office (offices.role), for features that must find it whatever it is called later; a lookup never uses a name.
 */
export type DefaultOffice = { role: string; name: string; description: string; seats: number; holder: readonly Permission[]; deputy: readonly Permission[] }
// Every officer sees the calendar; the Master, the Secretary and the Director of Ceremonies also make it.
const office = (role: string, name: string, description: string, seats = 1, holder: readonly Permission[] = ['tasks.manage']): DefaultOffice => ({ role, name, description, seats, holder: [...holder, 'meetings.view', ...(CALENDAR_MAKERS.includes(role) ? ['meetings.edit' as const] : []), ...(SUMMONERS.includes(role) ? ['meetings.summon' as const] : []), ...(ATTENDANCE.includes(role) ? ['meetings.attend' as const] : []), ...(DOOR.includes(role) ? ['meetings.door' as const] : [])], deputy: [] })
const CALENDAR_MAKERS = ['master', 'secretary', 'director-of-ceremonies', 'first-principal', 'scribe-e']
// The Secretary (Scribe E.) prepares and sends the summons; with the Director of Ceremonies, sees the replies and records who was present (#146).
const SUMMONERS = ['secretary', 'scribe-e']
const ATTENDANCE = ['secretary', 'scribe-e', 'director-of-ceremonies']
// The door officers see the door sheet (#159); they do not record attendance or see the replies page.
const DOOR = ['inner-guard', 'tyler', 'janitor']
/**
 * The roles of which a body has one office at a time (offices.head_marker, with a unique key). The Master of a lodge; the First Principal of a chapter.
 */
export const HEAD_ROLES: readonly string[] = ['master', 'first-principal']
/** The lodge's starting set, written by writeStartingSet (starting-set.ts). */
export const DEFAULT_OFFICES: readonly DefaultOffice[] = [
  office('master', 'Worshipful Master', 'Presides over the lodge and its meetings.', 1, ['offices.view', 'settings.view', 'tasks.manage', 'transfers.manage', 'installation.elect', 'members.view', 'levels.set']),
  office('senior-warden', 'Senior Warden', 'Second in the lodge; helps the Master and takes the chair when asked.'),
  office('junior-warden', 'Junior Warden', 'Third in the lodge; looks after the lodge’s order and its refreshment.'),
  office('immediate-past-master', 'Immediate Past Master', 'The Master who came just before, there to advise the lodge.'),
  office('chaplain', 'Chaplain', 'Leads the lodge’s prayers.'),
  office('treasurer', 'Treasurer', 'Keeps the lodge’s accounts and its money.', 1, ['tasks.manage', 'clearance.state']),
  office('secretary', 'Secretary', 'Keeps the lodge’s records and correspondence.', 1, ['settings.view', 'tasks.manage', 'installation.elect', 'members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'members.contact.view', 'candidates.manage', 'levels.set', 'files.manage', 'minutes.manage', 'clearance.manage']),
  office('director-of-ceremonies', 'Director of Ceremonies', 'Plans and directs the ceremonies and the movements in the lodge.'),
  office('almoner', 'Almoner', 'Looks after the welfare of members, their families and widows.'),
  office('charity-steward', 'Charity Steward', 'Looks after the lodge’s giving to charity.'),
  office('membership-officer', 'Membership Officer', 'Looks after enquiries and candidates.', 1, ['tasks.manage', 'members.view', 'members.create', 'members.invite', 'levels.set']),
  office('mentor', 'Mentor', 'Helps new members learn and settle into the lodge.', 1, ['tasks.manage', 'files.manage']),
  office('senior-deacon', 'Senior Deacon', 'Assists the Master and the Senior Warden, and guides candidates.'),
  office('junior-deacon', 'Junior Deacon', 'Assists the Senior Warden and the Junior Warden, and carries messages.'),
  office('assistant-director-of-ceremonies', 'Assistant Director of Ceremonies', 'Helps the Director of Ceremonies.'),
  office('organist', 'Organist', 'Plays the music for the lodge.'),
  office('assistant-secretary', 'Assistant Secretary', 'Helps the Secretary.'),
  office('inner-guard', 'Inner Guard', 'Watches the inside of the door and admits those entitled to come in.'),
  office('steward', 'Steward', 'Helps with the arrangements and the refreshment of the lodge.', 4),
  office('tyler', 'Tyler', 'Guards the outside of the door of the lodge.'),
  office('royal-arch-representative', 'Royal Arch Representative', 'Keeps the lodge in touch with the Royal Arch chapter attached to it.'),
  office('lodge-preceptor', 'Lodge Preceptor', 'Helps members learn the work of the lodge.'),
]

/**
 * The chapter's starting set: the offices of the Royal Arch and nothing else (owner's decision, 8 December 2026), in the order of Regulation 48 as the design lists it
 * (docs/research/craft-and-royal-arch-design.md, section 5). No Membership Officer: Scribe E. does that work. No past-principals office, and none of the letters Z, H, J.
 * Every holder has tasks.manage. The First Principal is the chapter's head, as the Master is the lodge's, so gets the same four. Scribe E. gets the Secretary's.
 * The members and levels permissions are Scribe E.'s (and the First Principal's members.view and levels.set), and installation.elect (the Principals Elect's setting) is the First Principal's and Scribe E.'s, the equivalent of the Master's and the Secretary's.
 * The offices of a private chapter and their precedence, as in Royal Arch Regulation 48 (UGLE, July 2026 edition): the Principals, Scribes, Treasurer, Principal Sojourner and two Assistant Sojourners are regular; the rest are additional ("if any"). Checked by the owner on 9 December 2026.
 */
export const CHAPTER_OFFICES: readonly DefaultOffice[] = [
  office('first-principal', 'First Principal', 'Presides over the chapter and its meetings.', 1, ['offices.view', 'settings.view', 'tasks.manage', 'transfers.manage', 'installation.elect', 'members.view', 'levels.set']),
  office('second-principal', 'Second Principal', 'Second in the chapter; helps the First Principal and takes the chair when asked.'),
  office('third-principal', 'Third Principal', 'Third in the chapter; helps the First and Second Principals.'),
  office('scribe-e', 'Scribe E.', 'Keeps the chapter’s records and correspondence, and looks after its members.', 1, ['settings.view', 'tasks.manage', 'installation.elect', 'members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'members.contact.view', 'candidates.manage', 'levels.set', 'files.manage', 'minutes.manage', 'clearance.manage']),
  office('scribe-n', 'Scribe N.', 'Keeps the chapter’s second record and helps the Scribe E.'),
  office('treasurer', 'Treasurer', 'Keeps the chapter’s accounts and its money.', 1, ['tasks.manage', 'clearance.state']),
  office('director-of-ceremonies', 'Director of Ceremonies', 'Plans and directs the ceremonies and the movements in the chapter.'),
  office('almoner', 'Almoner', 'Looks after the welfare of companions, their families and widows.'),
  office('charity-steward', 'Charity Steward', 'Looks after the chapter’s giving to charity.'),
  office('mentor', 'Mentor', 'Helps new companions learn and settle into the chapter.'),
  office('principal-sojourner', 'Principal Sojourner', 'Guides and presents the candidates in the ceremony of exaltation.'),
  office('assistant-sojourner', 'Assistant Sojourner', 'Helps the Principal Sojourner.', 2),
  office('assistant-director-of-ceremonies', 'Assistant Director of Ceremonies', 'Helps the Director of Ceremonies.'),
  office('organist', 'Organist', 'Plays the music for the chapter.'),
  office('assistant-scribe-e', 'Assistant Scribe E.', 'Helps the Scribe E.'),
  office('steward', 'Steward', 'Helps with the arrangements and the refreshment of the chapter.', 2), // Regulation 48 names Stewards without a number: two seats is our default
  office('janitor', 'Janitor', 'Guards the outside of the door of the chapter.'),
]
