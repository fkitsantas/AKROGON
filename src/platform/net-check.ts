import { isIP } from 'node:net'

// Pure helpers for connecting out on a person's word (a mailbox's server). No import of the app, so a test can use them alone.

// Not a public address: this machine, the private ranges, link-local (the cloud metadata address included), shared address space, multicast, reserved, and the IPv6 forms of those.
export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
  }
  if (kind === 6) {
    const a = address.toLowerCase()
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)
    if (mapped) return isPrivateAddress(mapped[1]!)
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(a)) return true // an IPv4 address in hex form: never needed, refused
    return a === '::' || a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || a.startsWith('2001:db8') || a.startsWith('64:ff9b')
  }
  return true // not an address at all
}

// What a failed connection is called on the screen: a fixed code, never the server's words or the error's text (which may hold the host, the user name or a banner).
export type ConnectionProblem = 'CONNECT_FAILED' | 'TLS_FAILED' | 'LOGIN_FAILED' | 'HOST_PRIVATE' | 'FAILED'
export function classify(error: unknown): ConnectionProblem {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  if (code === 'HOST_PRIVATE') return 'HOST_PRIVATE'
  if (code === 'EAUTH') return 'LOGIN_FAILED'
  if (code === 'ETLS' || /certificate|self.signed|\bssl\b|\btls\b|wrong version number|altnames/i.test(`${code ?? ''} ${message ?? ''}`)) return 'TLS_FAILED'
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'DNS_FAILED'].includes(code ?? '')) return 'CONNECT_FAILED'
  return 'FAILED'
}
