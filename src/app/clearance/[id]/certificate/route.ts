import { certificatePdf } from '../../../../modules/clearance/service'

export const dynamic = 'force-dynamic'

// The certificate of an issued request, made now and never stored. The service checks the reader's right itself; a request that is not there, or is not for this person to see, is the same plain 404.
const refuse = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { bytes, fileName } = await certificatePdf((await params).id)
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as Error).message
    return refuse(code === 'NOT_OPEN' ? 409 : code === 'FORBIDDEN' ? 403 : 404)
  }
}
