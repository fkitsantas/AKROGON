import { formatMinor } from './summons-rules.ts'

// The summons as the email says it (plain text; the mail layer makes it a branded page). No 'server-only': a test runs it as it is. The link is the only thing in it that is private.
export type SummonsFacts = { body: 'lodge' | 'chapter'; name: string | null; title: string | null; when: string; place: string | null; business: string | null; diningOffered: boolean; diningDetails: string | null; diningPrice: number | null; currency: string; link: string }
export function summonsWords(f: SummonsFacts): { subject: string; text: string } {
  const what = f.title ?? (f.body === 'chapter' ? 'Meeting of the chapter' : 'Meeting of the lodge')
  const lines = [`${f.name ? `${f.name}: ` : ''}${what}`, `When: ${f.when}`, ...(f.place ? [`Where: ${f.place}`] : [])]
  if (f.business) lines.push('', 'Business:', f.business)
  if (f.diningOffered) lines.push('', `Dining: ${[f.diningDetails, f.diningPrice === null ? null : `${formatMinor(f.diningPrice, f.currency)} a head`].filter(Boolean).join(', ') || 'yes'}`)
  lines.push('', 'Please say whether you can come' + (f.diningOffered ? ' and whether you will dine' : '') + ', and whether you bring guests, by opening this link:', f.link,
    '', 'The link is for you alone: it lets you answer this summons and nothing else, and does not sign you in. You can answer again from it until the meeting is over, or in the members’ area.')
  return { subject: `Summons: ${what}, ${f.when}`.replace(/[\r\n]+/g, ' ').slice(0, 200), text: lines.join('\n') + '\n' }
}
