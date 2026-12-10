import { exportMembers } from '../../../modules/members/export'
import { isBody } from '../../../modules/offices/permissions'

export const dynamic = 'force-dynamic'

// The list of the body's members as a file. exportMembers checks members.view in that body itself; any refusal is the same plain 404, whatever the reason. Never kept by a browser or a cache.
export async function GET(request: Request) {
  const body = new URL(request.url).searchParams.get('body') ?? 'lodge'
  const none = () => new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  if (!isBody(body)) return none()
  try {
    const { csv } = await exportMembers(body)
    return new Response(`﻿${csv}`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="members-${body}.csv"`, 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff' } })
  } catch (error) {
    if (!['FORBIDDEN', 'NOT_FOUND'].includes((error as { code?: string }).code ?? (error as Error).message)) console.error('Members export failed:', (error as { code?: string }).code ?? (error as Error).name)
    return none()
  }
}
