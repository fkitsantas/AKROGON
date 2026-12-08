import { setTimeout } from 'node:timers/promises'
import { after } from 'next/server'
import { pilotPermitted } from '../../../../modules/offices/guard'
import { forbidden } from '../../../../modules/pilot/access'
import { record } from '../../../../modules/pilot/service'

// Writes a row three seconds after responding. Restart the app in between to see whether the work is lost.
export async function POST(request: Request) {
  if (!(await pilotPermitted())) return forbidden()
  const label = new URL(request.url).searchParams.get('label')?.slice(0, 40) ?? ''
  after(async () => { await setTimeout(3000); await record('after', { label }) })
  return Response.json({ scheduled: true })
}
