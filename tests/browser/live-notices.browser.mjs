// Live notices (#190) in a real Chrome. NOT YET RUN when written.
//   npm run release && TEST_DATABASES='[{"server":"mariadb","url":"mysql://root:pw@127.0.0.1:3306/x"}]' node tests/browser/live-notices.browser.mjs
// A notice written while a page is open is said in the polite live region (#said, role=status, not the alert region) and shown in a small dismissible message that
// links to it, within about 3 s, without moving the focus; Dismiss removes it; a notice that was already there is not announced. The stream is the way; the 15 s poll is the fallback (tested by the database test).
import { randomUUID } from 'node:crypto'
import * as B from './lib.mjs'

const { go, js, sleep, as, d, person, holds } = B
const results = []
const check = (ok, what) => results.push([ok, what])
const until = async (expression, ms = 4_000) => { for (let t = 0; t < ms; t += 500) { if (await js(expression)) return true; await sleep(500) } return false }

try {
  const office = randomUUID()
  await d.q(`insert into offices (id, name, created_at) values (?, 'Treasurer', ${d.ago(0)})`, [office])
  const me = await person('me@example.org')
  await holds(office, me)
  await d.q(`insert into notices (id, user_id, kind, office_id, office_name, created_at, read_at) values (?, ?, 'handover.started', ?, 'Treasurer', ${d.ago(120)}, null)`, [randomUUID(), me, office])
  await as('me@example.org')
  await go('/home'); await sleep(2000)
  check(await js('document.querySelector("#said")?.getAttribute("role") === "status" && document.querySelector("#said").getAttribute("aria-live") === "polite"'), 'the live region is a polite status')
  check(!(await js('!!document.querySelector(".live li")')), 'the notice that was already there is not announced')
  const badge = () => js('document.querySelector(".side .wide a[href=\\"/notices\\"] .count")?.textContent ?? ""')
  const name = () => js('(() => { const a = document.querySelector(".side .wide a[href=\\"/notices\\"]")?.cloneNode(true); a?.querySelectorAll("[aria-hidden]").forEach((e) => e.remove()); return a?.textContent.replace(/\\s+/g, " ").trim() ?? "" })()') // what a screen reader reads: the hidden number is left out
  check((await badge()) === '1' && /Notices, 1 unread/.test(await name()), `the Notices link shows 1 and is named with the count (${await badge()} / ${await name()})`)
  await js('document.querySelector("#main").focus()')
  const id = randomUUID()
  await d.q(`insert into notices (id, user_id, kind, office_id, office_name, created_at, read_at) values (?, ?, 'transfer.completed.self', ?, 'Treasurer', ${d.ago(0)}, null)`, [id, me, office])
  check(await until('!!document.querySelector(".live li")'), 'a notice written while the page is open is shown within about 3 s (the stream, not the 15 s poll)')
  check(await until('/Treasurer/.test(document.querySelector("#said")?.textContent ?? "")'), 'and said in the polite live region')
  check(!(await js('(document.querySelector("#alerted")?.textContent ?? "").length')), 'never in the alert region')
  check(await until('/2 unread/.test(document.querySelector(".side .wide a[href=\\"/notices\\"]")?.textContent ?? "")'), `the badge moves to 2 without a reload (${await badge()})`)
  check(await js('document.querySelector(".side .wide a[href=\\"/notices\\"] .count")?.getAttribute("aria-hidden") === "true"'), 'the number itself is hidden from a screen reader')
  check((await js('document.querySelector(".live li a")?.getAttribute("href")')) === `/notices#n-${id}`, 'the message links to the notice')
  check((await js('document.activeElement?.id')) === 'main', 'the focus did not move')
  const box = JSON.parse(await js('JSON.stringify([...document.querySelectorAll(".live li a, .live li button")].map((e) => e.getBoundingClientRect().height))'))
  check(box.length === 2 && box.every((h) => h >= 44), `44 px targets (${box})`)
  check((await js('document.querySelector(".live li button").textContent')).includes(': ') && (await js('document.querySelector(".live li button .sr").textContent')).length > 3, 'the Dismiss button is named with the whole text')
  await js('document.querySelector(".live li a").focus()')
  await js('document.querySelector(".live li a").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))'); await sleep(300)
  check(!(await js('!!document.querySelector(".live li")')) && (await js('document.activeElement?.id')) === 'main', 'Escape on a message dismisses it and the focus goes to the main part')
  const id2 = randomUUID()
  await d.q(`insert into notices (id, user_id, kind, office_id, office_name, created_at, read_at) values (?, ?, 'transfer.completed.self', ?, 'Treasurer', ${d.ago(0)}, null)`, [id2, me, office])
  check(await until('!!document.querySelector(".live li")'), 'a second notice is shown')
  await js('document.querySelector(".live li button").focus(); document.querySelector(".live li button").click()'); await sleep(300)
  check(!(await js('!!document.querySelector(".live li")')) && (await js('document.activeElement?.id')) === 'main', 'Dismiss removes it and the focus goes to the main part')
  await sleep(3_000)
  check(!(await js('!!document.querySelector(".live li")')), 'and the next poll does not bring it back')
  await go('/notices'); await sleep(1500)
  await js('[...document.querySelectorAll("button")].find((b) => /Mark all as read/.test(b.textContent))?.click()')
  check(await until('!document.querySelector(".side .wide a[href=\\"/notices\\"] .count") && !/unread/.test(document.querySelector(".side .wide a[href=\\"/notices\\"]")?.textContent ?? "")'), 'Mark all as read clears the badge and the link name at once')
} catch (e) { check(false, 'ERROR ' + e.stack) }

for (const [ok, what] of results) console.log(ok ? 'ok  ' : 'FAIL', what)
await B.finish(results.every(([ok]) => ok) ? 0 : 1)
