import type { Document } from '../../platform/pdf'

// The door sheet of a meeting (issue 159; docs/research/plan-door-sheet.md): pure rules, no database. Names only: the sheet never holds an address, a phone number, a link, a price or a Secretary's note.
export type DoorInput = {
  title: string; when: string; place: string | null; diningOffered: boolean; sent: boolean
  replies: { name: string; attending: string; dining: boolean | null; guests: number; guestNote: string | null }[]
  noReply: string[]; visitors: { name: string; lodge: string | null }[]
}
export type DoorSheet = ReturnType<typeof doorSheet>
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)

// The sheet for the door: who is expected, with guests and dining, who sent apologies and who has not replied.
export function doorSheet(input: DoorInput) {
  const yes = input.replies.filter((r) => r.attending === 'yes').sort(byName)
  const dining = yes.filter((r) => r.dining === true)
  return {
    title: input.title, when: input.when, place: input.place, sent: input.sent, diningOffered: input.diningOffered,
    expected: yes.map((r) => ({ name: r.name, guests: r.guests, guestNote: r.guestNote, dining: r.dining })),
    guests: yes.reduce((n, r) => n + r.guests, 0),
    apologies: input.replies.filter((r) => r.attending === 'no').sort(byName).map((r) => r.name),
    noReply: [...input.noReply].sort((a, b) => a.localeCompare(b)),
    visitors: input.visitors,
    dining: dining.length + dining.reduce((n, r) => n + r.guests, 0),
  }
}

const dinner = (d: boolean | null, offered: boolean) => (!offered ? [] : [d === true ? 'Yes' : d === false ? 'No' : ''])
// The same sheet as a PDF document (src/platform/pdf.ts): a column of empty boxes to tick on paper.
export function doorDocument(sheet: DoorSheet, printed: string): Document {
  const o = sheet.diningOffered
  return {
    title: `Door sheet: ${sheet.title}`,
    blocks: [
      { paragraph: `${sheet.when}${sheet.place ? `, ${sheet.place}` : ''}` },
      { paragraph: `Expected: ${sheet.expected.length} members and ${sheet.guests} ${sheet.guests === 1 ? 'guest' : 'guests'}.${o ? ` Dining: ${sheet.dining}.` : ''}` },
      { heading: 'Expected' },
      sheet.expected.length
        ? { table: { head: ['Arrived', 'Member', ...(o ? ['Dining'] : []), 'Guests', 'Their names'], rows: sheet.expected.map((r) => ['[   ]', r.name, ...dinner(r.dining, o), String(r.guests), r.guestNote ?? '']) } }
        : { paragraph: sheet.sent ? 'Nobody has said they will come.' : 'The summons has not been sent, so nobody has been asked.' },
      { heading: 'Visitors announced' },
      sheet.visitors.length ? { table: { head: ['Arrived', 'Visitor', 'Lodge'], rows: sheet.visitors.map((v) => ['[   ]', v.name, v.lodge ?? '']) } } : { paragraph: 'None recorded.' },
      { heading: 'Apologies' },
      { paragraph: sheet.apologies.length ? sheet.apologies.join('; ') : 'None.' },
      { heading: 'Not yet replied' },
      { paragraph: sheet.noReply.length ? sheet.noReply.join('; ') : 'None.' },
      { paragraph: `Printed ${printed}. The replies may have changed since.` },
    ],
  }
}
