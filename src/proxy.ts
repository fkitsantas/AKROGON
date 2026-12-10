// The proxy: the first code every request meets (Next 16 name for middleware). It decides, before any page or route runs, whether this copy is set up,
// whether the web address is one the lodge owns, whether maintenance mode is on, and which cache headers a page gets.
// It authorises nobody: every page and service function checks permission itself. It reads files only (config, maintenance.json), never the database,
// and it keeps nothing in memory that matters.
import { NextResponse, type NextRequest } from 'next/server'
import { config } from './platform/config'
import { hostIsKnown } from './platform/hosts'
import { keys } from './platform/keys'
import { settle, stillOpen, visitorPage } from './platform/maintenance'
import { setupMode } from './platform/setup'
import { stylesheetLinks } from './platform/stylesheet'

// The first thing a person sees on a new copy. Nothing from the request is in it.
const begin = () => new NextResponse('<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>Akrogon is not set up yet</title>' + stylesheetLinks() + '<body><div class="floor" aria-hidden="true"></div><div class="solo"><p class="mark">Akrogon</p><main class="panel glass"><h1>This website is not set up yet</h1><p>If you look after it, set it up now.</p><p><a class="btn" href="/setup">Set up Akrogon</a></p></main></div></body></html>', { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, no-transform' } })
const notFound = () => new NextResponse('Not found.\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
// What a new copy, with no settings, answers: the setup pages, the health check and static files. The pages decide for themselves who may use them.
const setupOpen = (pathname: string) => pathname === '/setup' || pathname.startsWith('/setup/') || pathname === '/api/health' || pathname.startsWith('/_next/static/')

// Cloudflare's Email Address Obfuscation rewrites every address in a page into a script (issue 101). `no-transform` stops it, and a page shows addresses, so every page is sent
// with Next's own value for a dynamic page plus it. Files in /_next, the API and the downloads of /maintenance keep their own headers.
const PAGE_CACHE = 'private, no-cache, no-store, max-age=0, must-revalidate, no-transform'
const isPage = (pathname: string) => !/^\/(api|_next)\//.test(pathname) && !pathname.startsWith('/maintenance/')

// Runs on Node for every request: pages, route handlers, Server Actions and /_next/static alike (no matcher, on purpose).
// If config() throws, for example because "hosts" is missing, every request fails with a 500, the health check included.
/** Next's entry point for every request. Returns the setup, maintenance, 400 or 404 answer itself, or lets the request through with its headers set. */
export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  // Setup mode: no settings, so no web addresses to compare with and no keys to make. Everything else is not there. maintenance.json still counts.
  if (setupMode()) return pathname === '/' ? begin() : !setupOpen(pathname) ? notFound() : settle() && !stillOpen(pathname) ? visitorPage() : NextResponse.next()
  const { hosts } = config()
  keys() // before the refusal, so that the launcher's check of a new version (Host: localhost) fails if the keys cannot be made or read
  const forwarded = request.headers.get('x-forwarded-host')
  if (!hostIsKnown(request.headers.get('host'), hosts) || (forwarded !== null && !hostIsKnown(forwarded, hosts))) {
    // A fixed answer: nothing that was sent comes back. It is a 4xx, so the launcher's check still counts as an answer.
    return new NextResponse('Unknown web address.\n', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  }
  // Only the file decides (no database check here), and only after the host check, so a stranger's address is never answered with details.
  if (settle() && !stillOpen(pathname)) return visitorPage()
  const response = NextResponse.next()
  // The list of files (their titles), the downloads and the mail (subjects, senders, previews) are never kept by a browser, a shared cache or a CDN, even if a page forgets. An invitation link carries a secret in its address: no referrer, no search engine, nothing kept by a cache. The page's own meta tags stay as well.
  if (pathname.startsWith('/invite/') || pathname.startsWith('/link/') || pathname.startsWith('/reply/') || pathname === '/members/import' || pathname === '/members/export' || pathname === '/files' || pathname.startsWith('/files/') || pathname === '/mail' || pathname.startsWith('/mail/')) {
    response.headers.set('referrer-policy', 'no-referrer')
    response.headers.set('x-robots-tag', 'noindex')
    response.headers.set('cache-control', 'no-store, private, no-transform')
  } else if (isPage(pathname)) response.headers.set('cache-control', PAGE_CACHE)
  return response
}
