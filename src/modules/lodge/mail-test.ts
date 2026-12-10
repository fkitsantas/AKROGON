import 'server-only'
import { config } from '../../platform/config'
import { entityManager } from '../../platform/db'
import { sendMail } from '../../platform/mail'
import { requirePermission } from '../offices/guard'
import { PilotEvent } from '../pilot/entities'
import { brandForMail } from './service'

/**
 * The outcome of the settings test email. Never holds the mail server's own text.
 */
export type MailTest =
  | { status: 'sent'; to: string; seconds: number }
  | { status: 'none' }
  | { status: 'wait'; seconds: number }
  | { status: 'failed'; why: 'login' | 'unreachable' | 'other' }

// "j***@example.org": enough to know which mailbox to open, not the whole address.
const hide = (address: string) => address.replace(/^(.)[^@]*@/, '$1***@')

// Sends one message to the address the person gave when email was set up, and says what happened. Never returns the mail server's own text
// (it can hold addresses and names), and never logs more than the error code.
// One test message a minute: the gap is kept in the database (the table of host events), so it holds across processes and restarts.
export const TEST_EMAIL_GAP_MS = 60_000
const KIND = 'settings-test-email'

// The page that offers this is for the person who looks after the hosting account (updates.manage), and so is the service: settings.edit is not enough.
export async function sendSettingsTestEmail(): Promise<MailTest> {
  await requirePermission('updates.manage')
  const em = await entityManager()
  const since = new Date(Date.now() - TEST_EMAIL_GAP_MS)
  const last = await em.findOne(PilotEvent, { kind: KIND, createdAt: { $gte: since } }, { orderBy: { createdAt: 'desc' } })
  if (last) return { status: 'wait', seconds: Math.max(1, Math.ceil((last.createdAt.getTime() + TEST_EMAIL_GAP_MS - Date.now()) / 1000)) }
  const smtp = config().smtp
  if (!smtp) return { status: 'none' }
  // Written before the message is sent, so that two presses at once cannot both send: the one that finds an earlier row of the last minute besides its own stops.
  const mine = em.create(PilotEvent, { kind: KIND, detail: {}, processId: 'settings' })
  await em.flush()
  if ((await em.count(PilotEvent, { kind: KIND, createdAt: { $gte: since } })) > 1) { em.remove(mine); await em.flush(); return { status: 'wait', seconds: 60 } }
  try {
    const { milliseconds } = await sendMail(smtp.testRecipient, 'Test message from Akrogon', 'This is a test message from Akrogon. If you can read it, Akrogon can send sign-in codes by email. Nothing more is needed.', await brandForMail())
    return { status: 'sent', to: hide(smtp.testRecipient), seconds: Math.max(1, Math.round(milliseconds / 1000)) }
  } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    console.error('The settings test email failed:', /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : (error as Error).name)
    return { status: 'failed', why: code === 'EAUTH' ? 'login' : /^(ECONNECTION|ESOCKET|ETIMEDOUT|ECONNREFUSED|EDNS|ENOTFOUND)$/.test(code) ? 'unreachable' : 'other' }
  }
}
