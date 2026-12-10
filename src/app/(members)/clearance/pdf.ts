// The answer for a PDF made on demand (certificate, cover sheet): an attachment that is never stored, with no name in the file name. A request that is not there, or is not for this person to see, is the same plain 404.
const refuse = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
export async function sendPdf(make: () => Promise<{ bytes: Buffer; fileName: string }>): Promise<Response> {
  try {
    const { bytes, fileName } = await make()
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as Error).message
    return refuse(code === 'NOT_OPEN' ? 409 : code === 'FORBIDDEN' ? 403 : 404)
  }
}
