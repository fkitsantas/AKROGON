// The members' menu and the sign-in page, in a real Chrome (#158, #161):
//  - clicking one of your own offices (Administrator, under Your offices) keeps the marker on it once its page has opened, instead of going back to Offices;
//  - someone else's office page still marks Offices, the item it is reached from;
//  - opening the sign-in page while signed in goes straight on to Home, or to the page named by next.
//   npm run release && TEST_DATABASES='[{"server":"mariadb","url":"mysql://root:pw@127.0.0.1:3306/x"}]' node tests/browser/menu-office.browser.mjs
import * as B from './lib.mjs'

const { go, js, sleep, as, where, send } = B
const results = []
const check = (ok, what) => results.push([ok, what])
const centre = async (label) => JSON.parse(await js(`JSON.stringify((() => { const e = [...document.querySelectorAll('.side .wide a')].find((x) => x.offsetParent && x.innerText.trim() === ${JSON.stringify(label)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })())`))
const current = () => js('(document.querySelector(".side .wide [aria-current]")?.innerText ?? "").trim()')
const click = async (p) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y })
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
}

try {
  await as('admin@example.org')
  await go('/home'); await sleep(800)
  const admin = await centre('Administrator')
  check(!!admin, 'Administrator is in the menu, under Your offices')
  await click(admin)
  // Sample the marker until the page has settled: it must never go back to Offices.
  const seen = []
  for (let i = 0; i < 40; i++) { seen.push(await current()); await sleep(50) }
  await sleep(1200); seen.push(await current())
  check((await where()).startsWith('/offices/'), `the Administrator page opened (${await where()})`)
  check(seen.at(-1) === 'Administrator', `the marker ends on Administrator (${seen.at(-1)})`)
  check(!seen.includes('Offices'), `the marker never went back to Offices (${[...new Set(seen)].join(' > ')})`)
  // The menu stays put (#174): the tab is named after the new page and the focus is on its heading.
  check((await js('document.title')).startsWith('Administrator'), `the tab names the new page (${await js('document.title')})`)
  check(await js('document.activeElement?.tagName === "H1" && !!document.activeElement.closest("main")'), `the focus is on the new page's heading (${await B.focus()})`)
  await send('Runtime.evaluate', { expression: 'history.back()' }); await sleep(2000)
  check((await where()) === '/home' && (await current()) === 'Home', `Back returns to Home with Home marked (${await where()}, ${await current()})`)

  // The list of offices, then another office from it: Offices stays marked, as nothing in the menu is that office.
  await go('/offices'); await sleep(500)
  const other = await js('[...document.querySelectorAll("main a[href^=\\"/offices/\\"]")].map((a) => a.getAttribute("href")).find((h) => !document.querySelector(`.side .wide a[href="${h}"]`)) ?? null')
  if (other) { await go(other); await sleep(500); check((await current()) === 'Offices', `another office's page marks Offices (${await current()})`) }
  else check(true, 'no other office to open (skipped)')

  // Signed in already: the sign-in page moves on by itself.
  await go('/sign-in'); await sleep(1500)
  check((await where()) === '/home', `the sign-in page goes on to Home when signed in (${await where()})`)
  await go('/sign-in?next=/offices'); await sleep(1500)
  check((await where()) === '/offices', `and to the page named by next (${await where()})`)
} catch (e) { check(false, 'ERROR ' + e.stack) }

for (const [ok, what] of results) console.log(ok ? 'ok  ' : 'FAIL', what)
await B.finish(results.every(([ok]) => ok) ? 0 : 1)
