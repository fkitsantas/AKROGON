// The "website may have been asleep" timer: it fires once, only after its time, and never after it was cancelled.
// node --experimental-strip-types --import ./ts-hooks.mjs slow-worker.mjs
const { startSlowTimer, SLOW_MS, ASLEEP } = await import(new URL('../../src/app/slow.ts', import.meta.url).href)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const out = { after3Seconds: SLOW_MS === 3000, saysAsleepAndAMinute: /asleep/.test(ASLEEP) && /up to a minute/.test(ASLEEP) }
let fired = 0
const quick = startSlowTimer(() => fired++, 60)
await wait(20); out.notAtOnce = fired === 0
await wait(80); out.firesAfterItsTime = fired === 1
quick(); await wait(80); out.firesOnce = fired === 1
const cancelled = startSlowTimer(() => fired++, 60)
cancelled(); await wait(120); out.neverAfterCancel = fired === 1
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
