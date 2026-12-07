const messages: Record<string, string> = {
  BUSY: 'A backup or an update is already being made. Please wait a few minutes and try again.',
  DISK_FULL: 'There is not enough free disk space. Nothing was changed.',
  TOO_SLOW: 'The backup took too long for this hosting, so it was stopped. Nothing was changed.',
  NOT_INSTALLED: 'The database is not set up yet. Apply the migrations first.',
}
export const explain = (code: string) => messages[code] ?? 'The backup could not be made. Nothing was changed.'
