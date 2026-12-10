// The pure rules of the summons (src/modules/meetings/summons-rules.ts, summons-words.ts, the permissions). No database, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatMinor, majorFromMinor, minorFromMajor, parsePrice, parseReply, parseVisitor, replyByProblem, tally, visitorsFromText } from '../src/modules/meetings/summons-rules.ts'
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

test('a price typed in pounds becomes pence, in yen stays whole, and too many decimals are refused', () => {
  assert.equal(minorFromMajor('32.50', 'GBP'), 3250); assert.equal(minorFromMajor('32,5', 'GBP'), 3250); assert.equal(minorFromMajor(' 32 ', 'GBP'), 3200); assert.equal(minorFromMajor('0.05', 'EUR'), 5)
  assert.equal(minorFromMajor('2500', 'JPY'), 2500); assert.equal(minorFromMajor('', 'GBP'), null); assert.equal(minorFromMajor('0', 'GBP'), 0)
  for (const bad of ['32.505', '-1', 'abc', '1e3', '12345678', 5, '2500.5']) assert.equal(code(() => minorFromMajor(bad, bad === '2500.5' ? 'JPY' : 'GBP')), 'BAD_INPUT', String(bad))
})

test('the visitors box: one line each, a lodge after the first comma, blank lines skipped', () => {
  assert.deepEqual(visitorsFromText('W.Bro. J. Smith, Lodge of Peace No. 7\n\n  A. Jones  \r\nB. Brown, Lodge, with a comma'), [{ name: 'W.Bro. J. Smith', lodge: 'Lodge of Peace No. 7' }, { name: 'A. Jones', lodge: '' }, { name: 'B. Brown', lodge: 'Lodge, with a comma' }])
  assert.deepEqual(visitorsFromText(''), []); assert.deepEqual(visitorsFromText(undefined), []); assert.equal(code(() => visitorsFromText(5)), 'BAD_INPUT')
})

test('the date to reply by must be set, still to come, and before the meeting starts', () => {
  const now = new Date('2027-03-01T12:00:00Z'), start = new Date('2027-03-12T19:00:00Z')
  assert.equal(replyByProblem(null, now, start), 'missing'); assert.equal(replyByProblem(undefined, now, start), 'missing')
  assert.equal(replyByProblem(new Date('2027-03-01T11:59:59Z'), now, start), 'past'); assert.equal(replyByProblem(now, now, start), 'past')
  assert.equal(replyByProblem(new Date('2027-03-01T23:59:59.999Z'), now, start), null, 'the end of today is still to come')
  assert.equal(replyByProblem(new Date('2027-03-11T23:59:59.999Z'), now, start), null)
  assert.equal(replyByProblem(new Date('2027-03-12T19:00:00Z'), now, start), 'late'); assert.equal(replyByProblem(new Date('2027-03-13T00:00:00Z'), now, start), 'late', 'a meeting moved earlier than its date')
})

test('a saved price reads back as the form had it', () => {
  assert.equal(majorFromMinor(3250, 'GBP'), '32.50'); assert.equal(majorFromMinor(2500, 'JPY'), '2500'); assert.equal(majorFromMinor(0, 'GBP'), '0.00')
  for (const v of ['32.50', '0.05', '7.00']) assert.equal(majorFromMinor(minorFromMajor(v, 'GBP'), 'GBP'), v)
})

test('the email says to reply by a date, and says when a summons has changed, with the earlier reply', () => {
  const base = { body: 'lodge', name: null, title: null, when: 'soon', place: null, business: 'B', diningOffered: true, diningDetails: null, diningPrice: null, currency: 'GBP', link: 'https://x.org/reply/' + 'a'.repeat(64), replyBy: '12 March 2027' }
  assert.ok(summonsWords(base).text.includes('Please reply by 12 March 2027.')); assert.ok(!summonsWords(base).text.includes('has changed'))
  const c = summonsWords({ ...base, changed: true, reply: 'you will come and dine' })
  assert.match(c.subject, /^Summons changed: /); assert.ok(c.text.startsWith('The summons has changed.') && c.text.includes('Your reply so far: you will come and dine.') && c.text.includes('replaces the link in the earlier email'))
  assert.ok(summonsWords({ ...base, changed: true, reply: null }).text.includes('You have not replied yet.'))
})
