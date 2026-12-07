import { setTimeout } from 'node:timers/promises'
import { allowed, forbidden } from '../../../../modules/pilot/access'

// Five chunks, half a second apart. If they arrive together, the host buffers responses.
export async function GET() {
  if (!(await allowed())) return forbidden()
  const body = new ReadableStream({
    async start(controller) {
      for (let i = 1; i <= 5; i++) { controller.enqueue(new TextEncoder().encode(`chunk ${i}\n`)); await setTimeout(500) }
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store, no-transform' } })
}
