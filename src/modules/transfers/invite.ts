import 'server-only'
import { randomBytes } from 'node:crypto'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { brandForMail } from '../lodge/service'
import { bodyName } from '../lodge/identity'
import { asBody, scopeOfOffice } from '../offices/bodies'
import type { Scope } from '../offices/permissions'
import type { Handlers } from '../../platform/jobs'
import { isToken, sha256 } from '../auth/session'
import { User } from '../auth/entities'
import { Invitation, OfficeTransfer } from '../offices/entities'
import { personActor, requireSession, scheduleActor } from '../offices/guard'
import { MAX_SENDS, RESEND_GAP_MS, readPolicy, refuse, uuid } from './policy'
import { change, expireInvitations, lockTransfer, manager, mayNow, nameOf, notify, outgoingUser, queueInvite, scopeOfTransfer, transferEntry } from './service'

// Invitations (docs/office-and-handover-model.md; specification section 6).
//  - The link carries a token of 32 random bytes. Only its SHA-256 is stored. The token exists in the memory of the job that sends the email and in
//    the email: not in `jobs`, the log, the history, an answer or a page.
//  - Opening the link changes nothing (invitationFor only reads). Accepting needs the signed-in person (within 15 minutes) whose address is exactly the
//    one the invitation was sent to, and gives NO access: access comes only when the handover is completed.
//  - An email is never sent twice by itself. The job is not repeatable: a send that died or failed stays `uncertain` until a person presses Send again,
//    which makes a new link and kills the old one.
// Every way an invitation can be unusable has the one answer INVITATION, so nobody learns which.

// ---- Resend (row 8) ----
/**
 * Sends the invitation again: the old link dies and a new send is queued. Needs transfers.manage and a sign-in within 15 minutes.
 * Refuses CHANGED (not invited or expired), HELD, LIMIT (MAX_SENDS) and TOO_SOON (RESEND_GAP_MS). Returns the number of the send.
 */
export async function resendInvitation(id: unknown): Promise<{ sequence: number }> {
  const who = await manager(await scopeOfTransfer(id))
  const transferId = uuid(id)
  return change(who.actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
    if (!['invited', 'expired'].includes(t.status)) throw refuse('CHANGED')
    if (t.heldAt) throw refuse('HELD')
    if (t.invitationSeq >= MAX_SENDS) throw refuse('LIMIT')
    const wait = t.invitationRequestedAt ? RESEND_GAP_MS - (Date.now() - t.invitationRequestedAt.getTime()) : 0
    if (wait > 0) throw refuse('TOO_SOON', { seconds: Math.ceil(wait / 1000) })
    const now = new Date(), seq = t.invitationSeq + 1
    if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: { $in: ['invited', 'expired'] }, heldAt: null, invitationSeq: t.invitationSeq }, { status: 'invited', invitationSeq: seq, invitationRequestedAt: now, updatedAt: now })) !== 1) throw refuse('CHANGED')
    await expireInvitations(em, t.id) // the old link is dead from this commit
    await queueInvite(em, t, seq)
    return { result: { sequence: seq }, entry: transferEntry('transfer.invitation.resent', t, { sequence: { from: t.invitationSeq, to: seq }, status: { from: t.status, to: 'invited' } }) }
  })
}

