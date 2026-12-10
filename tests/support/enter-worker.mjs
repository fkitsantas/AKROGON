// Checks enter() (src/platform/maintenance.ts): a second attempt is refused with BUSY and leaves the first one's code untouched.
// node --experimental-strip-types --import ./ts-hooks.mjs enter-worker.mjs   (AKROGON_SHARED names an empty folder)
import { readFileSync } from 'node:fs'
import path from 'node:path'
const { enter, maintenanceCode } = await import(new URL('../../src/platform/maintenance.ts', import.meta.url).href)
const first = enter(null, '1.0.0', [])
const code = maintenanceCode()
let refused = null
try { enter(null, '2.0.0', []) } catch (error) { refused = error.code }
const marker = JSON.parse(readFileSync(path.join(process.env.AKROGON_SHARED, 'maintenance.json'), 'utf8'))
console.log('RESULT ' + JSON.stringify({ hasCode: /^[0-9a-f]{32}$/.test(code ?? ''), refused, sameCode: maintenanceCode() === code, sameMarker: marker.id === first.id }))
