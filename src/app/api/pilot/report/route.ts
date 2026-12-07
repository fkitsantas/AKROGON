import { allowed, forbidden } from '../../../../modules/pilot/access'
import { report } from '../../../../modules/pilot/service'

export const GET = async (request: Request) => (await allowed()) ? Response.json(await report(request.headers)) : forbidden()