// ---- Accept and decline (rows 5 and 6) ----
// The invitation is found by its hash outside the transaction, only to learn which transfer to lock. Inside, the transfer is the first statement, and the
// invitation is used by a conditional update that names the token, the transfer, the address, "not used" and "not expired": of twenty at once, one wins.
async function reply(verb: 'accepted' | 'declined', tokenValue: unknown): Promise<'accepted' | 'declined'> {
  const person = await requireSession(true)
  if (!isToken(tokenValue)) throw refuse('INVITATION')
  const hash = sha256(tokenValue)
  const found = await (await entityManager()).findOne(Invitation, { tokenHash: hash, purpose: 'office_transfer' }, { fields: ['subjectId'] })
  if (!found?.subjectId) throw refuse('INVITATION')
  const transferId = found.subjectId
  try {
    return await change(personActor(person, null, null), async (em) => {
      const t = await lockTransfer(em, transferId)
      const now = new Date()
      if ((await em.nativeUpdate(Invitation, { tokenHash: hash, purpose: 'office_transfer', subjectId: t.id, email: person.email, usedAt: null, expiresAt: { $gt: now } }, { usedAt: now })) !== 1) throw refuse('INVITATION')
      if (person.email !== t.incomingEmail) throw refuse('INVITATION')
      const set = verb === 'accepted' ? { status: 'accepted', incomingUserId: person.id, acceptedAt: now, updatedAt: now } : { status: 'declined', openMarker: null, updatedAt: now }
      if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'invited', heldAt: null }, set)) !== 1) throw refuse('INVITATION')
      const name = await nameOf(em, t.officeId), outgoing = await outgoingUser(em, t)
      if (verb === 'accepted') {
        await notify(em, 'transfer.accepted.self', [person.id], t, name)
        await notify(em, 'transfer.accepted', [t.createdBy, outgoing], t, name)
      } else await notify(em, 'transfer.declined', [t.createdBy, outgoing], t, name)
      return { result: verb, entry: transferEntry(verb === 'accepted' ? 'transfer.accepted' : 'transfer.declined', t, { status: { from: 'invited', to: verb } }) }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'NOT_FOUND') throw refuse('INVITATION')
    throw error
  }
}
/** Accepts by the token of the emailed link, as the signed-in person (within 15 minutes) whose address the invitation names. Grants no access: that comes when the handover is completed. Any unusable link is INVITATION. */
export const acceptInvitation = (token: unknown) => reply('accepted', token) as Promise<'accepted'>
/** Declines by the token of the emailed link, under the same rules as acceptInvitation. The handover ends and its starter and the outgoing holder are told. */
export const declineInvitation = (token: unknown) => reply('declined', token) as Promise<'declined'>

// The name of the body an office is in, in a sentence: its own, or "your lodge" and "your chapter" before it has one. The Administrator office speaks as the lodge, as it always did.
const bodyWords = async (scope: Scope) => { const body = asBody(scope); return (await bodyName(body)) || (body === 'chapter' ? 'your chapter' : 'your lodge') }

/**
 * What the invitation page may say. Read only. A person who is not signed in, or who cannot use this link for any reason, gets no detail.
 * `expired` is told only to the signed-in person the invitation was sent to; everybody else gets the one neutral answer.
 */
export type InvitationView = { state: 'signed_out' } | { state: 'unusable' } | { state: 'expired'; lodge: string; office: string; invitedBy: string | null } | { state: 'usable'; lodge: string; office: string; effectiveAt: string | null; invitedBy: string | null }
/** Reads what the invitation page may say for a token. Changes nothing, and tells a person who may not use the link nothing about it. */
export async function invitationFor(tokenValue: unknown): Promise<InvitationView> {
  const person = await requireSession().catch(() => null)
  if (!person) return { state: 'signed_out' }
  if (!isToken(tokenValue)) return { state: 'unusable' }
  const em = await entityManager()
  const now = new Date()
  const own = await em.findOne(Invitation, { tokenHash: sha256(tokenValue), purpose: 'office_transfer', email: person.email, usedAt: null })
  const lodgeOf = async (officeId: string) => bodyWords(await scopeOfOffice(officeId, em)) // the name of the body whose office it is
  const whoInvited = async (by: string) => (await em.findOne(User, { id: by }, { fields: ['email'] }))?.email ?? null
  if (own && own.expiresAt.getTime() <= now.getTime()) {
    const gone = own.subjectId ? await em.findOne(OfficeTransfer, { id: own.subjectId, status: 'invited', heldAt: null }) : null
    if (gone && gone.incomingEmail === person.email) return { state: 'expired', lodge: await lodgeOf(gone.officeId), office: (await nameOf(em, gone.officeId)) ?? '', invitedBy: await whoInvited(gone.createdBy) }
    return { state: 'unusable' }
  }
  const invitation = own
  const t = invitation?.subjectId ? await em.findOne(OfficeTransfer, { id: invitation.subjectId, status: 'invited', heldAt: null }) : null
  if (!t || t.incomingEmail !== person.email) return { state: 'unusable' }
  return { state: 'usable', lodge: await lodgeOf(t.officeId), office: (await nameOf(em, t.officeId)) ?? '', effectiveAt: t.effectiveAt?.toISOString() ?? null, invitedBy: await whoInvited(t.createdBy) }
}

