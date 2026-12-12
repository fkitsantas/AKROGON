// MariaDB renews what information_schema.innodb_trx shows only when nobody has read it for 100 ms. Test files that poll it at the same time (each every
// 150 ms) together read it more often than that, so it never renews and each waits for a lock wait it cannot see (#195). alone() lets one test process
// poll at a time, across every process on this computer, with a folder as the lock (mkdir is atomic). A holder that died leaves the folder: after a
// minute it is taken over.
import { mkdirSync, rmdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const LOCK = path.join(tmpdir(), 'akrogon-test-innodb-trx-poll')

export async function alone(fn) {
  for (;;) {
    try { mkdirSync(LOCK); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try { if (Date.now() - statSync(LOCK).mtimeMs > 60_000) { rmdirSync(LOCK); continue } } catch { /* the holder just let go */ }
      await sleep(50)
    }
  }
  try { return await fn() } finally { try { rmdirSync(LOCK) } catch { /* taken over as stale */ } }
}
