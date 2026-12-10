// A helper for the Installation tests: puts an Installation meeting in the calendar's table directly.
// Used by the installation-*-database tests, which need TEST_DATABASES and a database of their own from tests/support/transfers.mjs.
import { randomUUID } from 'node:crypto'

// An Installation meeting that ends `hours` from now (negative: it ended), three hours long, made in the calendar's own table as the calendar's services leave it. Each call is a
// second apart from the last, because a body has one meeting of a kind at a start (meetings_slot). `w` is a world of tests/support/transfers.mjs.
let slot = 0
export async function installationMeeting(w, userId, hours = 50, { body = 'lodge', kind = 'installation' } = {}) {
  const id = randomUUID(), at = (h) => { const seconds = Math.round(h * 3600) + ++slot; return w.postgres ? `now() + interval '${seconds} seconds'` : `now() + interval ${seconds} second` }
  await w.d.q(`insert into meetings (id, body, kind, status, starts_at, ends_at, zone, created_by, created_at, updated_at) values (?, ?, ?, 'planned', ${at(hours - 3)}, ${at(hours)}, 'Europe/London', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [id, body, kind, userId])
  return id
}
