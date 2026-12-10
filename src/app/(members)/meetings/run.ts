// Shared wrapper for the calendar's Server Actions. It runs the work, redraws the page and turns every failure into an Answer with plain words (words.ts), so no action repeats this.

import { refresh } from 'next/cache'
import type { Answer } from '../../_ui/answer'
import { needsSignInAgain } from '../../../modules/auth/session'
import { explain, known, SIGN_IN_AGAIN } from './words'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. No redirect() (it can leak the session
// cookie on shared hosts): the answer says what happened, and a link in it says where to go. Nothing is closed over.
export type Result = Answer

/** Runs `work`. On success or failure it asks Next to draw the page again (a refusal often means the page was out of date). A sign-in older than 15 minutes becomes the sign-in-again answer; unknown failures are logged by code only. */
export async function run(work: () => Promise<Result>): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    refresh() // a refusal often means the page is out of date: draw it again from what is there now
    if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
    const { code, message, detail } = (error ?? {}) as { code?: string; message?: string; detail?: unknown }
    const named = code ?? message ?? '' // FORBIDDEN has no code: its message is only looked up, never shown or logged
    if (!known(named)) console.error('Meetings failed:', code ?? (error as Error)?.name)
    return { error: explain(named, detail) }
  }
}
/** A form field, or undefined when absent. The service validates the value. */
export const field = (form: FormData, name: string) => form.get(name) ?? undefined
