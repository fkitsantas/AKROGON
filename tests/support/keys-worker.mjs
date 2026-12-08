// One process starting up: waits for the agreed moment so that many begin together, then asks for the keys.
while (Date.now() < Number(process.env.START_AT)); // a busy wait on purpose, to start within a millisecond or two
const { keys } = await import('../../src/platform/keys.ts')
console.log(JSON.stringify(keys()))
