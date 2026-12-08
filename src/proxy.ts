import { NextResponse, type NextRequest } from 'next/server'
import { config } from './platform/config'
import { hostIsKnown } from './platform/hosts'
import { keys } from './platform/keys'

// Runs on Node for every request: pages, route handlers, Server Actions and /_next/static alike (no matcher, on purpose).
// If config() throws, for example because "hosts" is missing, every request fails with a 500, the health check included.
export function proxy(request: NextRequest) {
  const { hosts } = config()
  const forwarded = request.headers.get('x-forwarded-host')
  if (!hostIsKnown(request.headers.get('host'), hosts) || (forwarded !== null && !hostIsKnown(forwarded, hosts))) {
    // A fixed answer: nothing that was sent comes back. It is a 4xx, so the launcher's own health check (Host: localhost) still counts as an answer.
    return new NextResponse('Unknown web address.\n', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  }
  keys() // made on the first request of the first process, then only read; a damaged file is an error here, never replaced
  return NextResponse.next()
}
