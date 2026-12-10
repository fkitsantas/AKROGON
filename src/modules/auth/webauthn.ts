import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'

// WebAuthn checks (https://www.w3.org/TR/webauthn-3/) with node:crypto only: no attestation (we ask for "none" and ignore the statement), ES256 and RS256 keys.
// Pure: no database, no cookies, so a phone app's API can call the same functions (#132). Nothing here logs or returns key material beyond what the caller stores.
export type Check = { expectedChallenge: Buffer; rpId: string; origins: readonly string[] }
/**
 * What a good registration yields, ready to store: the credential id and SPKI public key (base64url), `alg` (-7 ES256, -257 RS256), counter and BE flag.
 */
export type Registered = { credentialId: string; publicKey: string; alg: -7 | -257; signCount: number; backupEligible: boolean }
/**
 * What a good sign-in yields: the credential id, the user handle (the user id) and the new counter.
 */
export type Asserted = { credentialId: string; userHandle: string; signCount: number }

const FLAG_UP = 0x01, FLAG_UV = 0x04, FLAG_BE = 0x08, FLAG_BS = 0x10, FLAG_AT = 0x40, FLAG_ED = 0x80, RESERVED = 0x02 | 0x20
/**
 * Largest credential id we keep, in bytes (255 base64url characters).
 */
export const MAX_CREDENTIAL_ID = 191 // 255 characters of base64url
const b64 = (buffer: Buffer) => buffer.toString('base64url')
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest()
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)
const bad = (): never => { throw Object.assign(new Error('INVALID'), { code: 'INVALID' }) }

// The part of CBOR that WebAuthn uses: unsigned and negative integers, byte and text strings, arrays, maps. Anything else (floats, tags, indefinite lengths) is refused. Depth and size are bounded.
export function cbor(data: Buffer, start = 0, depth = 0): [unknown, number] {
  if (depth > 8 || start >= data.length) return bad()
  const initial = data[start]!, type = initial >> 5, info = initial & 31
  let at = start + 1, length: number
  if (info < 24) length = info
  else if (info === 24 || info === 25 || info === 26) {
    const size = info === 24 ? 1 : info === 25 ? 2 : 4
    if (at + size > data.length) return bad()
    length = data.readUIntBE(at, size); at += size
  } else return bad()
  if (type === 0) return [length, at]
  if (type === 1) return [-1 - length, at]
  if (type === 2 || type === 3) {
    if (at + length > data.length) return bad()
    const bytes = data.subarray(at, at + length)
    return [type === 2 ? bytes : bytes.toString('utf8'), at + length]
  }
  if (length > 64) return bad()
  if (type === 4) {
    const list: unknown[] = []
    for (let i = 0; i < length; i++) { const [value, next] = cbor(data, at, depth + 1); list.push(value); at = next }
    return [list, at]
  }
  if (type === 5) {
    const map = new Map<unknown, unknown>()
    for (let i = 0; i < length; i++) {
      const [key, k] = cbor(data, at, depth + 1), [value, v] = cbor(data, k, depth + 1)
      map.set(key, value); at = v
    }
    return [map, at]
  }
  return bad()
}

// The client data, checked the same way for both ceremonies: its type, the challenge this server issued, an origin of ours, not embedded in another site.
function checkClientData(json: Buffer, type: string, check: Check) {
  let data: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown }
  try { data = JSON.parse(json.toString('utf8')) } catch { return bad() }
  if (!data || data.type !== type || typeof data.challenge !== 'string' || typeof data.origin !== 'string' || data.crossOrigin === true) return bad()
  if (!same(Buffer.from(data.challenge, 'base64url'), check.expectedChallenge) || !check.origins.includes(data.origin)) return bad()
}

// The fixed 37 bytes: hash of the relying party ID, flags, counter. The person must have been present and verified (a PIN, a fingerprint, a face).
function checkAuthData(authData: Buffer, check: Check) {
  if (authData.length < 37 || !same(authData.subarray(0, 32), sha256(check.rpId))) return bad()
  const flags = authData[32]!
  if (!(flags & FLAG_UP) || !(flags & FLAG_UV) || flags & RESERVED || (flags & FLAG_BS && !(flags & FLAG_BE))) return bad() // a copy that is backed up must be one that may be
  return { flags, signCount: authData.readUInt32BE(33), backupEligible: !!(flags & FLAG_BE) }
}

