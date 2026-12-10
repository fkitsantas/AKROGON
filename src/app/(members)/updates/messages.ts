// The words for the codes an update, or the applying of database changes, can fail with. The code itself is never shown.
const messages: Record<string, string> = {
  SWITCHED_OFF: 'Updates are switched off for this site. Nothing was changed.',
  IN_PROGRESS: 'An update is already running. Please wait a few minutes.',
  RESTART_NEEDED: 'A new version is installed and waiting for the app to restart. If this lasts, restart the app in your hosting control panel.',
  CHANGED: 'The available version has changed. Check for updates again.',
  NODE_TOO_OLD: 'This version needs a newer Node.js. Choose one in your hosting control panel, then try again.',
  IN_MAINTENANCE: 'The site is in maintenance, because an update or a database change has not finished. Open the maintenance page to see where it stands.',
  BUSY: 'A backup or an update is already being made. Please wait a few minutes and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  UNREACHABLE: 'The download site could not be reached. Nothing was changed.',
  REDIRECTED: 'The download site sent the request somewhere else, so it was refused. Nothing was changed.',
  NOT_PUBLISHED: 'The download is not available yet. Nothing was changed.',
  BAD_SIGNATURE: 'The update is not signed by the Akrogon project, so it was refused.',
  BAD_DOWNLOAD: 'The download was damaged or altered, so it was refused.',
  TOO_LARGE: 'The download is larger than expected, so it was refused. Nothing was changed.',
}
/** The words for an update failure code; unknown codes get a general answer. */
export const explain = (code: string) => messages[code] ?? 'The update could not be installed. The current version is still running.'

const applying: Record<string, string> = {
  BUSY: 'Something else is being done at this moment. Wait a few minutes and try again.',
  MIGRATION_IN_PROGRESS: 'Another run holds the database. Wait a few minutes and try again.',
  UNFINISHED: 'The site is in maintenance, because an update or a database change has not finished. Open the maintenance page to see where it stands.',
  WRONG_VERSION: 'The version that is running is not the one that was installed. Restart the app in your hosting control panel, then try again.',
  RESTART_NEEDED: 'An earlier restore put the previous version back. Restart the app in your hosting control panel, then try again.',
  TABLE_EXISTS: 'The database already holds a table with the name of one Akrogon needs. Nothing was changed.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  FILE_DAMAGED: 'A file kept by the lodge is damaged, so a backup of it would be no copy. Nothing was changed. Look at the history, put the file right or remove it, and try again.',
  NO_BACKUP: 'The backup made for this update does not hold every file or cannot be checked. Nothing was changed.',
  ROLLED_BACK: 'The database changes failed and were rolled back. The backup made just before was put back and the previous version is running again; nothing was lost. Restart the app in your hosting control panel if the site does not answer.',
  ROLLBACK_FAILED: 'The database changes failed, and putting the backup back did not finish. The site is closed. Open the maintenance page: it shows where things stand and offers to run the restore again.',
}
/** The words for a failure while applying database changes. A failure after the first change leaves the site closed, with a way back on the maintenance page. */
export const explainApply = (code: string) => applying[code] ?? 'The database changes did not finish. The site may be closed for a short time. Open the maintenance page: it shows where things stand and how to go back.'
