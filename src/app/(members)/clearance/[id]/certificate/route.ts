import { certificatePdf } from '../../../../../modules/clearance/service'
import { sendPdf } from '../../pdf'

export const dynamic = 'force-dynamic'

// The certificate of an issued request, made now and never stored. The service checks the reader's right itself.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  return sendPdf(async () => certificatePdf((await params).id))
}
