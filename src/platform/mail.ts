import 'server-only'
import { config } from './config'

// The one place that sends system email, with the lodge's own SMTP account. TLS is always required and the certificate is always
// checked: there is no setting that weakens either. The caller has validated `to` as one plain address (no line breaks), and `text`
// goes out as the body only. Never log the arguments: a code may be in them.
export async function sendMail(to: string, subject: string, text: string): Promise<{ milliseconds: number }> {
  const { smtp } = config()
  if (!smtp) throw Object.assign(new Error('SMTP_NOT_CONFIGURED'), { code: 'SMTP_NOT_CONFIGURED' })
  const { createTransport } = await import('nodemailer')
  const started = Date.now()
  await createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465, requireTLS: true,
    auth: { user: smtp.user, pass: smtp.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  }).sendMail({ from: smtp.from, to, subject, text })
  return { milliseconds: Date.now() - started }
}
