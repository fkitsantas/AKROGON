// The words for the codes a backup can fail with. Nothing here is shown to a person unless the code is in this list; the code itself is never shown.
const messages: Record<string, string> = {
  BUSY: 'A backup or an update is already being made. Please wait a few minutes and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  TOO_SLOW: 'The backup took too long for this hosting, so it was stopped. Nothing was changed.',
  NO_LINKS: 'This hosting cannot link the lodge\u2019s files into a backup (the files and the backups are not on the same disk, or the disk does not allow it), so no backup was made. Nothing was changed. Ask for help at support@akrogon.org.',
  FILE_MISSING: 'A file the records name is not on disk, so a backup would be missing it. No backup was made. Look at the history for the damaged file.',
  FILE_CHANGED: 'A file changed while the backup was being made. Nothing was changed. Try again.',
  UNKNOWN_TABLE: 'The database holds a table of an earlier version that this version no longer names, so a backup would leave its records out. Nothing was changed. Do not update until this is resolved.',
  NULL_BYTES: 'A value that must exist came back empty, most likely a value too big for this database server to read back in one piece. No backup was made, because it would have been missing that value. Ask for help at support@akrogon.org.',
  BINARY_NEEDS_SMALL_PAGE: 'A table with bytes in it has no small page size in this version, so a backup could not hold it safely. No backup was made. Ask for help at support@akrogon.org.',
  NOT_INSTALLED: 'The database is not set up yet. Apply the migrations first.',
}
/** The words for a backup failure code; unknown codes get a general answer. */
export const explain = (code: string) => messages[code] ?? 'The backup could not be made. Nothing was changed.'
