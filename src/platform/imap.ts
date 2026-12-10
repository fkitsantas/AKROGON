import 'server-only'
import type { ImapFlow } from 'imapflow'
import { classify, resolvePublic } from './net-check'

// The one place that reads a mailbox over IMAP (docs/research/plan-mailboxes.md, step 4). The same rules as sending (platform/mail.ts): port 993 only, TLS from the first byte,
// the certificate always checked, the connection to the resolved PUBLIC address with the name kept for the certificate. ImapFlow's logger is off, so nothing it would say (the
// login, the server's words, a subject) reaches any log. Errors leave as a `code` of net-check.ts (ConnectionProblem), never the server's words. Never keeps a connection:
// `withImap` logs out when the work is done or has failed.
// shortcut: every error thrown inside `work` is classified like a connection error, so a database error in the work shows as FAILED (counted, never the text); give the work's own errors a code if that hides a bug.
export type ImapSettings = { host: string; port: number; user: string; password: string }
export const IMAP_PORT = 993

export async function withImap<T>(s: ImapSettings, work: (client: ImapFlow) => Promise<T>, timeouts = { connect: 10_000, idle: 15_000 }): Promise<T> {
  let client: ImapFlow | undefined
  try {
    if (s.port !== IMAP_PORT) throw Object.assign(new Error('PORT'), { code: 'FAILED' })
    const address = await resolvePublic(s.host)
    const { ImapFlow } = await import('imapflow') // loaded only when a mailbox is read, as nodemailer is (platform/mail.ts)
    client = new ImapFlow({
      host: address, port: IMAP_PORT, secure: true, servername: s.host, tls: { servername: s.host, rejectUnauthorized: true }, auth: { user: s.user, pass: s.password },
      logger: false, disableAutoIdle: true, disableCompression: true, connectionTimeout: timeouts.connect, greetingTimeout: timeouts.connect, socketTimeout: timeouts.idle,
    })
    client.on('error', () => {}) // a socket error after the work is already told by the work's own rejection; an unhandled 'error' event would end the process
    await client.connect()
    return await work(client)
  } catch (error) {
    const wrong = (error as { authenticationFailed?: boolean })?.authenticationFailed ? 'LOGIN_FAILED' : classify(error)
    throw Object.assign(new Error(wrong), { code: wrong })
  } finally {
    if (client) await client.logout().catch(() => client!.close())
  }
}

// "Test connection" for the receiving side: logs in and out, reads nothing.
export const verifyImap = (s: ImapSettings) => withImap(s, async () => {})
