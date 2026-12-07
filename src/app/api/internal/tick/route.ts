import { config } from '../../../../platform/config'
import { forbidden, same } from '../../../../modules/pilot/access'
import { record } from '../../../../modules/pilot/service'

export async function POST(request: Request) {
  if (!same(request.headers.get('x-akrogon-tick') ?? '', config().tickSecret)) return forbidden()
  await record('tick')
  return Response.json({ ok: true })
}
