// The members' menu (src/modules/offices/menu.ts): what a person sees follows the permissions of all their offices, whatever the offices are called.
// node --experimental-strip-types --import ./ts-hooks.mjs menu-worker.mjs
const { ITEMS, SECTIONS, joinNames, menuFor } = await import(new URL('../../src/modules/offices/menu.ts', import.meta.url).href)
const { PERMISSIONS } = await import(new URL('../../src/modules/offices/permissions.ts', import.meta.url).href)
const out = {}
const labels = (menu) => menu.links.map((l) => l.label)
const names = (menu) => menu.groups.map((g) => g.name)

// A person with no office: Home and "You", nothing else; a stranger: nothing at all, not even a heading.
out.noOffice = JSON.stringify(labels(menuFor([], true))) === JSON.stringify(['Home', 'Notices', 'Files', 'Minutes', 'My meetings', 'Where you are signed in']) && JSON.stringify(names(menuFor([], true))) === JSON.stringify([null, 'Lodge', 'You'])
out.stranger = menuFor([], false).links.length === 0 && menuFor([], false).groups.length === 0

// Two offices: the links of both, each once, even when both allow it.
const lodge = ['settings.view', 'audit.view'], akrogon = ['backups.manage', 'updates.manage']
const both = menuFor([lodge, akrogon], true)
out.twoOffices = JSON.stringify(labels(both)) === JSON.stringify(['Home', 'Notices', 'Settings', 'Files', 'Minutes', 'My meetings', 'Handovers', 'History', 'Backups', 'Updates', 'Where you are signed in'])
out.officesBehindPermission = !labels(menuFor([['settings.view']], true)).includes('Offices') && labels(menuFor([['offices.view']], true)).includes('Offices')
out.sameLinkTwice = labels(menuFor([['settings.view', 'backups.manage'], ['settings.view', 'audit.view']], true)).filter((l) => l === 'Settings').length === 1
out.everyLinkOnce = new Set(both.links.map((l) => l.href)).size === both.links.length

// One of them ends: only its links go. The order of the lists does not change the order of the menu.
const rest = menuFor([akrogon], true)
out.oneEnds = JSON.stringify(labels(rest)) === JSON.stringify(['Home', 'Notices', 'Files', 'Minutes', 'My meetings', 'Handovers', 'Backups', 'Updates', 'Where you are signed in'])
out.orderFixed = JSON.stringify(labels(menuFor([akrogon, lodge], true))) === JSON.stringify(labels(both))
out.sectionsInOrder = (() => { const seen = names(menuFor([PERMISSIONS], true)); return seen.every((n, i) => i === 0 || SECTIONS.indexOf(n) > SECTIONS.indexOf(seen[i - 1])) })()

// A deputy holds a smaller set: only what that gives (a deputy is one list, like a holder).
out.deputy = JSON.stringify(labels(menuFor([['settings.view']], true))) === JSON.stringify(['Home', 'Notices', 'Settings', 'Files', 'Minutes', 'My meetings', 'Handovers', 'Where you are signed in'])

// A section with no visible link has no heading; the Administrator sees all of it.
out.noEmptySection = menuFor([['audit.view']], true).groups.every((g) => g.links.length > 0) && !names(menuFor([['audit.view']], true)).includes('Akrogon')
out.administrator = menuFor([PERMISSIONS], true).links.length === ITEMS.length
// Every permission in the table is a real one, so that a typo cannot hide a link for good.
out.needsAreReal = ITEMS.every((i) => i.need === 'signed-in' || i.need === 'holds-office' || i.need === 'elect' || (Array.isArray(i.need) ? i.need.every((p) => PERMISSIONS.includes(p)) : PERMISSIONS.includes(i.need)))
out.addressesAreUnique = new Set(ITEMS.map((i) => i.href)).size === ITEMS.length
// The phone bar is the first four, Home first.
out.phoneBar = both.links.slice(0, 4).length === 4 && both.links[0].label === 'Home'
// No name of an office is anywhere in the menu table.
out.noOfficeNames = !/Secretary|Treasurer|Administrator|Master|Warden/.test(JSON.stringify(ITEMS))
out.names = joinNames([]) === '' && joinNames(['A']) === 'A' && joinNames(['A', 'B']) === 'A and B' && joinNames(['A', 'B', 'C']) === 'A, B and C'
// "Your offices": a link for each office whose seat gives tasks.manage, once per office, the name from the data, a deputy only if the deputy seat grants it.
const seat = (id, office, ...permissions) => ({ id, office, permissions })
const several = menuFor([['tasks.manage', 'settings.view'], ['tasks.manage']], true, ITEMS, [seat('a', 'Alpha', 'tasks.manage', 'settings.view'), seat('b', 'Beta', 'tasks.manage')])
out.severalOffices = JSON.stringify(several.links.map((l) => l.href)) === JSON.stringify(['/home', '/notices', '/settings', '/files', '/minutes', '/meetings/mine', '/handovers', '/offices/a', '/offices/b', '/account/sessions']) && JSON.stringify(labels(several).slice(7, 9)) === JSON.stringify(['Alpha', 'Beta'])
out.sameOfficeTwice = menuFor([['tasks.manage'], ['tasks.manage']], true, ITEMS, [seat('a', 'Alpha', 'tasks.manage'), seat('a', 'Alpha', 'tasks.manage')]).links.filter((l) => l.href === '/offices/a').length === 1
out.seatWithoutTasks = !menuFor([['settings.view']], true, ITEMS, [seat('a', 'Alpha', 'settings.view')]).links.some((l) => l.href.startsWith('/offices/'))
out.oneSeatEnough = menuFor([['settings.view'], ['tasks.manage']], true, ITEMS, [seat('a', 'Alpha', 'settings.view'), seat('a', 'Alpha', 'tasks.manage')]).links.some((l) => l.href === '/offices/a')
out.handoversNeedASeat = !labels(menuFor([], true)).includes('Handovers') && labels(menuFor([['settings.view']], true)).includes('Handovers') && !labels(menuFor([['settings.view']], false)).includes('Handovers')
out.strangerNoOffices = menuFor([['tasks.manage']], false, ITEMS, [seat('a', 'Alpha', 'tasks.manage')]).links.length === 0
// Bodies: one section for each body the person belongs to, the chapter's links carry ?body=chapter, the lodge's addresses are the ones they always had.
const hrefs = (menu) => menu.links.map((l) => l.href), headed = (menu) => menu.groups.map((g) => g.name)
const both2 = ['lodge', 'chapter']
out.lodgeOnlyUnchanged = JSON.stringify(hrefs(menuFor([PERMISSIONS], true))) === JSON.stringify(['/home', '/notices', '/settings', '/members', '/files', '/minutes', '/clearance', '/mail', '/offices', '/meetings', '/lodge-year', '/meetings/mine', '/installation', '/handovers', '/audit', '/backups', '/updates', '/account/sessions'])
  && JSON.stringify(hrefs(menuFor([PERMISSIONS], true, ITEMS, [], { scopes: ['lodge'], open: ['lodge'] }))) === JSON.stringify(hrefs(menuFor([PERMISSIONS], true)))
