import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { MailboxMessage } from './entities'

// The number of the newest message stored in a conversation (0 when there is none). A draft remembers it when it is started, an approval remembers the one the approver had seen,
// and the sending job holds the mail back if a newer message has come since (docs/research/mailbox-approval-design.md, "A new message arrives meanwhile").
// shortcut: every stored message counts, an automatic one (a bounce, an out-of-office) too; a sender then releases the mail after looking. The design exempts them: that needs the
// Auto-Submitted and Precedence headers kept, which sync does not do yet.
export async function newestSeq(em: EntityManager, mailboxId: string, threadId: string): Promise<number> {
  return (await em.find(MailboxMessage, { mailboxId, threadId }, { orderBy: { seq: 'desc' }, limit: 1, fields: ['seq'], refresh: true }))[0]?.seq ?? 0
}