// COSE key to a public key we can verify with, exported as SPKI. ES256: P-256. RS256: at least 2048 bits.
function coseKey(map: unknown): { publicKey: string; alg: -7 | -257 } {
  if (!(map instanceof Map)) return bad()
  const alg = map.get(3)
  try {
    if (alg === -7 && map.get(1) === 2 && map.get(-1) === 1 && Buffer.isBuffer(map.get(-2)) && Buffer.isBuffer(map.get(-3)) && map.get(-2).length === 32 && map.get(-3).length === 32) {
      return { alg, publicKey: b64(createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64(map.get(-2)), y: b64(map.get(-3)) }, format: 'jwk' }).export({ type: 'spki', format: 'der' })) }
    }
    const n = map.get(-1), e = map.get(-2)
    if (alg === -257 && map.get(1) === 3 && Buffer.isBuffer(n) && Buffer.isBuffer(e) && n.length >= 256 && n.length <= 1024 && e.length <= 4) {
      const key = createPublicKey({ key: { kty: 'RSA', n: b64(n), e: b64(e) }, format: 'jwk' })
      const { modulusLength, publicExponent } = key.asymmetricKeyDetails! // measured after import: a padded short modulus does not count
      if (modulusLength! >= 2048 && modulusLength! <= 4096 && publicExponent === 65537n) return { alg, publicKey: b64(key.export({ type: 'spki', format: 'der' })) }
    }
  } catch { /* an invalid point or modulus: refused below */ }
  return bad()
}

// What follows the last known field: nothing, or (ED set) exactly one CBOR map of extensions to the end.
function endsAfterExtensions(authData: Buffer, at: number, flags: number) {
  if (!(flags & FLAG_ED)) { if (at !== authData.length) bad(); return }
  const [extensions, end] = cbor(authData, at)
  if (!(extensions instanceof Map) || end !== authData.length) bad()
}

// Registration: the attestation object is `{fmt, attStmt, authData}`; only authData is used (attestation "none").
export function verifyRegistration(response: { clientDataJSON: Buffer; attestationObject: Buffer }, check: Check): Registered {
  checkClientData(response.clientDataJSON, 'webauthn.create', check)
  const [object, objectEnd] = cbor(response.attestationObject)
  if (objectEnd !== response.attestationObject.length || !(object instanceof Map) || typeof object.get('fmt') !== 'string') return bad() // nothing after the object; the format is named, and ignored
  const authData = object.get('authData')
  if (!Buffer.isBuffer(authData)) return bad()
  const { flags, signCount, backupEligible } = checkAuthData(authData, check)
  if (!(flags & FLAG_AT) || authData.length < 55) return bad()
  const idLength = authData.readUInt16BE(53)
  if (idLength < 1 || idLength > MAX_CREDENTIAL_ID || authData.length < 55 + idLength) return bad()
  const credentialId = authData.subarray(55, 55 + idLength)
  const [key, end] = cbor(authData, 55 + idLength)
  endsAfterExtensions(authData, end, flags)
  return { credentialId: b64(credentialId), ...coseKey(key), signCount, backupEligible }
}

// Sign-in: the signature covers authData and the hash of the client data. `stored` is the SPKI of the credential found by its id.
export function verifyAssertion(response: { credentialId: Buffer; clientDataJSON: Buffer; authenticatorData: Buffer; signature: Buffer; userHandle: Buffer | null }, stored: { publicKey: string; alg: number; backupEligible: boolean }, check: Check): Asserted {
  checkClientData(response.clientDataJSON, 'webauthn.get', check)
  const { flags, signCount, backupEligible } = checkAuthData(response.authenticatorData, check)
  if (flags & FLAG_AT || backupEligible !== stored.backupEligible || !response.userHandle) return bad() // a sign-in has no new key; BE never changes; a discoverable passkey sends who it is for
  endsAfterExtensions(response.authenticatorData, 37, flags)
  const key = createPublicKey({ key: Buffer.from(stored.publicKey, 'base64url'), format: 'der', type: 'spki' })
  if (!((stored.alg === -7 && key.asymmetricKeyType === 'ec') || (stored.alg === -257 && key.asymmetricKeyType === 'rsa'))) return bad()
  if (!verify('sha256', Buffer.concat([response.authenticatorData, sha256(response.clientDataJSON)]), key, response.signature)) return bad()
  return { credentialId: b64(response.credentialId), userHandle: response.userHandle.toString('utf8'), signCount }
}

// A counter that does not go up, when either value is not zero, means the credential may have been copied. Many authenticators always send 0: that is fine.
export const counterGoesBack = (stored: number, received: number) => (stored !== 0 || received !== 0) && received <= stored

// What a browser sends as base64url strings, back to bytes. Anything that is not a string, or not base64url, is refused.
export function bytes(value: unknown, max = 8192): Buffer {
  if (typeof value !== 'string' || value.length > max * 2 || !/^[A-Za-z0-9_-]*$/.test(value)) return bad()
  const out = Buffer.from(value, 'base64url')
  return out.toString('base64url') === value ? out : bad() // one spelling only
}
/**
 * Hex SHA-256 of a challenge, the form in which challenges are stored.
 */
export const hashOf = (challenge: Buffer) => sha256(challenge).toString('hex')
