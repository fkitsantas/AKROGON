// Server Actions of the handover screens. Thin: each passes the form to one function of modules/transfers or modules/handover, which checks the permission, the person and the state.
// No redirect(), nothing closed over; failures become plain words (messages.ts) and are logged by code only.

'use server'
import { refresh } from 'next/cache'
import type { Answer } from '../../_ui/answer'
import { needsSignInAgain } from '../../../modules/auth/session'
import { normaliseEmail } from '../../../modules/auth/service'
import { lodgeZone } from '../../../modules/lodge/zone'
import { dayKey } from '../../../platform/zone'
import { acceptHandoverRisk, tickItem } from '../../../modules/handover/service'
import { approve, refuseApproval, replaceHolderApproval } from '../../../modules/transfers/approvals'
import { completeNow } from '../../../modules/transfers/complete'
import { resendInvitation } from '../../../modules/transfers/invite'
import { cancelTransfer, continueHeld, startTransfer, submitTransfer } from '../../../modules/transfers/service'
import { explain, known, SIGN_IN_AGAIN, type Ctx } from './messages'

// Each action only passes the form on: the service checks the permission itself, so hiding a button decides nothing. No redirect() (it can leak the
// session cookie on shared hosts): the answer says what happened, and the page that comes back shows the new state. Nothing is closed over.
// `field` names the box that an error belongs to; `signIn` says the answer is "sign in again", which the form offers as a link back to the same page.
export type Result = Answer

/** Turns a refusal into the words of messages.ts. Shows the sign-in offer when the engine asks for a fresh sign-in; never shows or logs the message text. */
function failure(error: unknown, ctx: Ctx): Result {
  if (needsSignInAgain(error)) return { error: SIGN_IN_AGAIN, signIn: true }
  const { code, message, detail } = (error ?? {}) as { code?: string; message?: string; detail?: unknown }
  const named = code ?? message ?? '' // FORBIDDEN has no code: its message is only looked up, never shown or logged
  if (!known(named)) console.error('Handovers failed:', code ?? (error as Error)?.name)
  return { error: explain(named, ctx, detail) }
}
/** Runs one engine call, refreshes the page either way, and turns a refusal into the answer. */
async function run(work: () => Promise<Result>, ctx: Ctx = 'general'): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    refresh() // a refusal often means the page is out of date: draw it again from what is there now
    return failure(error, ctx)
  }
}
const field = (form: FormData, name: string) => form.get(name) ?? undefined

/**
 * Starts a handover and sends it for approval in one press (the form's button). Permission: `transfers.manage`, checked by startTransfer() and
 * submitTransfer(). If the handover was started but not sent, the answer names it so the person can open and send it.
 */
export async function startAction(_: Result, form: FormData): Promise<Result> {
  const email = normaliseEmail(field(form, 'email'))
  if (!email) return { error: 'Write one plain email address, such as name@example.org.', field: 'email' }
  if (!/^[0-9a-f-]{36}$/.test(String(field(form, 'office') ?? ''))) return { error: 'Choose the office whose holder changes.', field: 'office' }
  const date = String(field(form, 'date') ?? '')
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Write the date as day, month and year, or leave it empty.', field: 'date' }
  if (date && date < dayKey(new Date(), await lodgeZone())) return { error: 'That date has passed. Choose a date from today on, or leave it empty to hand over as soon as everything is approved and accepted.', field: 'date' }
  let id: string
  try {
    id = (await startTransfer({ officeId: field(form, 'office'), seat: field(form, 'seat'), email, effectiveAt: date || undefined })).id
  } catch (error) {
    refresh()
    return failure(error, 'start')
  }
  try {
    await submitTransfer(id)
  } catch (error) {
    refresh()
    const failed = failure(error, 'general')
    return { ...failed, id, error: `The handover was prepared, but it was not sent. ${failed.error} Open it to send it.` }
  }
  refresh()
  return { ok: 'The handover is started. The people who must approve have been asked.', id }
}
/** Sends a drafted handover for approval (or its invitation). Permission and refusals: submitTransfer(). */
export async function sendAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => ((await submitTransfer(field(form, 'id'))).status === 'invited' ? { ok: 'Sent. The invitation is on its way to the new holder.' } : { ok: 'Sent. The people who must approve have been asked.' }))
}
/** Records the signed-in person's approval for the seat named by `office`. Permission and refusals: approve(). */
export async function approveAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await approve(field(form, 'id'), field(form, 'office')); return { ok: 'Your approval is recorded. When every approval is given, the invitation goes to the new holder.' } })
}
/** Refuses an approval, which ends the handover. Permission and refusals: refuseApproval(). `reason` is kept with the refusal. */
export async function refuseAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await refuseApproval(field(form, 'id'), field(form, 'office'), field(form, 'reason')); return { ok: 'You refused. The handover has ended and nobody was given access.' } }, 'reason')
}
/** An Administrator gives the holder's approval, with a reason. Permission and refusals: replaceHolderApproval(). */
export async function replaceAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await replaceHolderApproval(field(form, 'id'), field(form, 'reason')); return { ok: 'You gave the holder’s approval. It is recorded with your name and the reason, and the holder has been told.' } }, 'reason')
}
/** Sends the invitation again (the old link stops working). Permission and refusals: resendInvitation(). */
export async function resendAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await resendInvitation(field(form, 'id')); return { ok: 'The invitation is on its way again. The old link no longer works.' } })
}
/** Cancels an open handover; the office stays as it was. Permission and refusals: cancelTransfer(). */
export async function cancelAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await cancelTransfer(field(form, 'id')); return { ok: 'The handover is cancelled. The office stays as it was.' } })
}
/** Continues a handover paused by a restore. Permission and refusals: continueHeld(). */
export async function continueAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await continueHeld(field(form, 'id')); return { ok: 'The handover continues. The people who still have to approve have been asked again.' } })
}
/** Completes a handover now, moving access at once. Permission and refusals: completeNow(). */
export async function completeAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await completeNow(field(form, 'id')); return { ok: 'The handover is complete. The new holder now has the office, and the former holder no longer has access to it.' } })
}
/** Marks a checklist item done or open again. Permission and refusals: tickItem(). The item's title is never read back. */
export async function tickAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const done = form.get('done') === 'true'
    await tickItem(field(form, 'item'), done, field(form, 'note'))
    return { ok: done ? 'Marked done.' : 'Opened again.' } // the title is not said back: it came from the browser
  }, 'note')
}
/** Accepts the risk of leaving a required item undone, in the signed-in person's name. Permission and refusals: acceptHandoverRisk(). */
export async function riskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await acceptHandoverRisk(field(form, 'item'), field(form, 'note')); return { ok: 'You accepted the risk of leaving this undone, in your name.' } }, 'note')
}
