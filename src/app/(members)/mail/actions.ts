'use server'
import { answering, type Answer } from '../../_ui/answer'
import { deleteMessage, deleteThread, retryDeletes } from '../../../modules/mailbox/delete'
import { requestSync } from '../../../modules/mailbox/store'
import { MAIL_MESSAGES } from './words'

// "Check now": the service checks mailbox.view and only queues a job, which the next tick runs. Nothing is fetched here, and no redirect().
export async function checkNowAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Mail', MAIL_MESSAGES, async () => { await requestSync(form.get('mailbox')); return { ok: 'Asked. New mail appears within a few minutes.' } })
}

// Deleting is the one thing here that reaches the mail server: the service needs level 3, hides the message at once and queues a job (modules/mailbox/delete.ts). No redirect().
export async function deleteMessageAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Mail', MAIL_MESSAGES, async () => { await deleteMessage(form.get('mailbox'), form.get('message')); return { ok: 'Deleted. It is hidden here now and is removed from the mail server within a few minutes.' } })
}
// Deletes a whole conversation: hidden here at once, removed from the mail server by a job.
export async function deleteThreadAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Mail', MAIL_MESSAGES, async () => { await deleteThread(form.get('mailbox'), form.get('thread')); return { ok: 'The conversation is deleted. It is hidden here now and is removed from the mail server within a few minutes.' } })
}
// Asks for the deletions that failed on the mail server to be tried again.
export async function retryDeletesAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Mail', MAIL_MESSAGES, async () => { await retryDeletes(form.get('mailbox')); return { ok: 'Asked again. It is tried at the next check.' } })
}
