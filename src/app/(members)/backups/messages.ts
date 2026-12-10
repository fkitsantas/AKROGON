// Words for the codes that backupNow() can answer with (see actions.ts). A code not listed here gets the general sentence, never the code itself.
const messages: Record<string, string> = {
  BUSY: 'A backup or an update is already being made. Please wait a few minutes and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  TOO_SLOW: 'The backup took too long for this hosting, so it was stopped. Nothing was changed.',
  UNKNOWN_TABLE: 'The database holds a table of an earlier version that this version no longer names, so a backup would leave its records out. Nothing was changed. Do not update until this is resolved.',
  NOT_INSTALLED: 'The database is not set up yet. Apply the migrations first.',
}
export const explain = (code: string) => messages[code] ?? 'The backup could not be made. Nothing was changed.'
