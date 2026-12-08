// Checks the pure parts of sign-in: the known-browser cookie (src/modules/auth/known.ts) and the recent-code rule (src/modules/auth/session.ts).
// node --experimental-strip-types --import ./ts-hooks.mjs auth-worker.mjs
const { isKnown, knownValue, KNOWN_MS } = await import(new URL('../../src/modules/auth/known.ts', import.meta.url).href)
const { requireRecentCode, needsSignInAgain, FRESH_MS } = await import(new URL('../../src/modules/auth/session.ts', import.meta.url).href)
const out = {}
const key = 'a'.repeat(64), other = 'b'.repeat(64), now = Date.UTC(2026, 11, 8, 12)
const { value } = knownValue(key, 'me@example.org', now)
out.valid = isKnown(key, 'me@example.org', value, now + 1000)
out.addressNotInside = !value.includes('me@') && /^\d+\.[0-9a-f]{64}$/.test(value)
out.otherAddress = !isKnown(key, 'you@example.org', value, now)
out.otherKey = !isKnown(other, 'me@example.org', value, now)
out.expired = !isKnown(key, 'me@example.org', value, now + KNOWN_MS + 1000)
const [expires, mac] = value.split('.')
out.longerExpiry = !isKnown(key, 'me@example.org', `${Number(expires) + 86400}.${mac}`, now)
out.tampered = !isKnown(key, 'me@example.org', `${expires}.${mac.replace(/.$/, mac.endsWith('0') ? '1' : '0')}`, now)
out.junk = [undefined, null, '', 'x', '1.2', `${expires}.${mac}.${mac}`, 42, {}, ' ' + value].every((v) => !isKnown(key, 'me@example.org', v, now))
out.sameLengthWork = (() => { try { isKnown(key, 'me@example.org', 'zzz', now); return true } catch { return false } })()
const person = (ago) => ({ id: 'u', email: 'me@example.org', sessionId: 's', signedInAt: new Date(Date.now() - ago) })
out.freshPasses = (await requireRecentCode(person(FRESH_MS - 5000))).id === 'u'
out.staleRefused = await requireRecentCode(person(FRESH_MS + 1000)).then(() => false, (e) => needsSignInAgain(e) && e.message === 'SIGN_IN_AGAIN')
out.nobodyRefused = await requireRecentCode(null).then(() => false, (e) => e.message === 'FORBIDDEN' && !needsSignInAgain(e))
out.otherErrorsAreNotAgain = !needsSignInAgain(new Error('FORBIDDEN')) && !needsSignInAgain(null)
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
