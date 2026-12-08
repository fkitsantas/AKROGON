const messages: Record<string, string> = {
  SWITCHED_OFF: 'Updates are switched off in the configuration.',
  IN_PROGRESS: 'An update is already running. Please wait a few minutes.',
  RESTART_NEEDED: 'A new version is installed and waiting for the app to restart. If this lasts, restart the app in your hosting control panel.',
  CHANGED: 'The available version has changed. Check for updates again.',
  NODE_TOO_OLD: 'This version needs a newer Node.js. Choose one in your hosting control panel, then try again.',
  IN_MAINTENANCE: 'The site is in maintenance, because an update or a database change has not finished. Open the maintenance page to see where it stands.',
  NEEDS_PERSON: 'This version changes the database, so it is not installed automatically.',
  BUSY: 'A backup or an update is already being made. Please wait a few minutes and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  UNREACHABLE: 'The download site could not be reached. Nothing was changed.',
  NOT_PUBLISHED: 'The download is not available yet. Nothing was changed.',
  BAD_SIGNATURE: 'The update is not signed by the Akrogon project, so it was refused.',
  BAD_DOWNLOAD: 'The download was damaged or altered, so it was refused.',
  TOO_LARGE: 'The download was damaged or altered, so it was refused.',
}
export const explain = (code: string) => messages[code] ?? 'The update could not be installed. The current version is still running.'
