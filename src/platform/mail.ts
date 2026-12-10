// Server only. System email through the lodge's own SMTP account; the HTML part comes from mail-html.ts.

import 'server-only'
import { config } from './config'
import { mailHtml, type Brand } from './mail-html'
import { classify, resolvePublic } from './net-check'

// The one place that sends system email, with the lodge's own SMTP account. TLS is always required and the certificate is always
// checked: there is no setting that weakens either. The caller has validated `to` as one plain address (no line breaks), and `text`
// goes out as the body only. Never log the arguments: a code may be in them.
/** The mail server settings of config.json. */
export type Smtp = { host: string; port: number; user: string; password: string; from: string }
/** Sends one mail with the saved settings. Throws SMTP_NOT_CONFIGURED when there are none. Callers have already checked who may send it. */
export async function sendMail(to: string, subject: string, text: string, brand?: Brand): Promise<{ milliseconds: number }> {
  const { smtp } = config()
  if (!smtp) throw Object.assign(new Error('SMTP_NOT_CONFIGURED'), { code: 'SMTP_NOT_CONFIGURED' })
  return sendWith(smtp, to, subject, text, brand)
}
// The same, with settings that are not saved yet (the setup wizard tries them before it keeps them).
/** Sends with the given settings and returns how long it took. Used by sendMail and by the setup wizard's test. */
export async function sendWith(smtp: Smtp, to: string, subject: string, text: string, brand?: Brand): Promise<{ milliseconds: number }> {
  const { createTransport } = await import('nodemailer')
  const started = Date.now()
  await createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465, requireTLS: true,
    auth: { user: smtp.user, pass: smtp.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  }).sendMail({ from: sender(smtp.from, brand?.name), to, subject, text, html: mailHtml({ subject, text, brand, hosts: siteHosts() }) })
  return { milliseconds: Date.now() - started }
}
// The name a mail program shows: the body's, or Akrogon before there is one. A settings file may already give "Name <address>", which stays.
const sender = (from: string, name?: string) => from.includes('<') ? from : { name: name?.replace(/[\p{Cc}\s]+/gu, ' ').trim() || 'Akrogon', address: from }
// The setup wizard sends before there is a config file: then no address is the site's own, and no link becomes a button.
function siteHosts(): string[] { try { return config().hosts } catch { return [] } }

// Tries the login of a mailbox's SMTP server and sends nothing. The name is looked up here and the connection goes to that public address (the name is kept for the
// certificate check), so a name cannot be pointed at the lodge's own network between the check and the connection. Resolves, or throws an error whose `code` is one of
// ConnectionProblem (net-check.ts): never the server's words. TLS is required and the certificate checked, as everywhere.
export async function verifySmtp(smtp: { host: string; port: number; user: string; password: string }): Promise<void> {
  try {
    const address = await resolvePublic(smtp.host)
    const { createTransport } = await import('nodemailer')
    await createTransport({
      host: address, port: smtp.port, secure: smtp.port === 465, requireTLS: true, tls: { servername: smtp.host },
      auth: { user: smtp.user, pass: smtp.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    }).verify()
  } catch (error) { throw Object.assign(new Error(classify(error)), { code: classify(error) }) }
}

// Sends ONE message from a mailbox, with the Message-ID and Date it was approved with (so the same message sent twice is the same message to the receiver). The same rules as
// verifySmtp: the resolved public address, the name kept for the certificate, TLS required. The plain text only: what was approved is what goes. Resolves, or throws an error whose
// `code` is a ConnectionProblem and whose `notSent` is true only when the failure is known to have come BEFORE the message text was handed over (connection, TLS, login, an address
// refused): then sending again is safe. Any other failure may have delivered it: `notSent` is false and nothing sends it again by itself. Never logs the arguments.
export type Outgoing = { from: string; to: string[]; cc: string[]; subject: string; text: string; messageId: string; date: Date; inReplyTo: string | null; attachments?: { filename: string; content: Buffer; contentType: string }[] }
const BEFORE_DATA = ['CONN', 'EHLO', 'HELO', 'STARTTLS', 'AUTH PLAIN', 'AUTH LOGIN', 'AUTH XOAUTH2', 'MAIL FROM', 'RCPT TO']
export async function sendMessage(smtp: { host: string; port: number; user: string; password: string }, m: Outgoing): Promise<void> {
  try {
    const address = await resolvePublic(smtp.host)
    const { createTransport } = await import('nodemailer')
    await createTransport({
      host: address, port: smtp.port, secure: smtp.port === 465, requireTLS: true, tls: { servername: smtp.host },
      auth: { user: smtp.user, pass: smtp.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 120_000,
    }).sendMail({ from: m.from, to: m.to, cc: m.cc, subject: m.subject, text: m.text, messageId: m.messageId, date: m.date, attachments: (m.attachments ?? []).map((a) => ({ ...a, contentDisposition: 'attachment' as const })), ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: m.inReplyTo } : {}), envelope: { from: m.from, to: [...m.to, ...m.cc] } })
  } catch (error) {
    const { code, command } = (error ?? {}) as { code?: string; command?: string }
    const notSent = ['HOST_PRIVATE', 'DNS_FAILED', 'EDNS', 'EAUTH', 'ETLS', 'EENVELOPE'].includes(code ?? '') || (!!command && BEFORE_DATA.includes(command)) || (code === 'ECONNECTION' && !command)
    const problem = classify(error)
    throw Object.assign(new Error(problem), { code: problem, notSent })
  }
}

// The raw text of a message, for the copy in the Sent folder: built the same way as the one sent, with the same Message-ID and Date. Not sent anywhere.
export async function composeMessage(m: Outgoing): Promise<Buffer> {
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer')
  return new Promise((resolve, reject) => new MailComposer({ from: m.from, to: m.to, cc: m.cc, subject: m.subject, text: m.text, messageId: m.messageId, date: m.date, attachments: (m.attachments ?? []).map((a) => ({ ...a, contentDisposition: 'attachment' as const })), ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: m.inReplyTo } : {}) }).compile().build((error, buffer) => (error ? reject(error) : resolve(buffer))))
}