// ---- The job that makes the token and sends the email (6.3) ----
// Key transfer.invite:<transfer>:<sequence>, payload { transferId, seq } and nothing else. Not repeatable.
const skipped = () => refuse('SKIPPED')
/** The job 'transfer.invite': makes the token, stores only its hash and sends the email once. Not repeatable: a send that failed or was killed stays uncertain until somebody presses Send again. */
export const inviteHandlers: Handlers = {
  'transfer.invite': {
    repeatable: false,
    run: async ({ payload }) => {
      const transferId = typeof payload.transferId === 'string' ? payload.transferId : '', seq = Number(payload.seq)
      if (!/^[0-9a-f-]{36}$/.test(transferId) || !Number.isInteger(seq)) return
      const em = await entityManager()
      const first = await em.findOne(OfficeTransfer, { id: transferId })
      if (!first || first.status !== 'invited' || first.invitationSeq !== seq || first.heldAt) return // the invitation was replaced: nothing is sent
      const token = randomBytes(32).toString('hex')
      let sending: { to: string; office: string; officeId: string }
      try {
        sending = await change(scheduleActor, async (tx) => {
          const t = await lockTransfer(tx, transferId)
          if (t.status !== 'invited' || t.invitationSeq !== seq || t.heldAt) throw skipped()
          const expiresAt = new Date(Date.now() + readPolicy(t.policy).inviteDays * 86_400_000)
          tx.create(Invitation, { tokenHash: sha256(token), email: t.incomingEmail, purpose: 'office_transfer', subjectId: t.id, expiresAt, usedAt: null, createdBy: t.createdBy })
          await tx.flush()
          return { result: { to: t.incomingEmail, office: (await nameOf(tx, t.officeId)) ?? 'an office', officeId: t.officeId }, entry: transferEntry('transfer.invitation.created', t, { sequence: { from: null, to: seq } }) }
        })
      } catch (error) {
        if ((error as { code?: string }).code === 'SKIPPED') return
        throw error
      }
      const scope = await scopeOfOffice(sending.officeId, em)
      const lodge = await bodyWords(scope)
      const link = `https://${config().hosts[0]}/invite/${token}`
      // From here a throw, or a runner killed at any point, leaves the job `uncertain`: it is never sent again by itself.
      await sendMail(sending.to, `You are invited to be ${sending.office} of ${lodge}`.replace(/[\r\n]+/g, ' '),
        `You have been invited to hold the office of ${sending.office} at ${lodge}.\n\nTo accept or decline, open this link and sign in with this email address:\n${link}\n\nNothing is granted until ${asBody(scope) === 'chapter' ? 'the chapter' : 'the lodge'} completes the handover. Opening the link changes nothing.\nIf you did not expect this, ignore this email.\n`, await brandForMail(scope === 'installation' ? undefined : scope))
    },
  },
}

/**
 * The signed-in person's own waiting invitations, for Home: the office, and from when it would be held. No token is read or returned (it is in the email only).
 */
export async function myInvitations(): Promise<{ office: string; effectiveAt: string | null }[]> {
  const person = await requireSession()
  const em = await entityManager()
  const rows = await em.find(OfficeTransfer, { incomingEmail: person.email, status: 'invited', heldAt: null, openMarker: 1 })
  const live = new Set((await em.find(Invitation, { purpose: 'office_transfer', email: person.email, usedAt: null, expiresAt: { $gt: new Date() } }, { fields: ['subjectId'] })).map((i) => i.subjectId))
  const out: { office: string; effectiveAt: string | null }[] = []
  for (const t of rows) if (live.has(t.id)) out.push({ office: (await nameOf(em, t.officeId)) ?? '', effectiveAt: t.effectiveAt?.toISOString() ?? null })
  return out
}
