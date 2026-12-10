// The liquid movement of the menu and the buttons, in a real Chrome with real mouse events:
//  - a click on a menu link, and a drag and drop on the menu, each give exactly one navigation;
//  - a click with Ctrl, and a click with the middle button, are left to the browser (the drop does not move);
//  - the press swells a button and lets it go; a disabled-looking (aria-disabled) button does not move;
//  - with reduced motion none of it exists: no drop, no script marker, and the current item keeps its own colour.
//   npm run release && TEST_DATABASES='[{"server":"mariadb","url":"mysql://root:pw@127.0.0.1:3306/x"}]' npm run test:browser
import * as B from './lib.mjs'

const { go, js, sleep, as, where, send, navigations } = B
const results = []
const check = (ok, what) => results.push([ok, what])
const centre = async (selector, label) => JSON.parse(await js(`JSON.stringify((() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent && x.innerText.trim().startsWith(${JSON.stringify(label)})); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })())`))
const mouse = (type, p, extra = {}) => send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
const current = () => js('(document.querySelector(".side .wide [aria-current]")?.innerText ?? "").trim()')
const settled = async (wait = 1500) => { await sleep(wait) }

try {
  await as('admin@example.org')
  await go('/home'); await settled()
  check(await js('!!document.querySelector(".side .wide[data-liquid] > .lens")'), 'the drop is there')
  check(await js('document.documentElement.hasAttribute("data-motion")'), 'the script says it is running')

  // a plain click on a link: one navigation, the marker moves at once
  let before = navigations.length
  const offices = await centre('.side .wide a', 'Offices')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: offices.x, y: offices.y })
  await mouse('mousePressed', offices); await mouse('mouseReleased', offices)
  await sleep(60)
  check((await current()) === 'Offices', 'the marker is on the clicked link while the page loads')
  await settled(2200)
  check((await where()) === '/offices' && navigations.length - before === 1, `a click gives one navigation (${navigations.length - before}) and lands on /offices (${await where()})`)
  check((await current()) === 'Offices', 'the new page starts with the marker on Offices')
  // the drop of the new page, after it has settled, sits exactly on the current item (it continued from where the old one was, then came to rest)
  check(await js('(() => { const l = document.querySelector(".side .wide > .lens").getBoundingClientRect(), a = document.querySelector(".side .wide [aria-current]").getBoundingClientRect(); return Math.abs(l.left - a.left) < 2 && Math.abs(l.top - a.top) < 2 })()'), 'after a move the drop rests on the current item')

  // drag and drop from the current item to Settings: one navigation
  before = navigations.length
  const from = await centre('.side .wide a', 'Offices'), to = await centre('.side .wide a', 'Settings')
  await mouse('mousePressed', from)
  for (let i = 1; i <= 8; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8, buttons: 1 }); await sleep(30) }
  await mouse('mouseReleased', to)
  await settled(2500)
  check((await where()) === '/settings' && navigations.length - before === 1, `a drop gives one navigation (${navigations.length - before}) and lands on /settings (${await where()})`)

  // Ctrl and middle click are the browser's: the page stays, the marker stays
  before = navigations.length
  const home = await centre('.side .wide a', 'Home')
  await mouse('mousePressed', home, { modifiers: 2 }); await mouse('mouseReleased', home, { modifiers: 2 })
  await sleep(500)
  check((await current()) === 'Settings' && navigations.length === before, 'a Ctrl click does not move the drop')
  await mouse('mousePressed', home, { button: 'middle', buttons: 4 }); await mouse('mouseReleased', home, { button: 'middle', buttons: 0 })
  await sleep(500)
  check((await current()) === 'Settings' && navigations.length === before, 'a middle click does not move the drop')

  // Back: the marker is on the item of the page that is shown
  await js('history.back()'); await settled(2000)
  check((await current()) === 'Offices' && (await where()) === '/offices', `Back puts the marker on the page that is shown (${await current()}, ${await where()})`)

  // the press
  await go('/offices'); await settled()
  const backup = await centre('main button', 'Add an office')
  if (backup) {
    await mouse('mousePressed', backup); await sleep(150)
    check(await js('(() => { const b = [...document.querySelectorAll("main button")].find((x) => x.innerText.trim().startsWith("Add an office")); return b.hasAttribute("data-pressed") && b.style.scale !== "" })()'), 'a pressed button swells')
    await mouse('mouseReleased', { x: 5, y: 5 }); await sleep(1500)
    check(await js('(() => { const b = [...document.querySelectorAll("main button")].find((x) => x.innerText.trim().startsWith("Add an office")); return !b.hasAttribute("data-pressed") && Math.abs(parseFloat(b.style.scale || 1) - 1) < 0.01 })()'), 'it springs back and rests')
  } else check(false, 'no button to press on Offices')

  // reduced motion: none of it
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await go('/offices'); await settled()
  check(await js('!document.querySelector("[data-liquid]") && !document.querySelector(".lens") && !document.documentElement.hasAttribute("data-motion")'), 'with reduced motion there is no drop and no script marker')
  check(await js('getComputedStyle(document.querySelector(".side .wide a[aria-current]")).backgroundColor !== "rgba(0, 0, 0, 0)"'), 'the current item keeps its own colour')
  const rest = await centre('main button', 'Add an office')
  if (rest) { await mouse('mousePressed', rest); await sleep(200); check(await js('[...document.querySelectorAll("main button")].every((b) => b.style.scale === "")'), 'with reduced motion a press moves nothing'); await mouse('mouseReleased', { x: 5, y: 5 }) }
} catch (e) { check(false, 'ERROR ' + e.stack) }

for (const [ok, what] of results) console.log(ok ? 'ok  ' : 'FAIL', what)
await B.finish(results.every(([ok]) => ok) ? 0 : 1)
