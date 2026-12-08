// Writes the first config.json as the setup wizard does, at a moment all the workers agree on, and says what happened.
// node --experimental-strip-types --import ./ts-hooks.mjs first-config-worker.mjs   (AKROGON_SHARED names the folder, START the time to begin, WHO this worker)
const { writeFirstConfig } = await import(new URL('../../src/platform/setup.ts', import.meta.url).href)
while (Date.now() < Number(process.env.START)) await new Promise((resolve) => setTimeout(resolve, 1))
console.log('RESULT ' + JSON.stringify({ who: process.env.WHO, answer: writeFirstConfig({ who: process.env.WHO, padding: 'x'.repeat(50_000) }) }))
process.exit(0)
