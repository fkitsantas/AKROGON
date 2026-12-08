import { config } from './config'

// What counts as "done", once, for Home, Settings and the last page of the setup: they must never disagree.

/** The scheduled call is meant every 15 minutes: one within the last hour (four missed ones in a row is the limit) means the scheduled work is running. */
export const SCHEDULE_RUNNING_MS = 60 * 60_000
export const scheduledWorkRunning = (lastCallIso: string | null | undefined, now = Date.now()): boolean =>
  !!lastCallIso && now - new Date(lastCallIso).getTime() <= SCHEDULE_RUNNING_MS

/** Email counts as set up when the settings hold a mail server: sign-in codes can then be emailed. */
export const emailIsSetUp = (): boolean => !!config().smtp

/** The one name of the act that adds the starting set of offices, on the buttons, in the checklists and in the setup's last sentence. */
export const ADD_USUAL_OFFICES = 'Add the usual offices'
