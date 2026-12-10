// Settings of the lodge and the chapter, the installation-wide choices and the look. Every function checks its own permission; a save is refused as stale, never merged.
// Also brandForMail(), which the mail code uses and which needs no permission.

import 'server-only'
import { LockMode } from '@mikro-orm/core'
import { cache } from 'react'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import type { Brand } from '../../platform/mail-html'
import { audited, changed } from '../audit/service'
import { openBodies, slotOf } from '../offices/bodies'
import { forbidden, heldHere, holdings, requirePermission } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { LodgeSettings } from './entities'
import { bodyName } from './identity'
import { InstallationSettings } from './installation'
import { sharedLook } from './look'
import { bodyFields, defaults, isLook, sharedFields, validate, validateShared, type Errors, type SharedValues, type Values } from './schemas'
import { sharedSettings } from './shared'

/**
 * A body's saved settings and the version a form must send back.
 */
export type Saved = { values: Values; version: number; updatedAt: string | null }
export type SharedSaved = { values: SharedValues; version: number }
export type SaveResult =
  | { status: 'saved' | 'unchanged'; values: Values; version: number }
  | { status: 'invalid'; values: Values; errors: Errors }
  | { status: 'stale'; values: Values; current: Saved }
export type SharedResult =
  | { status: 'saved' | 'unchanged'; values: SharedValues; version: number }
  | { status: 'invalid'; values: SharedValues; errors: Errors }
  | { status: 'stale'; values: SharedValues; current: SharedSaved }
const toValues = (row: LodgeSettings): Values => ({ ...row, financialYearStartMonth: String(row.financialYearStartMonth), financialYearStartDay: String(row.financialYearStartDay) })
// Version 0 means nothing has been saved yet.
const saved = (row: LodgeSettings | null): Saved => row ? { values: toValues(row), version: row.version, updatedAt: row.updatedAt.toISOString() } : { values: defaults, version: 0, updatedAt: null }
/**
 * A body's settings. Needs settings.view in that body.
 */
export async function getSettings(body: Body): Promise<Saved> {
  await requirePermission('settings.view', body)
  return saved(await (await entityManager()).findOne(LodgeSettings, { slot: slotOf(body) }))
}
const sharedValues = (s: Awaited<ReturnType<typeof sharedSettings>>): SharedValues => ({ currency: s.currency, timezone: s.timezone, dateFormat: s.dateFormat, language: s.language, sharedName: s.sharedName ?? '', joinStyle: s.joinStyle })
// The choices of the whole installation, read from the page of one body. Version 0: the row has not been saved by this form yet (it may exist for the look).
export async function getShared(body: Body): Promise<SharedSaved> {
  await requirePermission('settings.view', body)
  const row = await (await entityManager()).findOne(InstallationSettings, { slot: 1 })
  return { values: sharedValues(await sharedSettings()), version: row?.version ?? 0 }
}
// For the heading and the colour of an email, where nobody has signed in yet: no permission check, only a name and a tone, and never an error (a code must still go out).
// A mail about one body is that body's name and colour. A mail that speaks for the installation (a sign-in code) is the shared name and the blend when both bodies are open, and
// otherwise the one body that is.
export async function brandForMail(body?: Body): Promise<Brand> {
  const shared = await sharedSettings().then((s) => s.sharedName, () => null)
  const open = body ? [body] : await openBodies().catch((): Body[] => ['lodge'])
  const tone = open.length > 1 ? 'blend' : open[0] === 'chapter' ? 'red' : 'blue'
  const name = tone === 'blend' ? (shared ?? (await bodyName('lodge'))) : ((await bodyName(open[0] ?? 'lodge')) ?? shared)
  return { name: name ?? undefined, tone }
}
// Inside the transaction the offices are read with a shared lock (as mayNow does), so a person who has just lost the office does not pass on a plain read.
const mayNow = async (em: Parameters<typeof holdings>[0], actor: Awaited<ReturnType<typeof requirePermission>>, scope: 'installation' | Body, locked: boolean) =>
  actor.kind === 'pilot-administrator' || (!!actor.id && (await heldHere(em, await holdings(em, actor.id, locked ? LockMode.PESSIMISTIC_READ : undefined), scope)).has('settings.edit'))
