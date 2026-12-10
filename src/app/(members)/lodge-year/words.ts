// The words of the Lodge year screens. No imports: they load anywhere and a test reads them. A code of the service that is not here is logged and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office may have changed, or you may have been signed out. Ask the Secretary or the Administrator which office you need for this.',
  BAD_INPUT: 'Please check the date. The month and day must be a real day (there is no 30 February), the days of warning a number from 0 to 120, and the months for the return from 1 to 6.',
  NOT_FOUND: 'That date is not set, so there is nothing to remove.',
  CHANGED: 'Someone else changed this a moment ago, so nothing was changed. Reload the page to see it as it is now, then try again.',
  BUSY: 'Akrogon is busy at this moment. Wait a few seconds and try again.',
}
export const SIGN_IN_AGAIN = 'You are signed out. Sign in again, and you will come back to this page. Nothing was changed.'
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
// What each date is, in the words a Secretary would use.
export const HELP: Record<string, string> = {
  election: 'The meeting at which the Master and the Treasurer are elected.',
  installation: 'The day the new officers are installed.',
  year_end: 'The last day of the subscription year.',
  accounts: 'The date the accounts are made up to.',
}
