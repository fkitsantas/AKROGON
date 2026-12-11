'use server'
import { answering, type Answer } from '../../_ui/answer'
import { issueCertificate, openRequest, recordDelivery, stateStanding, withdrawRequest } from '../../../modules/clearance/service'
import { MESSAGES } from './words'

// Each action only passes the form on: the service checks the permission and the state itself, so hiding a button decides nothing. No redirect(): the answer says what happened.
const run = (work: () => Promise<Answer>) => answering('Clearance', MESSAGES, work)

// Records a request for a clearance certificate, for a member of the body.
export async function openRequestAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => ({ ok: 'The request is recorded.', id: (await openRequest(form.get('body'), form.get('personId'), Object.fromEntries(form))).id }))
}
// The Treasurer states whether the member is in arrears and the day paid to.
export async function stateStandingAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await stateStanding(form.get('id'), Object.fromEntries(form)); return { ok: 'Your statement is recorded.' } })
}
// Withdraws a request that has not been issued.
export async function withdrawRequestAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await withdrawRequest(form.get('id')); return { ok: 'The request is withdrawn.' } })
}
// Makes the certificate; the service needs the Treasurer's statement first.
export async function issueCertificateAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await issueCertificate(form.get('id')); return { ok: 'The certificate is made. Download it below; nothing of it is kept, so download it again whenever you need it.' } })
}
// Records that the certificate was handed over or posted, and when.
export async function recordDeliveryAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await recordDelivery(form.get('id'), Object.fromEntries(form)); return { ok: 'The delivery is recorded.' } })
}
