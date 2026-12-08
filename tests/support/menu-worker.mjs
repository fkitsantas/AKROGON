// The members' menu (src/modules/offices/menu.ts): what a person sees follows the permissions of all their offices, whatever the offices are called.
// node --experimental-strip-types --import ./ts-hooks.mjs menu-worker.mjs
const { ITEMS, SECTIONS, joinNames, menuFor } = await import(new URL('../../src/modules/offices/menu.ts', import.meta.url).href)
const { PERMISSIONS } = await import(new URL('../../src/modules/offices/permissions.ts', import.meta.url).href)
const out = {}
const labels = (menu) => menu.links.map((l) => l.label)
const names = (menu) => menu.groups.map((g) => g.name)

// A person with no office: Home and "You", nothing else; a stranger: nothing at all, not even a heading.
out.noOffice = JSON.stringify(labels(menuFor([], true))) === JSON.stringify(['Home', 'Your sessions']) && JSON.stringify(names(menuFor([], true))) === JSON.stringify([null, 'You'])
out.stranger = menuFor([], false).links.length === 0 && menuFor([], false).groups.length === 0

// Two offices: the links of both, each once, even when both allow it.
const lodge = ['settings.view', 'audit.view'], akrogon = ['backups.manage', 'updates.manage']
const both = menuFor([lodge, akrogon], true)
out.twoOffices = JSON.stringify(labels(both)) === JSON.stringify(['Home', 'Settings', 'History', 'Backups', 'Updates', 'Your sessions'])
out.sameLinkTwice = labels(menuFor([['settings.view', 'backups.manage'], ['settings.view', 'audit.view']], true)).filter((l) => l === 'Settings').length === 1
out.everyLinkOnce = new Set(both.links.map((l) => l.href)).size === both.links.length

// One of them ends: only its links go. The order of the lists does not change the order of the menu.
const rest = menuFor([akrogon], true)
out.oneEnds = JSON.stringify(labels(rest)) === JSON.stringify(['Home', 'Backups', 'Updates', 'Your sessions']) && !names(rest).includes('Lodge')
out.orderFixed = JSON.stringify(labels(menuFor([akrogon, lodge], true))) === JSON.stringify(labels(both))
out.sectionsInOrder = (() => { const seen = names(menuFor([PERMISSIONS], true)); return seen.every((n, i) => i === 0 || SECTIONS.indexOf(n) > SECTIONS.indexOf(seen[i - 1])) })()

// A deputy holds a smaller set: only what that gives (a deputy is one list, like a holder).
out.deputy = JSON.stringify(labels(menuFor([['settings.view']], true))) === JSON.stringify(['Home', 'Settings', 'Your sessions'])

// A section with no visible link has no heading; the Administrator sees all of it.
out.noEmptySection = menuFor([['audit.view']], true).groups.every((g) => g.links.length > 0) && !names(menuFor([['audit.view']], true)).includes('Akrogon')
out.administrator = menuFor([PERMISSIONS], true).links.length === ITEMS.length
// Every permission in the table is a real one, so that a typo cannot hide a link for good.
out.needsAreReal = ITEMS.every((i) => i.need === 'signed-in' || PERMISSIONS.includes(i.need))
out.addressesAreUnique = new Set(ITEMS.map((i) => i.href)).size === ITEMS.length
// The phone bar is the first four, Home first.
out.phoneBar = both.links.slice(0, 4).length === 4 && both.links[0].label === 'Home'
// No name of an office is anywhere in the menu table.
out.noOfficeNames = !/Secretary|Treasurer|Administrator|Master|Warden/.test(JSON.stringify(ITEMS))
out.names = joinNames([]) === '' && joinNames(['A']) === 'A' && joinNames(['A', 'B']) === 'A and B' && joinNames(['A', 'B', 'C']) === 'A, B and C'
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
