// The answers of the upload routes: a status and a code, never a name, a title or a message of the person's.
const STATUS: Record<string, number> = { FORBIDDEN: 403, NOT_FOUND: 404, BAD_INPUT: 400, BAD_PART: 400, BAD_TYPE: 415, INCOMPLETE: 409, CLOSED: 409, CHANGED: 409, BUSY: 409, QUOTA: 413, NO_SPACE: 507, MAINTENANCE: 503, ABOVE_DEGREE: 403 }
const HEADERS = { 'cache-control': 'no-store, private', 'content-type': 'application/json' }
/** A JSON answer of status and code only (plus `extra` data), never cached. 503 carries Retry-After. */
export const json = (status: number, code: string, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ code, ...extra }), { status, headers: status === 503 ? { ...HEADERS, 'retry-after': '60' } : HEADERS })
/** Maps a service error to [status, code]. An unknown error is 500 FAILED; its text is never sent. */
export function fail(error: unknown): [number, string] {
  const code = (error as { code?: string }).code ?? (error as Error).message
  return code in STATUS ? [STATUS[code]!, code] : [500, 'FAILED']
}
