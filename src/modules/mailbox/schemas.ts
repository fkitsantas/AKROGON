// What a mailbox form may contain. Everything is checked here, before anything is sealed or stored. Errors are Error objects with a `code`: BAD_INPUT.
export const refuse = (code: string) => Object.assign(new Error(code), { code })

// An id that is not a uuid is "no such mailbox": the same answer as an id of another body's.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const uuid = (value: unknown): string => { if (typeof value !== 'string' || !UUID.test(value)) throw refuse('NOT_FOUND'); return value }

const CONTROL = /[\p{Cc}\p{Cf}]/u
export const PASSWORD_MAX = 512

// The one plain address of the mailbox: lower-cased, no name, no line break, one @.
export function addressOf(value: unknown): string {
  const address = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (address.length > 254 || !/^[a-z0-9._%+'-]{1,64}@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(address)) throw refuse('BAD_INPUT')
  return address
}

// A host name or a public address, never a URL, a port, a login, localhost or a private range: a form must not turn the server into a probe of its own network.
// shortcut: names are not resolved here, so a name that points at a private address is not caught; the connection test of step 2 checks the resolved address. The one host the
// installation names as its own (cPanel's mail host on the same machine) is allowed there, not here.
export function hostOf(value: unknown): string {
  const host = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : ''
  if (host.length > 253 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) throw refuse('BAD_INPUT') // dotted: no bare "localhost", no IPv6, no port
  if (/^[0-9.]+$/.test(host)) { // an IPv4 literal: public only
    const [a, b] = host.split('.').map(Number) as [number, number]
    const parts = host.split('.')
    if (parts.length !== 4 || parts.some((x) => !/^(0|[1-9]\d{0,2})$/.test(x) || Number(x) > 255)) throw refuse('BAD_INPUT')
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) throw refuse('BAD_INPUT')
  }
  if (/(^|\.)(localhost|local|internal|localdomain)$/.test(host)) throw refuse('BAD_INPUT')
  return host
}

// Only the ports of mail over TLS from the start (465, 993) or after STARTTLS that must succeed (587). Port 25 and plain 143 are refused: a form must not turn the server into a
// scanner of other ports, and nothing here sends a password without TLS (platform/mail.ts requires it).
export const SMTP_PORTS = [465, 587] as const, IMAP_PORTS = [993] as const
const portIn = (allowed: readonly number[]) => (value: unknown): number => {
  const port = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,5}$/.test(value.trim()) ? Number(value) : NaN
  if (!allowed.includes(port)) throw refuse('BAD_INPUT')
  return port
}
export const smtpPortOf = portIn(SMTP_PORTS)
export const imapPortOf = portIn(IMAP_PORTS)

// A login name for a mail server: non-empty, not long, no control characters.
export function usernameOf(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 254 || CONTROL.test(name)) throw refuse('BAD_INPUT')
  return name
}

// Kept exactly as typed (spaces may belong to it), but never empty, never with a line break or a control character.
export function passwordOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > PASSWORD_MAX || CONTROL.test(value)) throw refuse('BAD_INPUT')
  return value
}