const stale = () => Object.assign(new Error('STALE'), { code: 'STALE' })
// The version is the one the person saw when they opened the form. A save made on top of someone else's is refused, never merged.
export async function saveSettings(body: Body, input: Record<string, unknown>, version: number): Promise<SaveResult> {
  const actor = await requirePermission('settings.edit', body)
  const slot = slotOf(body)
  const current = await (await entityManager()).findOne(LodgeSettings, { slot })
  const { values, errors } = validate(input, body)
  if (Object.keys(errors).length) return { status: 'invalid', values, errors }
  if (current && current.version === version && !Object.keys(changed(toValues(current), values, bodyFields)).length) return { status: 'unchanged', values, version }
  try {
    const newVersion = await audited(actor, async (em) => {
      const before = await em.findOne(LodgeSettings, { slot })
      if (!(await mayNow(em, actor, body, true))) throw forbidden() // the right of the body itself, asked again with the lock
      if ((before?.version ?? 0) !== version) throw stale()
      const own = { lodgeName: values.lodgeName, lodgeNumber: values.lodgeNumber, jurisdiction: values.jurisdiction, financialYearStartMonth: Number(values.financialYearStartMonth), financialYearStartDay: Number(values.financialYearStartDay) }
      const entry = { action: before ? 'lodge.settings.update' : 'lodge.settings.create', recordType: 'lodge_settings', recordId: String(slot), body, changes: changed(before && toValues(before), values, bodyFields) }
      if (before) {
        // The condition on the version makes this fail, and the whole change roll back, if anyone saved in between.
        const rows = await em.nativeUpdate(LodgeSettings, { slot, version }, { ...own, version: version + 1, updatedAt: new Date() })
        if (rows !== 1) throw stale()
      } else {
        em.create(LodgeSettings, { ...own, slot, version: 1, updatedAt: new Date() })
        await em.flush() // a first save made by two people at once fails here, on the one row allowed
      }
      return { result: version + 1, entry }
    })
    return { status: 'saved', values, version: newVersion }
  } catch (error) {
    if ((error as { code?: string }).code === 'STALE' || changedByOther(error)) return { status: 'stale', values, current: await getSettings(body) }
    throw error
  }
}
// What the lodge and the chapter share: time zone, currency, date format, language, the name used when no body is meant, and how the blue and the red meet. One row for the
// installation, with its own version. It is the whole installation's, so the person needs settings.edit in EVERY body that is open, as for the look: with a lodge only that is the
// lodge's right, with both a chapter's Secretary alone cannot change what the lodge sees, and the Administrator, who holds it in each, can. The entry belongs to no body.
export async function saveShared(body: Body, input: Record<string, unknown>, version: number): Promise<SharedResult> {
  const actor = await requirePermission('settings.edit', body)
  const em0 = await entityManager()
  const now = sharedValues(await sharedSettings())
  const { values, errors } = validateShared(input, now)
  if (Object.keys(errors).length) return { status: 'invalid', values, errors }
  if (!(await mayNow(em0, actor, 'installation', false))) throw forbidden()
  const row0 = await em0.findOne(InstallationSettings, { slot: 1 })
  if ((row0?.version ?? 0) === version && !Object.keys(changed(now, values, sharedFields)).length) return { status: 'unchanged', values, version }
  try {
    const newVersion = await audited(actor, async (em) => {
      if (!(await mayNow(em, actor, 'installation', true))) throw forbidden() // asked again, with the lock
      const row = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE })
      if ((row?.version ?? 0) !== version) throw stale()
      const to = { currency: values.currency, timezone: values.timezone, dateFormat: values.dateFormat, language: values.language, sharedName: values.sharedName || null, joinStyle: values.joinStyle, version: version + 1, updatedAt: new Date() }
      if (row) Object.assign(row, to)
      else em.create(InstallationSettings, { slot: 1, look: 'full', ...to })
      await em.flush() // a first save made by two people at once fails here, on the one row allowed
      return { result: version + 1, entry: { action: 'lodge.shared.update', recordType: 'installation_settings', recordId: '1', changes: changed(now, values, sharedFields) } }
    })
    return { status: 'saved', values, version: newVersion }
  } catch (error) {
    if ((error as { code?: string }).code === 'STALE' || changedByOther(error)) return { status: 'stale', values, current: await getShared(body) }
    throw error
  }
}
// The look of the pages, for every page that is drawn: no permission is needed to know it, and it is never an error and never slow (look.ts). A table that is not there
// yet, a database that is down or one that is slow all give the default look. Read once per request. The reader is per copy of this module, which is all it needs to be.
const readLook = sharedLook(async () => {
  const row = await (await entityManager()).findOne(InstallationSettings, { slot: 1 })
  return isLook(row?.look) ? row.look : 'full'
})
/**
 * The look of this request, read once per request.
 */
export const currentLook = cache(readLook)

// One setting for the whole installation. Anything but the two known values is refused. The change and its history entry are written together.
// It is the whole installation's, so the person needs settings.edit in EVERY body that is open: with a lodge only that is the lodge's, with both a chapter's Secretary alone
// cannot change what the lodge sees, and the Administrator, who holds it in each, can.
export async function saveLook(input: unknown): Promise<'saved' | 'unchanged' | 'invalid'> {
  const actors = await Promise.all((await openBodies()).map((body) => requirePermission('settings.edit', body)))
  const actor = actors[0]
  if (!actor) throw forbidden()
  if (!isLook(input)) return 'invalid'
  if (((await (await entityManager()).findOne(InstallationSettings, { slot: 1 }))?.look ?? 'full') === input) return 'unchanged'
  try {
    // A locking read, so a second saver waits and then sees the first one's look; a clash on the missing row is run again with a new snapshot.
    return await retrying(() => audited(actor, async (em) => {
      const row = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      const from = row?.look ?? 'full'
      // Someone saved the same look between the check above and here: no second history entry.
      if (from === input) throw Object.assign(new Error('UNCHANGED'), { code: 'UNCHANGED' })
      if (row) Object.assign(row, { look: input, updatedAt: new Date() })
      else em.create(InstallationSettings, { slot: 1, look: input, updatedAt: new Date() })
      return { result: 'saved' as const, entry: { action: 'lodge.look.set', recordType: 'installation_settings', recordId: '1', changes: { look: { from, to: input } } } }
    }))
  } catch (error) {
    // Two people saving at once: the second finds the look already saved, or, after three clashes, is told that someone else changed it.
    if ((error as { code?: unknown }).code === 'UNCHANGED') return 'unchanged'
    if ((error as { code?: unknown }).code === 'BUSY') throw Object.assign(new Error('CHANGED'), { code: 'CHANGED' })
    throw error
  }
}
