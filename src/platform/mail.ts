// Server only. System email through the lodge's own SMTP account; the HTML part comes from mail-html.ts.

import 'server-only'
import { config } from './config'
import { mailHtml, type Brand } from './mail-html'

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
