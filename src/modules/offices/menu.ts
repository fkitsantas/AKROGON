import { BODIES, type Body, type Permission, type Scope } from './permissions'

// The members' menu: one table, in one file. It decides only what is SHOWN. Every service checks its own permission, and every page keeps its own
// refusal, so a link that is hidden or shown changes nothing about who may do what. No name of an office is in this file: a lodge can rename
// offices and change what they may do, so a link follows the permission and nothing else.
//
// To add a page: one line here. A section is listed in SECTIONS (its place in the menu); a section none of whose links the person may see is not
// shown at all, heading included. Later phases add their sections (Secretary's work, Members, Money, Almoner) in the same way. Do not add a line
// for a page that does not exist.

/** What a link needs before it is shown: a permission, or one of the three kinds of person explained after the type. */
export type Need = Permission | readonly Permission[] | 'signed-in' | 'holds-office' | 'elect' // 'elect': a person with a part in the Installation (installation.elect, or the Master Elect, who holds no office right: the caller reads the chairs); 'signed-in': any signed-in person, whatever offices they hold; 'holds-office': a signed-in person who holds at least one seat (somebody invited who holds none comes in through the link in the email)
/**
 * `scope`: 'body' links are made once for each body the person belongs to, in that body's section (the chapter's with ?body=chapter); 'installation' and 'person' links once.
 */
export type Item = { section: string | null; scope: 'body' | 'installation' | 'person'; label: string; href: string; need: Need; icon: string }
/** A link as the shell draws it. */
export type Link = { label: string; href: string; icon: string }
/** A section of the menu: its heading (null for the top) and its links. */
export type Group = { name: string | null; links: Link[] }
/** The menu: its sections, and the same links in one flat list. */
export type Menu = { groups: Group[]; links: Link[] }

/**
 * The order of the sections. `null` (no heading) is the top.
 */
export const SECTIONS: readonly (string | null)[] = [null, 'Lodge', 'Chapter', 'Your offices', 'Akrogon', 'You']
const BODY_SECTION: Record<Body, string> = { lodge: 'Lodge', chapter: 'Chapter' }

/**
 * Icons are the path of a 24 x 24 outline drawing (stroke, no fill); the shell draws them.
 */
