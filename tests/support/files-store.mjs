// Bytes of a file in a test, where the app reads them: <shared>/files/store/<first two>/<id> (src/platform/filestore.ts).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const place = (shared, id) => path.join(shared, 'files', 'store', id.slice(0, 2), id)
export const putBytes = (shared, id, bytes) => { mkdirSync(path.dirname(place(shared, id)), { recursive: true }); writeFileSync(place(shared, id), bytes) }
export const dropBytes = (shared, id) => rmSync(place(shared, id), { force: true })
export const hasBytes = (shared, id) => existsSync(place(shared, id))
export const dropAll = (shared) => rmSync(path.join(shared, 'files'), { recursive: true, force: true })
