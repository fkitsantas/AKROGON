// WebAuthn verification (src/modules/auth/webauthn.ts) against an authenticator made here with node:crypto. No database, no browser.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { test } from 'node:test'

const { verifyRegistration, verifyAssertion, counterGoesBack, cbor, bytes } = await import(new URL('../../src/modules/auth/webauthn.ts', import.meta.url).href)
const sha = (d) => createHash('sha256').update(d).digest()
const RP = 'lodge.example', ORIGIN = 'https://lodge.example'

// A tiny CBOR writer for the test: unsigned and negative ints, bytes, text, maps.
function enc(v) {
  const head = (type, n) => n < 24 ? Buffer.from([type << 5 | n]) : n < 256 ? Buffer.from([type << 5 | 24, n]) : Buffer.from([type << 5 | 25, n >> 8, n & 255])
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)])
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v])
  return Buffer.concat([head(5, v.length), ...v.flatMap(([k, x]) => [enc(k), enc(x)])]) // an array of pairs is a map
}
const client = (type, challenge, origin = ORIGIN, extra = {}) => Buffer.from(JSON.stringify({ type, challenge: challenge.toString('base64url'), origin, ...extra }))
const authData = (flags, count, tail = Buffer.alloc(0), rp = RP) => Buffer.concat([sha(rp), Buffer.from([flags]), Buffer.from([count >>> 24, count >>> 16 & 255, count >>> 8 & 255, count & 255]), tail])
const ec = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  return { privateKey, cose: enc([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]), alg: -7 }
}
const rsa = () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' })
  return { privateKey, cose: enc([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]]), alg: -257 }
}
const attest = (key, id, challenge, { flags = 0x45 | 0x40 - 0x40 | 0x40, origin = ORIGIN, rp = RP, count = 0 } = {}) => {
  const tail = Buffer.concat([Buffer.alloc(16), Buffer.from([id.length >> 8, id.length & 255]), id, key.cose])
  return { clientDataJSON: client('webauthn.create', challenge, origin), attestationObject: enc([['fmt', 'none'], ['attStmt', []], ['authData', authData(flags, count, tail, rp)]]) }
}
const check = (challenge) => ({ expectedChallenge: challenge, rpId: RP, origins: [ORIGIN] })
const assertion = (key, id, challenge, { flags = 0x05, count = 1, type = 'webauthn.get', origin = ORIGIN, handle = Buffer.from('user-1') } = {}) => {
  const clientDataJSON = client(type, challenge, origin), authenticatorData = authData(flags, count)
  return { credentialId: id, clientDataJSON, authenticatorData, signature: sign('sha256', Buffer.concat([authenticatorData, sha(clientDataJSON)]), key.privateKey), userHandle: handle }
}
const refuses = (fn) => assert.throws(fn, (e) => e.code === 'INVALID')

for (const make of [ec, rsa]) {
  test(`a ${make === ec ? 'ES256' : 'RS256'} passkey registers and then signs in once, and every wrong detail is refused`, () => {
    const key = make(), id = randomBytes(32), challenge = randomBytes(32)
    const registered = verifyRegistration(attest(key, id, challenge), check(challenge))
    assert.equal(registered.credentialId, id.toString('base64url'))
    assert.equal(registered.alg, key.alg)
    const stored = { publicKey: registered.publicKey, alg: registered.alg }
    const next = randomBytes(32)
    const asserted = verifyAssertion(assertion(key, id, next), stored, check(next))
    assert.equal(asserted.signCount, 1)
    assert.equal(asserted.userHandle, 'user-1')
    const other = randomBytes(32)
    refuses(() => verifyAssertion(assertion(key, id, next), stored, check(other))) // another challenge
    refuses(() => verifyAssertion(assertion(key, id, next, { origin: 'https://evil.example' }), stored, check(next)))
    refuses(() => verifyAssertion(assertion(key, id, next, { type: 'webauthn.create' }), stored, check(next)))
    refuses(() => verifyAssertion(assertion(key, id, next, { flags: 0x01 }), stored, check(next))) // not verified (no PIN or fingerprint)
    refuses(() => verifyAssertion(assertion(key, id, next, { flags: 0x04 }), stored, check(next))) // not present
    refuses(() => verifyAssertion(assertion(key, id, next), stored, { ...check(next), rpId: 'other.example' }))
    const forged = assertion(key, id, next); forged.signature = Buffer.from(forged.signature); forged.signature[forged.signature.length - 1] ^= 1
    refuses(() => verifyAssertion(forged, stored, check(next)))
    const another = make() // a signature from a different key
    refuses(() => verifyAssertion(assertion(another, id, next), stored, check(next)))
    refuses(() => verifyAssertion(assertion(key, id, next), { ...stored, alg: stored.alg === -7 ? -257 : -7 }, check(next))) // a stored algorithm that does not match the key
  })
}

