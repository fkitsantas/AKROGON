// Runs src/platform/revocations.ts in a process of its own (AKROGON_SHARED names the folder). Prints RESULT <json>.
const { recordErasure, withdrawErasure, erasedPeople } = await import(new URL('../../src/platform/revocations.ts', import.meta.url).href)
const [a, b, c] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const none = erasedPeople()
const na = recordErasure(a), nb = recordErasure(b); recordErasure(c); recordErasure(c)
withdrawErasure(nb)
console.log('RESULT ' + JSON.stringify({ none, erased: erasedPeople(), na: typeof na }))
