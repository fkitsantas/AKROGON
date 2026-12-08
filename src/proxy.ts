import { NextResponse, type NextRequest } from 'next/server'
import { config } from './platform/config'
import { hostIsKnown } from './platform/hosts'
import { keys } from './platform/keys'
import { settle, stillOpen, visitorPage } from './platform/maintenance'

// Runs on Node for every request: pages, route handlers, Server Actions and /_next/static alike (no matcher, on purpose).
// If config() throws, for example because "hosts" is missing, every request fails with a 500, the health check included.
export function proxy(request: NextRequest) {
  const { hosts } = config()
  keys() // before the refusal, so that the launcher's check of a new version (Host: localhost) fails if the keys cannot be made or read
  const forwarded = request.headers.get('x-forwarded-host')
  if (!hostIsKnown(request.headers.get('host'), hosts) || (forwarded !== null && !hostIsKnown(forwarded, hosts))) {
    // A fixed answer: nothing that was sent comes back. It is a 4xx, so the launcher's check still counts as an answer.
    return new NextResponse('Unknown web address.\n', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  }
  // Only the file decides (no database check here), and only after the host check, so a stranger's address is never answered with details.
  if (settle() && !stillOpen(request.nextUrl.pathname)) return visitorPage()
  return NextResponse.next()
}
