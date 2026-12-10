// One changeConfig call (AKROGON_SHARED); says when it returned and what it threw.
const { changeConfig } = await import(new URL('../../src/platform/setup.ts', import.meta.url).href)
try { changeConfig((raw) => { raw.once = true }); console.log('RESULT ok') } catch (error) { console.log('RESULT ' + error.code) }
process.exit(0)
