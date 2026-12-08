// Checks maintenanceSessionFor() (src/modules/maintenance/access.ts): it hands out a session only for the attempt that is `restoring`.
// node --experimental-strip-types --import ./ts-hooks.mjs session-worker.mjs   (AKROGON_SHARED names an empty folder)
const { change, enter } = await import(new URL('../../src/platform/maintenance.ts', import.meta.url).href)
const { maintenanceSessionFor } = await import(new URL('../../src/modules/maintenance/access.ts', import.meta.url).href)
const out = {}
const m = enter(null, '1.0.0', [])
out.noneWhenPreparing = maintenanceSessionFor(m.id) === null
for (const state of ['prepared', 'migrating', 'failed']) { change(m.id, { state }, ['preparing', 'prepared', 'migrating', 'failed', 'restoring']); out[`none_${state}`] = maintenanceSessionFor(m.id) === null }
change(m.id, { state: 'restoring', restore: { kind: 'backup', run: 'r', active: true } }, ['failed'])
out.noneForAnotherAttempt = maintenanceSessionFor('someone-else') === null && maintenanceSessionFor(undefined) === null
out.sessionWhenRestoring = /^\d+\.[0-9a-f]{64}$/.test(maintenanceSessionFor(m.id) ?? '')
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
