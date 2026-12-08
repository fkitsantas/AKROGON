import { maintenanceProgress } from '../../../modules/maintenance/service'
import { PHASES } from '../messages'

export const dynamic = 'force-dynamic'
const STATES = new Set(['preparing', 'migrating', 'restoring'])

// What the maintenance page's follower asks (StatusPoll). Under /maintenance, so the same cookie and the same open door as the page. A stranger, a
// finished job and a stopped one all get "done": the page is then asked again and says what is true. It never names a migration, file or error.
export async function GET(request: Request) {
  const at = new URL(request.url).searchParams.get('at') ?? ''
  const headers = { 'cache-control': 'no-store, private' }
  if (!STATES.has(at)) return Response.json({ done: true }, { headers })
  const p = await maintenanceProgress(at)
  if (p.moved) return Response.json({ done: true, phase: 'Moving on to the next step…' }, { headers })
  const phase = p.state === 'preparing' ? 'Making a checked backup. Nothing has been changed yet.'
    : p.state === 'migrating' ? `Applying the database changes. ${p.finished ?? 0} finished.`
    : `${p.kind === 'reset' ? 'Removing the tables.' : 'Putting the backup back.'} ${PHASES[p.phase ?? ''] ?? 'Starting.'}`
  return Response.json({ phase }, { headers })
}
