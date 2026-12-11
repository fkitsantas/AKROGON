// The host checks' report, for the holder of the pilot secret only.
import { pilotPermitted } from '../../../../modules/offices/guard'
import { forbidden } from '../../../../modules/pilot/access'
import { report } from '../../../../modules/pilot/service'

// The pilot report, for the hosting account only.
export const GET = async (request: Request) => (await pilotPermitted()) ? Response.json(await report(request.headers)) : forbidden()
