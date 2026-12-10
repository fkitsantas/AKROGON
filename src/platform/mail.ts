import 'server-only'
import { lookup } from 'node:dns/promises'
import { config } from './config'
import { mailHtml, type Brand } from './mail-html'
import { classify, isPrivateAddress } from './net-check'

// The one place that sends system email, with the lodge's own SMTP account. TLS is always required and the certificate is always
// checked: there is no setting that weakens either. The caller has validated `to` as one plain address (no line breaks), and `text`
// goes out as the body only. Never log the arguments: a code may be in them.
export type Smtp = { host: string; port: number; user: string; password: string; from: string }
export async function sendMail(to: string, subject: string, text: string, brand?: Brand): Promise<{ milliseconds: number }> {
  const { smtp } = config()
  if (!smtp) throw Object.assign(new Error('SMTP_NOT_CONFIGURED'), { code: 'SMTP_NOT_CONFIGURED' })
  return sendWith(smtp, to, subject, text, brand)
}
// The same, with settings that are not saved yet (the setup wizard tries them before it keeps them).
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
    const found = await lookup(smtp.host, { all: true }).catch(() => { throw Object.assign(new Error('DNS'), { code: 'DNS_FAILED' }) })
    const address = found.find((a) => !isPrivateAddress(a.address))
    if (!address || found.some((a) => isPrivateAddress(a.address))) throw Object.assign(new Error('PRIVATE'), { code: 'HOST_PRIVATE' })
    const { createTransport } = await import('nodemailer')
    await createTransport({
      host: address.address, port: smtp.port, secure: smtp.port === 465, requireTLS: true, tls: { servername: smtp.host },
      auth: { user: smtp.user, pass: smtp.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    }).verify()
  } catch (error) { throw Object.assign(new Error(classify(error)), { code: classify(error) }) }
}
