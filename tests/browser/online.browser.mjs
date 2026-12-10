// Who is online (#115) in a real Chrome. NOT YET RUN when written.
//   npm run release && TEST_DATABASES='[{"server":"mariadb","url":"mysql://root:pw@127.0.0.1:3306/x"}]' node tests/browser/online.browser.mjs
// The pill shows "N online" at the foot of the page, becomes a button once script runs, opens the list (by office, no address), closes on Escape with the
// focus back on it, sits above the phone bar on a narrow screen, and is not on the sign-in page.
import { randomUUID } from 'node:crypto'
import * as B from './lib.mjs'

const { go, js, sleep, as, send, d, person, holds } = B
const results = []
const check = (ok, what) => results.push([ok, what])
const rect = (sel) => js(`JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight } : null })())`).then((v) => JSON.parse(v))

try {
  const office = randomUUID(), mine = randomUUID() // one seat each: an office has one holder per seat
  await d.q(`insert into offices (id, name, created_at) values (?, 'Secretary', ${d.ago(0)})`, [office])
  await d.q(`insert into offices (id, name, created_at) values (?, 'Treasurer', ${d.ago(0)})`, [mine])
  const other = await person('other@example.org')
  await holds(office, other)
  await holds(mine, await person('me@example.org'))
  await d.q(`insert into presence (user_id, seen_at, appear_offline) values (?, ${d.ago(5)}, ${d.postgres ? 'false' : '0'})`, [other])
  await as('me@example.org')
  await go('/home'); await sleep(1500)
  const label = await js('document.querySelector(".presence .pill")?.innerText.trim() ?? ""')
  check(/1 online/.test(label), `the pill says 1 online (${label})`)
  check((await js('document.querySelector(".presence .pill")?.tagName')) === 'BUTTON', 'it is a button once script has run')
  const small = await rect('.presence .pill')
  check(small && small.height >= 44 && small.right <= small.vw && small.bottom <= small.vh, `a 44 px target inside the window (${JSON.stringify(small)})`)
  await js('document.querySelector(".presence .pill").click()'); await sleep(300)
  const list = await js('document.querySelector("#online-list")?.innerText ?? ""')
  check(/Secretary/.test(list) && !/@/.test(list), `the list names the office and shows no address (${list.replace(/\n/g, ' | ')})`)
  check((await js('document.querySelector(".presence .pill").getAttribute("aria-expanded")')) === 'true', 'aria-expanded is true')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300)
  check(!(await js('!!document.querySelector("#online-list")')), 'Escape closes the list')
  check(await js('document.activeElement === document.querySelector(".presence .pill")'), 'and the focus is on the pill')
  // A phone: the pill sits above the bar of the menu, never over it.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }); await sleep(800)
  const pill = await rect('.presence .pill'), bar = await rect('.side .bar')
  check(pill && bar && pill.bottom <= bar.top, `on a phone the pill is above the bar (pill bottom ${pill?.bottom}, bar top ${bar?.top})`)
  await send('Emulation.clearDeviceMetricsOverride')
  // Signed out: none on the sign-in page.
  await send('Network.clearBrowserCookies')
  await go('/sign-in'); await sleep(800)
  check(!(await js('!!document.querySelector(".presence")')), 'no pill on the sign-in page')
} catch (e) { check(false, 'ERROR ' + e.stack) }

for (const [ok, what] of results) console.log(ok ? 'ok  ' : 'FAIL', what)
await B.finish(results.every(([ok]) => ok) ? 0 : 1)
