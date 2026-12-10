// Changes one key of config.json with changeConfig, many times, as another process would (AKROGON_SHARED, WHO, COUNT).
const { changeConfig } = await import(new URL('../../src/platform/setup.ts', import.meta.url).href)
for (let i = 0; i < Number(process.env.COUNT); i++) changeConfig((raw) => { raw[`${process.env.WHO}-${i}`] = true })
console.log('RESULT done')
process.exit(0)
