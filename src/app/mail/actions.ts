'use server'
import { answering, type Answer } from '../_ui/answer'
import { requestSync } from '../../modules/mailbox/store'
import { MAIL_MESSAGES } from './words'

// "Check now": the service checks mailbox.view and only queues a job, which the next tick runs. Nothing is fetched here, and no redirect().
export async function checkNowAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Mail', MAIL_MESSAGES, async () => { await requestSync(form.get('mailbox')); return { ok: 'Asked. New mail appears within a few minutes.' } })
}