test('registration refuses a wrong challenge, origin, relying party, missing flags, a long id, crossOrigin and an unsupported key', () => {
  const key = ec(), id = randomBytes(16), challenge = randomBytes(32)
  const ok = (extra) => verifyRegistration(attest(key, id, challenge, extra), check(challenge))
  assert.ok(ok({}))
  refuses(() => verifyRegistration(attest(key, id, challenge), check(randomBytes(32))))
  refuses(() => ok({ origin: 'http://lodge.example' }))
  refuses(() => ok({ rp: 'evil.example' }))
  refuses(() => ok({ flags: 0x41 })) // no user verification
  refuses(() => ok({ flags: 0x05 })) // no attested data
  refuses(() => verifyRegistration(attest(key, randomBytes(192), challenge), check(challenge)))
  const crossed = attest(key, id, challenge); crossed.clientDataJSON = client('webauthn.create', challenge, ORIGIN, { crossOrigin: true })
  refuses(() => verifyRegistration(crossed, check(challenge)))
  refuses(() => verifyRegistration(attest({ cose: enc([[1, 2], [3, -8], [-1, 6], [-2, Buffer.alloc(32)]]) }, id, challenge), check(challenge))) // Ed25519 is not offered
  refuses(() => verifyRegistration(attest({ cose: enc([[1, 2], [3, -7], [-1, 1], [-2, Buffer.alloc(32)], [-3, Buffer.alloc(32)]]) }, id, challenge), check(challenge))) // not on the curve
  const small = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' })
  refuses(() => verifyRegistration(attest({ cose: enc([[1, 3], [3, -257], [-1, Buffer.from(small.n, 'base64url')], [-2, Buffer.from(small.e, 'base64url')]]) }, id, challenge), check(challenge))) // 1024 bits
})

test('junk is refused, never thrown as anything else, and the counter rule holds', () => {
  for (const junk of [Buffer.alloc(0), Buffer.from([0xff]), Buffer.from([0x5f]), Buffer.from([0xbf]), Buffer.from('zzzz'), Buffer.from([0x99, 0xff, 0xff]), Buffer.from([0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x00])]) refuses(() => cbor(junk))
  refuses(() => verifyRegistration({ clientDataJSON: Buffer.from('{'), attestationObject: Buffer.alloc(3) }, check(Buffer.alloc(32))))
  for (const v of [undefined, null, 5, {}, 'a b', '+/=', 'x'.repeat(20000)]) refuses(() => bytes(v))
  assert.equal(bytes('AQID').toString('hex'), '010203')
  assert.equal(counterGoesBack(0, 0), false) // authenticators that never count
  assert.equal(counterGoesBack(5, 6), false)
  assert.equal(counterGoesBack(5, 5), true) // a replay or a copy
  assert.equal(counterGoesBack(5, 3), true)
  assert.equal(counterGoesBack(5, 0), true)
  assert.equal(counterGoesBack(0, 1), false)
})
