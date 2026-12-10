// The pure rules of the summons (src/modules/meetings/summons-rules.ts, summons-words.ts, the permissions). No database, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatMinor, parsePrice, parseReply, parseVisitor, tally } from '../src/modules/meetings/summons-rules.ts'
import { summonsWords } from '../src/modules/meetings/summons-words.ts'

const code = (f) => { try { f() } catch (e) { return e.code } return null }

test('a reply is exact: yes with dining and guests, and no clears everything else', () => {
  assert.deepEqual(parseReply({ attending: 'yes', dining: 'yes', guests: '2', guestNote: ' Bro. A. Visitor ' }, true), { attending: 'yes', dining: true, guests: 2, guestNote: 'Bro. A. Visitor' })
  assert.deepEqual(parseReply({ attending: 'no', dining: 'yes', guests: 3, guestNote: 'x' }, true), { attending: 'no', dining: null, guests: 0, guestNote: null })
  assert.deepEqual(parseReply({ attending: true }, false), { attending: 'yes', dining: null, guests: 0, guestNote: null })
  assert.deepEqual(parseReply({ attending: 'yes', dining: 'yes', guests: 0, guestNote: 'a name with no guests' }, false), { attending: 'yes', dining: null, guests: 0, guestNote: null }, 'no dinner offered: nobody dines; no guests: no note')
})

test('a reply that is not exact is refused: silence about the dinner, a missing answer, too many guests, junk, control characters', () => {
  for (const bad of [null, [], 'yes', {}, { attending: 'maybe' }, { attending: 'yes' }, { attending: 'yes', dining: 'perhaps' }, { attending: 'yes', dining: 'yes', guests: 11 }, { attending: 'yes', dining: 'yes', guests: -1 }, { attending: 'yes', dining: 'yes', guests: 1.5 }, { attending: 'yes', dining: 'yes', guests: '1e1' }, { attending: 'yes', dining: 'yes', guests: 1, guestNote: 'a\u0000b' }, { attending: 'yes', dining: 'yes', guests: 1, guestNote: 'x'.repeat(201) }, { attending: 'yes', dining: 'yes', guests: 1, guestNote: 5 }]) {
    assert.equal(code(() => parseReply(bad, true)), 'BAD_INPUT', JSON.stringify(bad))
  }
  assert.equal(parseReply({ attending: 'yes', dining: 'yes', guests: 10 }, true).guests, 10, 'ten is the most')
})

test('the numbers: members and guests dining, those who said no, those who have not replied', () => {
  const n = tally([{ attending: 'yes', dining: true, guests: 2 }, { attending: 'yes', dining: false, guests: 1 }, { attending: 'yes', dining: null, guests: 0 }, { attending: 'no', dining: null, guests: 0 }], 6)
  assert.deepEqual(n, { asked: 6, replied: 4, noReply: 2, attending: 3, notAttending: 1, guests: 3, membersDining: 1, guestsDining: 2, dining: 3 })
  assert.deepEqual(tally([], 0), { asked: 0, replied: 0, noReply: 0, attending: 0, notAttending: 0, guests: 0, membersDining: 0, guestsDining: 0, dining: 0 })
  assert.equal(tally([{ attending: 'yes', dining: true, guests: 0 }], 0).noReply, 0, 'never negative: a recipient removed after replying')
})

test('a price is a whole number of minor units: nought is allowed, a decimal, a negative, a huge number or text is not', () => {
  assert.equal(parsePrice(''), null); assert.equal(parsePrice(undefined), null); assert.equal(parsePrice(0), 0); assert.equal(parsePrice('2500'), 2500); assert.equal(parsePrice(100_000_000), 100_000_000)
  for (const bad of [-1, 25.5, '25.50', '1e3', 100_000_001, 'abc', {}, NaN, Infinity, '1234567890']) assert.equal(code(() => parsePrice(bad)), 'BAD_INPUT', String(bad))
})

test('money in minor units reads in the currency: pence, cents, and a currency with none', () => {
  assert.equal(formatMinor(2500, 'GBP'), '£25.00'); assert.equal(formatMinor(5, 'GBP'), '£0.05'); assert.equal(formatMinor(2500, 'JPY'), 'JP¥2,500'); assert.equal(formatMinor(1999, 'EUR'), '€19.99')
  assert.equal(formatMinor(2500, 'not-a-currency'), '£25.00', 'a bad code never breaks the page')
})

test('a visitor is a name and, if given, a lodge', () => {
  assert.deepEqual(parseVisitor({ name: '  W.Bro. J. Smith ', lodge: 'Lodge of Peace No. 7' }), { name: 'W.Bro. J. Smith', lodge: 'Lodge of Peace No. 7' })
  assert.deepEqual(parseVisitor({ name: 'J. Smith' }), { name: 'J. Smith', lodge: null })
  for (const bad of [null, {}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(121) }, { name: 'a', lodge: 'y'.repeat(151) }, { name: 'a\nb' }, { name: 5 }]) assert.equal(code(() => parseVisitor(bad)), 'BAD_INPUT', JSON.stringify(bad))
})

test('the email says when, where, the business, the dinner and its price, and carries the link once', () => {
  const link = 'https://example.org/reply/' + 'a'.repeat(64)
  const w = summonsWords({ body: 'chapter', name: 'Chapter of Hope', title: null, when: '12 March 2027 at 19:00 GMT', place: 'Masonic Hall', business: 'Minutes\nExaltation', diningOffered: true, diningDetails: 'Three courses', diningPrice: 3250, currency: 'GBP', link })
  assert.match(w.subject, /^Summons: Meeting of the chapter, 12 March 2027/)
  assert.ok(w.text.includes('Where: Masonic Hall') && w.text.includes('Minutes\nExaltation') && w.text.includes('Three courses, £32.50 a head'))
  assert.equal(w.text.split(link).length - 1, 1, 'the link once')
  assert.ok(w.text.includes('does not sign you in'))
  const plain = summonsWords({ body: 'lodge', name: null, title: 'Installation\r\nBcc: x', when: 'soon', place: null, business: null, diningOffered: false, diningDetails: null, diningPrice: null, currency: 'GBP', link })
  assert.ok(!/[\r\n]/.test(plain.subject), 'a line break typed in a title never reaches the subject')
  assert.ok(!plain.text.includes('Dining') && !plain.text.includes('Business'))
})