export const ITEMS: readonly Item[] = [
  { section: null, scope: 'person', label: 'Home', href: '/home', need: 'signed-in', icon: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z' },
  { section: null, scope: 'person', label: 'Notices', href: '/notices', need: 'signed-in', icon: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4' }, // the badge with the unread count is drawn by Menu.tsx
  { section: 'Lodge', scope: 'body', label: 'Settings', href: '/settings', need: 'settings.view', icon: 'M4 8h9M19 8h1M4 16h1M11 16h9M16 6a2 2 0 1 0 .01 0M8 14a2 2 0 1 0 .01 0' },
  { section: 'Lodge', scope: 'body', label: 'Members', href: '/members', need: 'members.view', icon: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.5M18 20a6 6 0 0 0-2.5-4.9' },
  { section: 'Lodge', scope: 'body', label: 'Files', href: '/files', need: 'signed-in', icon: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6' }, // for everyone signed in: the page answers a person who is no member, or has no degree, in the same words as one with no files
  { section: 'Lodge', scope: 'body', label: 'Minutes', href: '/minutes', need: 'signed-in', icon: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7' }, // as Files: for every signed-in member of a body; the page shows only what the person's degree opens
  { section: 'Lodge', scope: 'body', label: 'Clearance', href: '/clearance', need: ['clearance.manage', 'clearance.state'], icon: 'M5 4h14v16H5zM8 9h8M8 13h5M14 17l2 2 3-3' }, // either right opens the page: the Secretary records the requests, the Treasurer states the standing
  { section: 'Lodge', scope: 'body', label: 'Mail', href: '/mail', need: 'mailbox.view', icon: 'M4 6h16v12H4zM4 7l8 6 8-6' }, // an office's own mailbox right, or a mailbox shared with the person's office (menu.ts, Where.mail)
  { section: 'Lodge', scope: 'body', label: 'Offices', href: '/offices', need: 'offices.view', icon: 'M4 20V9l8-5 8 5v11M9 20v-6h6v6M4 20h16' },
  { section: 'Lodge', scope: 'body', label: 'Meetings', href: '/meetings', need: 'meetings.view', icon: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4' },
  { section: 'Lodge', scope: 'body', label: 'Lodge year', href: '/lodge-year', need: 'meetings.view', icon: 'M5 4h14v16H5zM5 9h14M9 13l2 2 4-4' },
  { section: 'Lodge', scope: 'body', label: 'My meetings', href: '/meetings/mine', need: 'signed-in', icon: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5' }, // a member's own summonses and replies: the page answers a person who is no linked member in the same words as for no page
  { section: 'Lodge', scope: 'body', label: 'Installation', href: '/installation', need: 'elect', icon: 'M12 3l2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.8L6.7 19.6l1-6L3.3 9.4l6-.9z' },
  { section: 'Lodge', scope: 'body', label: 'Handovers', href: '/handovers', need: 'holds-office', icon: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4' }, // for everyone signed in: approvers and outgoing holders need not manage handovers; the page answers each person for itself
  { section: 'Lodge', scope: 'body', label: 'History', href: '/audit', need: 'audit.view', icon: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5' },
  { section: 'Akrogon', scope: 'installation', label: 'Backups', href: '/backups', need: 'backups.manage', icon: 'M5 5h14v5H5zM5 14h14v5H5zM8 7.5h.01M8 16.5h.01' },
  { section: 'Akrogon', scope: 'installation', label: 'Updates', href: '/updates', need: 'updates.manage', icon: 'M12 4v11M8 11l4 4 4-4M5 20h14' },
  { section: 'You', scope: 'person', label: 'Where you are signed in', href: '/account/sessions', need: 'signed-in', icon: 'M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 20a7 7 0 0 1 14 0' },
]

/** An office the person holds and what its seat grants, for the "Your offices" links. */
export type HeldOffice = { id: string; office: string; permissions: readonly Permission[] }
const TASKS_ICON = 'M5 6h2M5 12h2M5 18h2M10 6h9M10 12h9M10 18h9'
/**
 * `where.scopes` says which body each list of `allowed` belongs to ('installation': the Administrator's, which grants in every open body; default 'lodge', as before bodies), and
 * `where.open` the bodies to make a section for (default the lodge). A person in both bodies gets both sections, each with the links that body's seats allow.
 * `belongs`: the bodies the person is in (an office there, or a linked membership); Members, Files, Meetings and Installation are shown only for those (default: every open body).
 */
/** `mail`: the bodies in which one of the person's offices has a mailbox shared with it (a grant): they see Mail without holding a mailbox right of their own. */
export type Where = { scopes?: readonly Scope[]; open?: readonly Body[]; belongs?: readonly Body[]; mail?: readonly Body[] }
const MAIL_RIGHTS: readonly Permission[] = ['mailbox.view', 'mailbox.draft', 'mailbox.send', 'mailbox.manage'] // any of the four is a level in the office's own mailbox (levels.ts)
const OF_BELONGING = ['/members', '/files', '/minutes', '/meetings', '/meetings/mine', '/lodge-year', '/installation']
/**
 * What each of the person's offices allows (one list per active assignment, as holder or deputy) is added together. A link allowed by two
 * offices is there once. The order is the table's, so the menu does not jump between people or pages.
 * "Your offices": one link for each office the person holds whose seat gives tasks.manage (its page lists its tasks), once per office however many
 * seats the person has in it. The label is the office's own name from the data, never a name in this file. A deputy gets such a link only if the
 * deputy seat grants it. Whether the page opens is the service's decision, not this link's.
 */
export function menuFor(allowed: readonly (readonly Permission[])[], signedIn: boolean, items: readonly Item[] = ITEMS, held: readonly HeldOffice[] = [], where: Where = {}, elect: boolean | readonly Body[] = false): Menu {
  const scopeOf = (i: number): Scope => where.scopes?.[i] ?? 'lodge'
  const permissionsIn = (body: Body | null) => allowed.filter((_, i) => body === null || scopeOf(i) === body || scopeOf(i) === 'installation')
  const wants = (item: Item, seats: readonly (readonly Permission[])[], body: Body | null = null) => (item.need === 'signed-in' ? signedIn : item.need === 'holds-office' ? signedIn && seats.length > 0 : item.need === 'elect' ? signedIn && (elect === true || (!!body && Array.isArray(elect) && elect.includes(body)) || seats.flat().includes('installation.elect')) : item.need === 'mailbox.view' ? signedIn && (MAIL_RIGHTS.some((p) => seats.flat().includes(p)) || (!!body && !!where.mail?.includes(body))) : Array.isArray(item.need) ? item.need.some((p) => seats.flat().includes(p)) : seats.flat().includes(item.need as Permission))
  const shown: Item[] = []
  for (const item of items.filter((i) => i.scope !== 'body')) if (wants(item, permissionsIn(null))) shown.push(item)
  for (const body of BODIES.filter((b) => (where.open ?? ['lodge']).includes(b))) {
    const seats = permissionsIn(body)
    for (const item of items.filter((i) => i.scope === 'body' && wants(i, seats, body) && (!OF_BELONGING.includes(i.href) || (where.belongs ?? where.open ?? ['lodge']).includes(body)) )) shown.push({ ...item, section: BODY_SECTION[body], href: body === 'lodge' ? item.href : `${item.href}?body=${body}` })
  }
  const seen = new Set<string>()
  for (const h of held) {
    if (!signedIn || seen.has(h.id) || !held.some((x) => x.id === h.id && x.permissions.includes('tasks.manage'))) continue
    seen.add(h.id)
    shown.push({ section: 'Your offices', scope: 'person', label: h.office, href: `/offices/${h.id}`, need: 'tasks.manage', icon: TASKS_ICON })
  }
  const groups = SECTIONS.map((name) => ({ name, links: shown.filter((i) => i.section === name).map(({ label, href, icon }) => ({ label, href, icon })) })).filter((g) => g.links.length)
  return { groups, links: groups.flatMap((g) => g.links) }
}
/**
 * "Secretary", "Secretary and Treasurer", "Secretary, Treasurer and Almoner".
 */
export const joinNames = (names: readonly string[]) => names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
