// Runs src/platform/revocations.ts in a process of its own (AKROGON_SHARED names the folder). Prints RESULT <json>.
const { recordErasure, withdrawErasure, withdrawIfNotErased, erasedPeople } = await import(new URL('../../src/platform/revocations.ts', import.meta.url).href)
const [a, b, c] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const none = erasedPeople()
const na = recordErasure(a), nb = recordErasure(b); recordErasure(c); recordErasure(c)
withdrawErasure(nb)
console.log('RESULT ' + JSON.stringify({ none, erased: erasedPeople(), na: typeof na }))

// Torn and malformed lines, then the decision of the catch in eraseMember
import { appendFileSync } from 'node:fs'
const f = process.env.AKROGON_SHARED + '/revocations.jsonl'
const d = '44444444-4444-4444-8444-444444444444', e = '55555555-5555-4555-8555-555555555555'
appendFileSync(f, 'not json\n{"kind":"anonymised","id":"x"') // a torn write: no newline
recordErasure(d) // must not be glued to the torn line
const tornKept = erasedPeople().includes(d)
const nd = recordErasure(e)
const committed = await withdrawIfNotErased(nd, async () => true)
const unknown = await withdrawIfNotErased(nd, async () => { throw new Error('db down') })
const afterKept = erasedPeople().includes(e)
const rolled = await withdrawIfNotErased(nd, async () => false)
console.log('RESULT2 ' + JSON.stringify({ tornKept, committed, unknown, afterKept, rolled, afterWithdrawn: erasedPeople().includes(e) }))
