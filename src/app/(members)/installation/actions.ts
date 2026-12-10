// Server Actions of the Installation screens. Thin: each passes the form to modules/installation, which checks installation.elect or the Elect's own right, and the state.
// Sensitive acts need a sign-in from the last 15 minutes (the answer says so). No redirect(), nothing closed over, nothing typed is logged.

'use server'
import { refresh } from 'next/cache'
import { needsSignInAgain } from '../../../modules/auth/session'
import type { Answer } from '../../_ui/answer'
import { cancelPlan, completeNowByElect, confirm, keepAllUndecided, linkMeeting, resendMail, setItem } from '../../../modules/installation/arrange'
import { setElect } from '../../../modules/installation/service'
import { explain, known, SIGN_IN_AGAIN } from './words'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. No redirect() (it can leak the session cookie on shared
// hosts): the answer says what happened. Nothing is closed over, and nothing a person typed is logged.
/** The answer shape of every action here. */
export type Result = Answer
const field = (form: FormData, name: string) => form.get(name) ?? undefined

/** Runs the work and redraws the page. UNDECIDED, TOO_SOON and NOT_READY are expected refusals and are not logged. */
async function run(work: () => Promise<Result>): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    refresh() // a refusal often means the page is out of date: draw it again from what is there now
    if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
    const { code, message, detail } = (error ?? {}) as { code?: string; message?: string; detail?: unknown }
    const named = code ?? message ?? '' // FORBIDDEN has no code: its message is only looked up, never shown or logged
    if (!known(named) && !['UNDECIDED', 'TOO_SOON', 'NOT_READY'].includes(named)) console.error('Installation failed:', code ?? (error as Error)?.name)
    return { error: explain(named, detail) }
  }
}

/** Sets the Master Elect (or a Principal Elect) of a body. Returns warnings about the Book of Constitutions rules; they never block. */
export async function setElectAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const { warnings } = await setElect(field(form, 'body'), field(form, 'chair'), { choice: field(form, 'choice'), email: field(form, 'email'), how: field(form, 'how'), dispensationNote: field(form, 'note'), reason: field(form, 'reason') })
    return { ok: warnings.length ? `Saved. Please look at this: ${warnings.map((w) => w.text).join(' ')}` : 'Saved. The Master Elect has been told.' }
  })
}
// An undecided seat's version is the empty string in a form and null for the service.
/** Records the outcome for one seat of next year's officers: stays, a new person, or left empty. The form carries the seat's version. */
export async function setItemAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const version = String(field(form, 'version') ?? '')
    await setItem(field(form, 'plan'), field(form, 'office'), field(form, 'seat'), version || null, { outcome: field(form, 'outcome'), email: field(form, 'email'), reason: field(form, 'reason') })
    return { ok: 'Saved.' }
  })
}
/** Keeps every office whose outcome is not yet decided. */
export async function keepAllAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { const { kept } = await keepAllUndecided(field(form, 'plan'), field(form, 'reason')); return { ok: kept ? `${kept} ${kept === 1 ? 'office' : 'offices'} kept as they are.` : 'Nobody was left undecided.' } })
}
/** Confirms the list against an Installation meeting and queues a welcome email for each new person. */
export async function confirmAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await confirm(field(form, 'plan'), { meeting: field(form, 'meeting'), reason: field(form, 'reason') }); return { ok: 'The list is confirmed. Each new person has been sent a welcome email.' } })
}
/** Queues a welcome email again (at most three sends). */
export async function resendAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await resendMail(field(form, 'item'), field(form, 'reason')); return { ok: 'The welcome email is queued again. It goes out with the next scheduled run.' } })
}
/** Links the Installation to another planned meeting. */
export async function linkAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await linkMeeting(field(form, 'plan'), field(form, 'meeting'), field(form, 'reason')); return { ok: 'The Installation now follows that meeting.' } })
}
/** Cancels the Installation. The present officers stay. */
export async function cancelPlanAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await cancelPlan(field(form, 'plan'), field(form, 'reason')); return { ok: 'The Installation is cancelled. Nothing changes; the people who were told have been told.' } })
}
/** Makes the Installation take effect now, when its time has come. */
export async function completeNowAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await completeNowByElect(field(form, 'plan')); return { ok: 'The Installation has taken effect.' } })
}