const chapterOnly = menuFor([['settings.view', 'audit.view']], true, ITEMS, [], { scopes: ['chapter'], open: both2, belongs: ['chapter'] })
out.oneBodyOneSection = JSON.stringify(headed(chapterOnly)) === JSON.stringify([null, 'Chapter', 'You']) && JSON.stringify(hrefs(chapterOnly)) === JSON.stringify(['/home', '/notices', '/settings?body=chapter', '/files?body=chapter', '/minutes?body=chapter', '/meetings/mine?body=chapter', '/handovers?body=chapter', '/audit?body=chapter', '/account/sessions'])
const joined = menuFor([['settings.view'], ['audit.view', 'offices.view']], true, ITEMS, [], { scopes: ['lodge', 'chapter'], open: both2 })
out.bothBodiesJoined = JSON.stringify(headed(joined)) === JSON.stringify([null, 'Lodge', 'Chapter', 'You'])
  && JSON.stringify(hrefs(joined)) === JSON.stringify(['/home', '/notices', '/settings', '/files', '/minutes', '/meetings/mine', '/handovers', '/files?body=chapter', '/minutes?body=chapter', '/offices?body=chapter', '/meetings/mine?body=chapter', '/handovers?body=chapter', '/audit?body=chapter', '/account/sessions'])
const admin2 = menuFor([PERMISSIONS], true, ITEMS, [], { scopes: ['installation'], open: both2 })
out.administratorSeesOpenBodies = JSON.stringify(headed(admin2)) === JSON.stringify([null, 'Lodge', 'Chapter', 'Akrogon', 'You']) && hrefs(admin2).filter((h) => h === '/backups').length === 1
out.aClosedBodyHasNoSection = !headed(menuFor([['settings.view']], true, ITEMS, [], { scopes: ['chapter'], open: ['lodge'] })).includes('Chapter')
out.aSeatInOneBodyGivesNothingInTheOther = !hrefs(menuFor([['settings.view'], ['audit.view']], true, ITEMS, [], { scopes: ['lodge', 'chapter'], open: both2 })).includes('/settings?body=chapter')
out.installationLinksNeedAnySeat = hrefs(menuFor([['backups.manage']], true, ITEMS, [], { scopes: ['chapter'], open: both2 })).includes('/backups')
// Membership: Members, Files, Meetings and Installation follow the bodies a person belongs to, not the bodies that are open or the seats' permissions alone.
const wide = PERMISSIONS, lodgeMember = menuFor([wide, wide], true, ITEMS, [], { scopes: ['lodge', 'chapter'], open: both2, belongs: ['lodge'] })
out.onlyMyBodiesItems = !hrefs(lodgeMember).some((h) => /^\/(members|files|meetings|installation)\?body=chapter/.test(h)) && hrefs(lodgeMember).includes('/members') && hrefs(lodgeMember).includes('/settings?body=chapter')
out.memberWithoutSeatSeesFiles = JSON.stringify(hrefs(menuFor([], true, ITEMS, [], { open: ['chapter'], belongs: ['chapter'] }))) === JSON.stringify(['/home', '/notices', '/files?body=chapter', '/minutes?body=chapter', '/meetings/mine?body=chapter', '/account/sessions'])
out.mailForGrantAndOwnRight = hrefs(menuFor([['tasks.manage']], true, ITEMS, [], { mail: ['lodge'] })).includes('/mail') && hrefs(menuFor([['mailbox.draft']], true)).includes('/mail') && !hrefs(menuFor([['tasks.manage']], true)).includes('/mail') && !hrefs(menuFor([['tasks.manage']], true, ITEMS, [], { mail: ['chapter'], open: ['lodge'] })).includes('/mail') && !hrefs(menuFor([['mailbox.view']], false)).includes('/mail')
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
