// Checks beat() (src/platform/maintenance.ts) without waiting for its timer: the timer is replaced, and the test calls what it would call.
// node --experimental-strip-types --import ./ts-hooks.mjs beat-worker.mjs   (AKROGON_SHARED names an empty folder)
import { setTimeout as sleep } from 'node:timers/promises'
const ticks = [], stopped = []
globalThis.setInterval = (fn) => { ticks.push(fn); return { id: ticks.length - 1, unref() {} } }
globalThis.clearInterval = (timer) => { stopped.push(timer.id) }
const { beat, change, enter, readMaintenance } = await import(new URL('../../src/platform/maintenance.ts', import.meta.url).href)
const out = {}

// A beat for an update (preparing, prepared, migrating) writes while the state is one of those, and stops for good when another run owns the file.
const m = enter(null, '1.0.0', [])
beat(m.id)
const heartbeat = () => readMaintenance().heartbeat
change(m.id, { state: 'migrating' }, ['preparing'])
let before = heartbeat(); await sleep(15); ticks[0](); out.beatsWhileMigrating = heartbeat() !== before
change(m.id, { state: 'restoring', restore: { kind: 'backup', run: 'other', active: true } }, ['migrating'])
before = heartbeat(); await sleep(15); ticks[0]()
out.leavesRestoreAlone = heartbeat() === before
out.stoppedOnLost = stopped.includes(0)

// A restore's beat is for its own run only.
const r = beat(m.id, () => {}, { states: ['restoring'], run: 'other' })
before = heartbeat(); await sleep(15); ticks[1](); out.beatsOwnRun = heartbeat() !== before
change(m.id, { restore: { kind: 'backup', run: 'newer', active: true } }, ['restoring'])
before = heartbeat(); await sleep(15); ticks[1]()
out.ignoresNewerRun = heartbeat() === before
out.stoppedOldRun = stopped.includes(1)
r()
console.log('RESULT ' + JSON.stringify(out))
process.exit()
