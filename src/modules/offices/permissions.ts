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

// The starting set, added by a button and never by a migration. Only permissions that are enforced today; the rest of the table in
// authentication-and-permissions.md is planned. The Administrator is not here: the first Administrator's action makes it.
export const DEFAULT_OFFICES: readonly { name: string; description: string; seats: number; holder: readonly Permission[]; deputy: readonly Permission[] }[] = [
  { name: 'Worshipful Master', description: 'Presides over the lodge.', seats: 1, holder: ['offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'], deputy: [] },
  { name: 'Secretary', description: 'Keeps the lodge’s records and correspondence.', seats: 1, holder: ['settings.view', 'tasks.manage'], deputy: [] },
  { name: 'Treasurer', description: 'Keeps the lodge’s accounts.', seats: 1, holder: ['tasks.manage'], deputy: [] },
  { name: 'Almoner', description: 'Looks after the welfare of members and their families.', seats: 1, holder: ['tasks.manage'], deputy: [] },
  { name: 'Membership Officer', description: 'Looks after candidates and enquiries.', seats: 1, holder: ['tasks.manage'], deputy: [] },
]
