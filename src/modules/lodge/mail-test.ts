import 'server-only'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { requirePermission } from '../offices/guard'
import { lodgeNameForMail } from './service'

export type MailTest =
  | { status: 'sent'; to: string; seconds: number }
  | { status: 'none' }
  | { status: 'failed'; why: 'login' | 'unreachable' | 'other' }

// "j***@example.org": enough to know which mailbox to open, not the whole address.
const hide = (address: string) => address.replace(/^(.)[^@]*@/, '$1***@')

// Sends one message to the address the person gave when email was set up, and says what happened. Never returns the mail server's own text
// (it can hold addresses and names), and never logs more than the error code.
export async function sendSettingsTestEmail(): Promise<MailTest> {
  await requirePermission('settings.edit')
  const smtp = config().smtp
  if (!smtp) return { status: 'none' }
  try {
    const { milliseconds } = await sendMail(smtp.testRecipient, 'Test message from Akrogon', 'This is a test message from Akrogon. If you can read it, Akrogon can send sign-in codes by email. Nothing more is needed.', await lodgeNameForMail())
    return { status: 'sent', to: hide(smtp.testRecipient), seconds: Math.max(1, Math.round(milliseconds / 1000)) }
  } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    console.error('The settings test email failed:', /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : (error as Error).name)
    return { status: 'failed', why: code === 'EAUTH' ? 'login' : /^(ECONNECTION|ESOCKET|ETIMEDOUT|ECONNREFUSED|EDNS|ENOTFOUND)$/.test(code) ? 'unreachable' : 'other' }
  }
}
