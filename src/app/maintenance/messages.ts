// The words for the maintenance page: what a restore says about each phase, and what each failure code means. The code itself is never shown.
/** What the restore says at each phase it has recorded. */
export const PHASES: Record<string, string> = {
  checked: 'The backup was checked. Nothing has been removed yet.', dropping: 'Removing the current tables.', dropped: 'The current tables are removed.',
  rebuilt: 'The tables are built again.', loading: 'Putting the records back.', loaded: 'The records are back. Finishing.',
}
const messages: Record<string, string> = {
  BUSY: 'Something is already being done. Please wait a few minutes and reload this page.',
  MIGRATION_IN_PROGRESS: 'Another run holds the database. Please wait a few minutes and reload this page.',
  DATABASE_UNREACHABLE: 'The database cannot be reached, so going back is not safe yet. Check the database connection, or wait two minutes and try again.',
  LOST: 'Something else changed this update while you were pressing the button. Reload this page to see where things stand.',
  UNFINISHED: 'This cannot be done in the state shown on this page.',
  WRONG_VERSION: 'This is not the version that was installed for this update. Restart the app in your hosting control panel, then reload this page.',
  CHANGED_SINCE_BACKUP: 'Records changed after the backup was made. Nothing has been changed. Make a new backup, then try again.',
  NO_BACKUP: 'The backup that was made for this update cannot be found or does not check out. Nothing has been changed. If this page offers a new backup, make one and try again.',
  FILE_DAMAGED: 'A file kept by the lodge is damaged, so a backup of it would be no copy. Nothing has been changed. Look at the history for the damaged file, put it right or remove it, and try again.',
  UPDATE_NOT_ACCEPTED: 'The new version has not been accepted yet, so the previous version could still be put back. Wait a minute, reload this page and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing has been changed.',
  RESTART_NEEDED: 'An earlier restore put the previous version back. Restart the app in your hosting control panel, then reload this page.',
  NOT_FIRST_INSTALL: 'Starting again is only possible for a first installation, which had nothing in it. This one had, so only a restore can put it right.',
  BAD_BACKUP: 'The backup file is damaged or incomplete, so it was not used.',
  CROSS_FAMILY: 'The backup was made on a different kind of database (MariaDB or MySQL, against PostgreSQL), so it cannot be put back on this one.',
  NEWER_BACKUP: 'The backup was made by a newer version of Akrogon than the one running now. Install that version first.',
  UNKNOWN_SCHEMA: 'The backup holds tables or columns that this version does not know, so it was not used.',
  FILES_MISSING: 'The backup does not hold every file its records name, so it was not used. Nothing has been changed.',
  NO_LINKS: 'This hosting cannot link the lodge\u2019s files into a backup. Nothing has been changed.',
  ROW_TOO_LARGE: 'The backup holds a record that is too large for this database server to accept, so it was not used.',
  NEWER_DATABASE: 'The database was changed by a newer version of Akrogon than the one running now. Restore from that version instead.',
  LOCKED: 'Something else is using the database, so the restore had to wait and gave up. Wait a few minutes, then run it again.',
  SCHEMA_MISMATCH: 'The tables built for the backup do not match its file, so the restore stopped.',
  FAILED: 'The restore stopped on a database error.',
  TABLE_EXISTS: 'This database already holds a table with the name of one Akrogon needs, from another program or from records whose list of changes was lost. Nothing has been changed and nothing was removed. Use an empty database of its own for Akrogon (your hosting control panel can make one), or ask for help at support@akrogon.org.',
  ROLLED_BACK: 'The database changes failed and were rolled back. The backup made just before was put back and the previous version is running again; nothing was lost. The site is open.',
  ROLLBACK_FAILED: 'The database changes failed, and putting the backup back did not finish. The site stays closed. Reload this page: it offers to run the restore again.',
  IN_PROGRESS: 'An update is being installed at this moment. Wait a few minutes and try again.',
  BAD_CONFIRM: 'The word was not typed as shown, so nothing was done.',
  NOT_FOUND: 'That backup could not be found.',
  IN_MAINTENANCE: 'The site is already closed for maintenance. Finish that first.',
  TOO_SLOW: 'The backup took too long, so it was stopped. Nothing has been changed.',
}
/** The words for a maintenance failure code; unknown codes get a general answer. */
export const explain = (code: string) => messages[code] ?? 'That did not work. Reload this page to see where things stand.'
