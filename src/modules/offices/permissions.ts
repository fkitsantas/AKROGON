// Permissions are defined in code (docs/authentication-and-permissions.md). Until offices can be edited (Phase 2) the Administrator's
// set is fixed here, and `can()` reads only who holds the office now.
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
] as const
export type Permission = (typeof PERMISSIONS)[number]

// Not the lodge's welfare, mailbox or finance records, which the Administrator office never holds by default.
const GRANTS: Record<string, readonly Permission[]> = { [ADMIN_OFFICE_ID]: PERMISSIONS }
export const permissionsOf = (officeId: string): readonly Permission[] => GRANTS[officeId] ?? []
