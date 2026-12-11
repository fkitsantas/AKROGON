import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

// Pure helpers for connecting out on a person's word (a mailbox's server). No import of the app, so a test can use them alone.

// Not a public address. Deny by default: only what is known to be a public unicast address passes.
// IPv4: every special-purpose range of RFC 6890 is refused. IPv6: only 2000::/3 (global unicast) passes, minus Teredo, documentation, 6to4 and the NAT64 prefixes, which can carry an
// IPv4 address inside; an IPv4-mapped address (::ffff:0:0/96, in any notation) is the IPv4 address it holds, checked as one. Anything that is not an address, or has a zone, is refused.
const blocked4 = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked4.addSubnet(net, bits, 'ipv4')
blocked4.addAddress('255.255.255.255', 'ipv4')
const global6 = new BlockList(); global6.addSubnet('2000::', 3, 'ipv6')
const blocked6 = new BlockList()
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['3fff::', 20], ['2002::', 16], ['64:ff9b::', 96], ['64:ff9b:1::', 48]] as const) blocked6.addSubnet(net, bits, 'ipv6')

// The 16 bytes of an IPv6 address (with "::" and a dotted IPv4 tail understood), or null.
function bytes6(address: string): number[] | null {
  let text = address.toLowerCase()
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (tail) {
    if (isIP(tail[1]!) !== 4) return null
    const [a, b, c, d] = tail[1]!.split('.').map(Number) as [number, number, number, number]
    text = text.slice(0, -tail[1]!.length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = (part: string) => (part ? part.split(':') : [])
  const head = groups(halves[0]!), rest = halves.length === 2 ? groups(halves[1]!) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return all.flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255])
}

// True for an address that is not on the public internet (loopback, private, link-local and the like), IPv4 or IPv6.
export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return blocked4.check(address, 'ipv4')
  if (kind !== 6 || address.includes('%')) return true
  const b = bytes6(address)
  if (!b) return true
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 255 && b[11] === 255) return blocked4.check(b.slice(12).join('.'), 'ipv4')
  const normal = Array.from({ length: 8 }, (_, i) => ((b[2 * i]! << 8) | b[2 * i + 1]!).toString(16)).join(':')
  return !global6.check(normal, 'ipv6') || blocked6.check(normal, 'ipv6')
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

// The one public address of a host name, to connect to (the name itself is then kept only for the certificate check, so a name cannot be pointed at the lodge's own network
// between this check and the connection). Throws an error whose `code` is DNS_FAILED or HOST_PRIVATE: a name with any private address among its answers is refused whole.
export async function resolvePublic(host: string): Promise<string> {
  const found = await lookup(host, { all: true }).catch(() => { throw Object.assign(new Error('DNS'), { code: 'DNS_FAILED' }) })
  const address = found.find((a) => !isPrivateAddress(a.address))
  if (!address || found.some((a) => isPrivateAddress(a.address))) throw Object.assign(new Error('PRIVATE'), { code: 'HOST_PRIVATE' })
  return address.address
}
