import { config } from '../../../../platform/config'
import { forbidden, same } from '../../../../modules/pilot/access'
import { record } from '../../../../modules/pilot/service'
import { scheduledUpdate } from '../../../../platform/updates'

export async function POST(request: Request) {
  if (!same(request.headers.get('x-akrogon-tick') ?? '', config().tickSecret)) return forbidden()
  const update = await scheduledUpdate().catch((error) => String(error.code ?? 'FAILED')) // a failed update must not stop other work
  await record('tick', { update })
  return Response.json({ ok: true, update })
}
