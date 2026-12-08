import { ADMIN_OFFICE_ID, DEFAULT_OFFICES, type DefaultOffice } from './permissions'

// Which offices of the starting set are missing, and where every office goes: pure, so that it can be tested without a database.
// An office counts as present by name, ignoring case, archived or not; it also counts as present when a rename away from that name is in the
// history (`renamedFrom`), because that office was made and then changed on purpose. Nothing else can be known: a lodge that made "Stewards"
// or "DC" itself gets "Steward" and "Director of Ceremonies" as well.
// Order: until somebody has moved an office by hand (`tidy`), the offices of the starting set are put in the order of DEFAULT_OFFICES, the
// Administrator first and every office of the lodge's own after them. Once somebody has moved one, nobody's order is touched and the new ones go to the end.
export const sameName = (a: string, b: string) => a.toLocaleLowerCase('en') === b.toLocaleLowerCase('en')

export type Placed = { id: string; name: string; sortOrder: number; archived: boolean }
export function placeStartingSet(offices: readonly Placed[], renamedFrom: readonly string[], tidy: boolean): { add: { preset: DefaultOffice; sortOrder: number }[]; renumber: { id: string; sortOrder: number }[] } {
  const missing = DEFAULT_OFFICES.filter((p) => !offices.some((o) => sameName(o.name, p.name)) && !renamedFrom.some((n) => sameName(n, p.name)))
  if (!tidy) {
    const first = offices.reduce((m, o) => Math.max(m, o.sortOrder), 0) + 1
    return { add: missing.map((preset, i) => ({ preset, sortOrder: first + i })), renumber: [] }
  }
  const live = offices.filter((o) => !o.archived).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en'))
  const admin = live.find((o) => o.id === ADMIN_OFFICE_ID)
  const presets = DEFAULT_OFFICES.flatMap((p): (Placed | DefaultOffice)[] => { const found = live.find((o) => o !== admin && sameName(o.name, p.name)); return found ? [found] : missing.includes(p) ? [p] : [] })
  const own = live.filter((o) => o !== admin && !presets.includes(o))
  const start = (admin?.sortOrder ?? 0) + 1
  const add: { preset: DefaultOffice; sortOrder: number }[] = [], renumber: { id: string; sortOrder: number }[] = []
  ;[...presets, ...own].forEach((item, i) => {
    if ('key' in item) add.push({ preset: item as DefaultOffice, sortOrder: start + i })
    else if (item.sortOrder !== start + i) renumber.push({ id: item.id, sortOrder: start + i })
  })
  return { add, renumber }
}
