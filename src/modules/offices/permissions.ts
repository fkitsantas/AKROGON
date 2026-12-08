// Permissions are defined in code (docs/authentication-and-permissions.md). A lodge chooses which office holds which of these, and cannot invent others.
// Only a permission that some module enforces today is in PERMISSIONS, and only those are offered on the screens. The others are in PLANNED_PERMISSIONS,
// for the documents: a lodge must not be shown a switch that does nothing.
export const ADMIN_OFFICE_ID = 'a3d1c0de-0000-4000-8000-000000000001'
export const ADMIN_OFFICE_NAME = 'Administrator'

export const PERMISSIONS = [
  'backups.manage', // make, list and download backups
  'backups.restore',
  'updates.manage', // check for and install updates
  'database.apply', // apply database changes
  'settings.view',
  'settings.edit',
  'audit.view',
  'offices.view', // the offices, their holders and their history
  'offices.manage', // create, edit, reorder and archive offices; set their permissions; assign people
  'tasks.manage', // read and change the tasks of an office the person holds (requirePermissionIn: never another office's)
  'transfers.manage', // start, send, resend, cancel and complete handovers of offices, and Installations of them
] as const
export type Permission = (typeof PERMISSIONS)[number]

// What the table "Default offices" in authentication-and-permissions.md names, and no module enforces yet. Not offered by the interface.
export const PLANNED_PERMISSIONS = [
  'members.view', 'members.edit', 'meetings.view', 'meetings.edit', 'documents.manage', 'clearance.manage', 'finance.view', 'finance.manage',
  'welfare.manage', 'candidates.manage', 'mailbox.view', 'mailbox.send', 'transfers.approve',
] as const

export const LABELS: Record<Permission, string> = {
  'backups.manage': 'Make, list and download backups',
  'backups.restore': 'Restore a backup',
  'updates.manage': 'Check for and install updates',
  'database.apply': 'Apply database changes',
  'settings.view': 'See the lodge settings',
  'settings.edit': 'Change the lodge settings',
  'audit.view': 'See the history of changes',
  'offices.view': 'See the offices and who holds them',
  'offices.manage': 'Create and change offices, their permissions and who holds them',
  'tasks.manage': 'See and change the tasks of the office',
  'transfers.manage': 'Start, send, cancel and complete handovers of offices',
}

export type Capacity = 'holder' | 'deputy'
export const CAPACITIES: readonly Capacity[] = ['holder', 'deputy']
export const isPermission = (value: unknown): value is Permission => (PERMISSIONS as readonly unknown[]).includes(value)

// The holder of the Administrator office always has every permission, whatever the table says: it is the floor that cannot be lost, and the only way
// to get into a copy whose permission table is empty or missing (a restored older backup, or an update not yet applied). Every other grant is a row.
export const fixedPermissions = (officeId: string, capacity: Capacity): readonly Permission[] => officeId === ADMIN_OFFICE_ID && capacity === 'holder' ? PERMISSIONS : []

// The starting set: the officers of a Craft lodge under the United Grand Lodge of England, in the order of its Rule 104, then two that the rule does not name.
// Added by the first Administrator's action and by a button, never by a migration. Only permissions that some module enforces today (the rest of the table in
// authentication-and-permissions.md is planned). Every holder gets tasks.manage and nothing more, except what the Master and the Secretary had before:
// the Master sees the offices and the settings and manages handovers, the Secretary sees the settings. The Administrator is not here: the first Administrator's action makes it.
// `key` is stable, for features that must find an office whatever it is called later; it is not stored (no column), so such a feature finds it by name.
export type DefaultOffice = { key: string; name: string; description: string; seats: number; holder: readonly Permission[]; deputy: readonly Permission[] }
const office = (key: string, name: string, description: string, seats = 1, holder: readonly Permission[] = ['tasks.manage']): DefaultOffice => ({ key, name, description, seats, holder, deputy: [] })
export const DEFAULT_OFFICES: readonly DefaultOffice[] = [
  office('worshipful-master', 'Worshipful Master', 'Presides over the lodge and its meetings.', 1, ['offices.view', 'settings.view', 'tasks.manage', 'transfers.manage']),
  office('senior-warden', 'Senior Warden', 'Second in the lodge; helps the Master and takes the chair when asked.'),
  office('junior-warden', 'Junior Warden', 'Third in the lodge; looks after the lodge’s order and its refreshment.'),
  office('immediate-past-master', 'Immediate Past Master', 'The Master who came just before, there to advise the lodge.'),
  office('chaplain', 'Chaplain', 'Leads the lodge’s prayers.'),
  office('treasurer', 'Treasurer', 'Keeps the lodge’s accounts and its money.'),
  office('secretary', 'Secretary', 'Keeps the lodge’s records and correspondence.', 1, ['settings.view', 'tasks.manage']),
  office('director-of-ceremonies', 'Director of Ceremonies', 'Plans and directs the ceremonies and the movements in the lodge.'),
  office('almoner', 'Almoner', 'Looks after the welfare of members, their families and widows.'),
  office('charity-steward', 'Charity Steward', 'Looks after the lodge’s giving to charity.'),
  office('membership-officer', 'Membership Officer', 'Looks after enquiries and candidates.'),
  office('mentor', 'Mentor', 'Helps new members learn and settle into the lodge.'),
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
