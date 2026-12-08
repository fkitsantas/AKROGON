// The pure part of the shared parts: how often a job is asked about, and the number a toast lives.
// node --experimental-strip-types --import ./ts-hooks.mjs parts-worker.mjs
const { nextDelay } = await import(new URL('../../src/app/_ui/poll.ts', import.meta.url).href)
const out = {}
out.every2seconds = nextDelay(0) === 2000 && nextDelay(59_999) === 2000
out.slowsAfterAMinute = nextDelay(60_000) === 10_000 && nextDelay(600_000) === 10_000
out.anUpdateAsksEvery3 = nextDelay(0, 3000) === 3000 && nextDelay(61_000, 3000) === 10_000
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
