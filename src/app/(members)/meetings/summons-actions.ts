// Server Actions for the summons: saving and sending it, members' replies, recording attendance and recording a reply for a member.
// Thin, like the other actions: each passes the form to one service in modules/meetings/summons, which checks the permission itself.

'use server'
import { sharedSettings } from '../../../modules/lodge/shared'
import { recordAttendance, recordReplyFor, replyByLink, replyInApp, saveSummons, sendSummons } from '../../../modules/meetings/summons'
import { minorFromMajor, visitorsFromText } from '../../../modules/meetings/summons-rules'
import { field, run, type Result } from './run'

// Thin, as the others: the form is passed on and the service checks the permission. No redirect(), nothing closed over. The reply link's token is in a hidden field of the form and
// goes no further than the service; it is never logged (run() logs only a code).
/** Saves the summons of a meeting (meetings.summon, checked by saveSummons). Nobody is written to until it is sent. */
export async function saveSummonsAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const price = minorFromMajor(String(field(form, 'diningPrice') ?? ''), (await sharedSettings()).currency)
    const done = await saveSummons(field(form, 'id'), { replyBy: field(form, 'replyBy'), business: field(form, 'business'), diningOffered: field(form, 'diningOffered') === 'on', diningDetails: field(form, 'diningDetails'), diningPrice: price })
    return { ok: done === 'unchanged' ? 'Nothing was different, so nothing was changed.' : 'The summons is saved. Members have not been written to until you send it.' }
  })
}
/** Queues the summons email for the members who have not had it (meetings.summon, checked by sendSummons). The mail goes out as jobs, not in this request. */
export async function sendSummonsAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const { queued, retried, noAddress } = await sendSummons(field(form, 'id'))
    const said = [queued && `${queued} ${queued === 1 ? 'member' : 'members'} will be sent the summons within a few minutes`, retried && `${retried} earlier ${retried === 1 ? 'send was' : 'sends were'} tried again`, noAddress && `${noAddress} ${noAddress === 1 ? 'member has' : 'members have'} no email address on record, so ${noAddress === 1 ? 'was' : 'were'} not written to`].filter(Boolean)
    return { ok: said.length ? `${said.join('. ')}.` : 'Everybody with an address has already been sent the summons.' }
  })
}
const replyOf = (form: FormData) => ({ attending: field(form, 'attending'), dining: field(form, 'dining'), guests: field(form, 'guests'), guestNote: field(form, 'guestNote') })
/** A signed-in member's own reply. The service takes the member from the session. */
export async function replyInAppAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await replyInApp(field(form, 'id'), replyOf(form)); return { ok: 'Your reply is saved. You can change it until the meeting is over.' } })
}
/** A reply made from the link in the email. The token in the form is the only credential, and it signs nobody in. */
export async function replyByLinkAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await replyByLink(field(form, 'token'), replyOf(form)); return { ok: 'Thank you: your reply is saved. You can open the link again to change it until the meeting is over.' } })
}
/** Saves who was present, and the visitors (meetings.attend, checked by recordAttendance). Saving replaces the whole list. */
export async function recordAttendanceAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await recordAttendance(field(form, 'id'), { present: form.getAll('present').map(String), visitors: visitorsFromText(field(form, 'visitors')) }); return { ok: 'Attendance is recorded.' } })
}
/** Records a reply for a member (meetings.attend, checked by recordReplyFor). The history says who recorded it. */
export async function recordReplyForAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await recordReplyFor(field(form, 'id'), field(form, 'person'), replyOf(form)); return { ok: 'The reply is recorded, and the history says you recorded it.' } })
}
