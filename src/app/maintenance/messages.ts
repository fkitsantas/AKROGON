const messages: Record<string, string> = {
  BUSY: 'Something is already being done. Please wait a few minutes and reload this page.',
  MIGRATION_IN_PROGRESS: 'Another run holds the database. Please wait a few minutes and reload this page.',
  DATABASE_UNREACHABLE: 'The database cannot be reached, so going back is not safe yet. Check the database connection, or wait two minutes and try again.',
  LOST: 'Something else changed this update while you were pressing the button. Reload this page to see where things stand.',
  UNFINISHED: 'This cannot be done in the state shown on this page.',
  WRONG_VERSION: 'This is not the version that was installed for this update. Restart the app in your hosting control panel, then reload this page.',
  CHANGED_SINCE_BACKUP: 'Records changed after the backup was made. Nothing has been changed. Make a new backup, then try again.',
  NO_BACKUP: 'The backup that was made for this update cannot be found or does not check out. Nothing has been changed. Make a new backup, then try again.',
  UPDATE_NOT_ACCEPTED: 'The new version has not been accepted yet, so the previous version could still be put back. Wait a minute, reload this page and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing has been changed.',
  TOO_SLOW: 'The backup took too long, so it was stopped. Nothing has been changed.',
}
export const explain = (code: string) => messages[code] ?? 'That did not work. Reload this page to see where things stand.'
