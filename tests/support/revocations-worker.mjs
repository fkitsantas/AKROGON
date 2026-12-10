// Runs src/platform/revocations.ts in a process of its own (AKROGON_SHARED names the folder). Prints RESULT <json>.
const { recordErasure, withdrawErasure, withdrawIfNotErased, erasedPeople } = await import(new URL('../../src/platform/revocations.ts', import.meta.url).href)
const [a, b, c] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const none = erasedPeople()
const na = recordErasure(a, 'lodge'), nb = recordErasure(b, 'lodge'); recordErasure(c, 'lodge'); recordErasure(c, 'lodge'); recordErasure(c, 'chapter')
withdrawErasure(nb)
console.log('RESULT ' + JSON.stringify({ none, erased: erasedPeople(), na: typeof na }))

// Torn and malformed lines, then the decision of the catch in eraseMember
import { appendFileSync } from 'node:fs'
const f = process.env.AKROGON_SHARED + '/revocations.jsonl'
const d = '44444444-4444-4444-8444-444444444444', e = '55555555-5555-4555-8555-555555555555'
appendFileSync(f, 'not json\n{"kind":"anonymised","id":"x"') // a torn write: no newline
recordErasure(d, 'lodge') // must not be glued to the torn line
const tornKept = erasedPeople().some((x) => x.id === d)
const nd = recordErasure(e, 'lodge')
const committed = await withdrawIfNotErased(nd, async () => true)
const unknown = await withdrawIfNotErased(nd, async () => { throw new Error('db down') })
const afterKept = erasedPeople().some((x) => x.id === e)
const rolled = await withdrawIfNotErased(nd, async () => false)
console.log('RESULT2 ' + JSON.stringify({ tornKept, committed, unknown, afterKept, rolled, afterWithdrawn: erasedPeople().some((x) => x.id === e) }))

const old = '66666666-6666-4666-8666-666666666666'
appendFileSync(f, `${JSON.stringify({ kind: 'anonymised', id: old, at: 'x', n: 'legacy' })}\n`) // a line with no body: every body
console.log('RESULT3 ' + JSON.stringify(erasedPeople().filter((x) => x.id === old).map((x) => x.body).sort()))

// Candidates cleared or deleted: a delete outranks a clear, a withdrawn line does not count, and the line holds no name
import { readFileSync } from 'node:fs'
const { recordCandidate, revokedCandidates } = await import(new URL('../../src/platform/revocations.ts', import.meta.url).href)
const [k1, k2, k3] = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc']
recordCandidate(k1, 'lodge', 'clear'); recordCandidate(k1, 'lodge', 'delete'); recordCandidate(k2, 'chapter', 'clear'); withdrawErasure(recordCandidate(k3, 'lodge', 'clear'))
const lines = readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('"candidate"')).map((l) => Object.keys(JSON.parse(l)).sort().join())
console.log('RESULT4 ' + JSON.stringify({ revoked: revokedCandidates(), keys: [...new Set(lines)], people: erasedPeople().some((x) => x.id === k1) }))
