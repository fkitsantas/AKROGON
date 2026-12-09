import type { Permission } from './permissions'

// The members' menu: one table, in one file. It decides only what is SHOWN. Every service checks its own permission, and every page keeps its own
// refusal, so a link that is hidden or shown changes nothing about who may do what. No name of an office is in this file: a lodge can rename
// offices and change what they may do, so a link follows the permission and nothing else.
//
// To add a page: one line here. A section is listed in SECTIONS (its place in the menu); a section none of whose links the person may see is not
// shown at all, heading included. Later phases add their sections (Secretary's work, Members, Money, Almoner) in the same way. Do not add a line
// for a page that does not exist.
export type Need = Permission | 'signed-in' | 'holds-office' | 'elect' // 'elect': a person with a part in the Installation (installation.elect, or the Master Elect, who holds no office right: the caller reads the chairs) // 'signed-in': any signed-in person, whatever offices they hold; 'holds-office': a signed-in person who holds at least one seat (somebody invited who holds none comes in through the link in the email)
export type Item = { section: string | null; label: string; href: string; need: Need; icon: string }
export type Link = { label: string; href: string; icon: string }
export type Group = { name: string | null; links: Link[] }
export type Menu = { groups: Group[]; links: Link[] }

// The order of the sections. `null` (no heading) is the top.
export const SECTIONS: readonly (string | null)[] = [null, 'Lodge', 'Your offices', 'Akrogon', 'You']

// Icons are the path of a 24 x 24 outline drawing (stroke, no fill); the shell draws them.
export const ITEMS: readonly Item[] = [
  { section: null, label: 'Home', href: '/home', need: 'signed-in', icon: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z' },
  { section: 'Lodge', label: 'Settings', href: '/settings', need: 'settings.view', icon: 'M4 8h9M19 8h1M4 16h1M11 16h9M16 6a2 2 0 1 0 .01 0M8 14a2 2 0 1 0 .01 0' },
  { section: 'Lodge', label: 'Offices', href: '/offices', need: 'offices.view', icon: 'M4 20V9l8-5 8 5v11M9 20v-6h6v6M4 20h16' },
  { section: 'Lodge', label: 'Meetings', href: '/meetings', need: 'meetings.view', icon: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4' },
  { section: 'Lodge', label: 'Installation', href: '/installation', need: 'elect', icon: 'M12 3l2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.8L6.7 19.6l1-6L3.3 9.4l6-.9z' },
  { section: 'Lodge', label: 'Handovers', href: '/handovers', need: 'holds-office', icon: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4' }, // for everyone signed in: approvers and outgoing holders need not manage handovers; the page answers each person for itself
  { section: 'Lodge', label: 'History', href: '/audit', need: 'audit.view', icon: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5' },
  { section: 'Akrogon', label: 'Backups', href: '/backups', need: 'backups.manage', icon: 'M5 5h14v5H5zM5 14h14v5H5zM8 7.5h.01M8 16.5h.01' },
  { section: 'Akrogon', label: 'Updates', href: '/updates', need: 'updates.manage', icon: 'M12 4v11M8 11l4 4 4-4M5 20h14' },
  { section: 'You', label: 'Your sessions', href: '/account/sessions', need: 'signed-in', icon: 'M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 20a7 7 0 0 1 14 0' },
]

// What each of the person's offices allows (one list per active assignment, as holder or deputy) is added together. A link allowed by two
// offices is there once. The order is the table's, so the menu does not jump between people or pages.
// "Your offices": one link for each office the person holds whose seat gives tasks.manage (its page lists its tasks), once per office however many
// seats the person has in it. The label is the office's own name from the data, never a name in this file. A deputy gets such a link only if the
// deputy seat grants it. Whether the page opens is the service's decision, not this link's.
export type HeldOffice = { id: string; office: string; permissions: readonly Permission[] }
const TASKS_ICON = 'M5 6h2M5 12h2M5 18h2M10 6h9M10 12h9M10 18h9'
export function menuFor(allowed: readonly (readonly Permission[])[], signedIn: boolean, items: readonly Item[] = ITEMS, held: readonly HeldOffice[] = [], elect = false): Menu {
  const has = new Set(allowed.flat())
  const shown: Item[] = items.filter((i) => (i.need === 'signed-in' ? signedIn : i.need === 'holds-office' ? signedIn && allowed.length > 0 : i.need === 'elect' ? signedIn && (elect || has.has('installation.elect')) : has.has(i.need)))
  const seen = new Set<string>()
  for (const h of held) {
    if (!signedIn || seen.has(h.id) || !held.some((x) => x.id === h.id && x.permissions.includes('tasks.manage'))) continue
    seen.add(h.id)
    shown.push({ section: 'Your offices', label: h.office, href: `/offices/${h.id}`, need: 'tasks.manage', icon: TASKS_ICON })
  }
  const groups = SECTIONS.map((name) => ({ name, links: shown.filter((i) => i.section === name).map(({ label, href, icon }) => ({ label, href, icon })) })).filter((g) => g.links.length)
  return { groups, links: groups.flatMap((g) => g.links) }
}

// "Secretary", "Secretary and Treasurer", "Secretary, Treasurer and Almoner".
export const joinNames = (names: readonly string[]) => names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
