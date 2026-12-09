// After an action works the page is drawn again and the control that had the focus may be gone. The focus must not fall to the body:
// a keyboard or screen reader user would start again from the top. One case for each kind of action, in a real Chrome.
//   npm run release && TEST_DATABASES='[{"server":"mariadb","url":"mysql://root:pw@127.0.0.1:3306/x"}]' npm run test:browser
import * as B from './lib.mjs'

const { go, js, sleep, clickText, setValue, as, person, holds, officeId, seedUsual, startHandover, focus, tick, mailTo, where, d } = B
const results = []
const after = async (what, act, wait = 2500) => {
  await act()
  await sleep(wait)
  const f = await focus()
  results.push([!/^BODY|^none/.test(f), `focus after ${what}: ${f}`])
  if (process.env.BROWSER_DEBUG) console.log((await B.text()).replace(/\n+/g, ' | ').slice(0, 600))
}
const clickDialog = (label) => clickText(label, 'dialog[open] button')

try {
  await as('admin@example.org'); await seedUsual(); await go('/home')
  const secretary = await officeId('Secretary'), treasurer = await officeId('Treasurer'), almoner = await officeId('Almoner'), warden = await officeId('Senior Warden')
  const su = await person('secretary@example.org')
  await holds(secretary, su); await holds(treasurer, await person('treasurer@example.org')); await holds(almoner, await person('almoner@example.org'))
  for (const [i, title] of ['Order the wreaths', 'Send the summons for January'].entries()) {
    await d.q(`insert into office_tasks (id, office_id, title, notes, due_at, status, created_by, created_by_office, created_at, updated_at) values (?, ?, ?, null, null, 'open', ?, null, ${d.ago(100 - i)}, ${d.ago(100 - i)})`, [crypto.randomUUID(), secretary, title, su])
  }

  // done: a task is ticked on Home
  await as('secretary@example.org'); await go('/home')
  await after('a task is done', () => js('document.querySelector("button.donebtn").click()'))

  // approve: the person who started it is the Administrator, and the present holder approves
  await as('admin@example.org')
  const approving = await startHandover('Treasurer', 'new.treasurer@example.org')
  await as('treasurer@example.org'); await go('/handovers/' + approving)
  await after('approve', () => clickText('Approve the handover'))

  // refuse: the present Almoner refuses another handover, in a window
  await as('admin@example.org')
  const refusing = await startHandover('Almoner', 'new.almoner@example.org')
  await as('almoner@example.org'); await go('/handovers/' + refusing)
  await clickText('Refuse', 'button,a'); await sleep(800)
  await setValue('dialog[open] textarea', 'Not now.')
  await after('refuse', () => clickDialog('Refuse the handover'))
  results.push([/refused|Ended/i.test(await B.text()), 'the handover was really refused'])

  // cancel: the Administrator cancels one that has not finished
  await as('admin@example.org')
  const cancelling = await startHandover('Senior Warden', 'new.warden@example.org')
  await go('/handovers/' + cancelling); await clickText('Cancel this handover', 'summary'); await sleep(500)
  await after('cancel', () => js('[...document.querySelectorAll("main details[open] button")].find((b) => b.innerText.trim() === "Cancel this handover")?.click()'))

  // complete: approved by both, accepted, then the Administrator completes it now
  await as('admin@example.org'); await go('/handovers/' + approving)
  await clickText('Approve the handover'); await sleep(2500)
  await tick(); await sleep(1500)
  const link = mailTo('new.treasurer@example.org')?.links?.[0]
  if (link) {
    await as('new.treasurer@example.org'); await go(new URL(link).pathname); await clickText('Accept the office'); await sleep(3000)
    await as('admin@example.org'); await go('/handovers/' + approving)
    await clickText('Complete now'); await sleep(800)
    await after('complete', () => clickDialog('Complete the handover now'), 4000)
  } else results.push([false, 'the invitation mail did not arrive, so complete was not tried'])

  // assign: a person is put into a vacant office, in a window
  await as('admin@example.org'); await go('/offices/' + warden)
  await clickText('Assign a person', 'button,a'); await sleep(800)
  await setValue('dialog[open] [name=email]', 'warden@example.org')
  await after('assign', () => clickDialog('Assign'))
  results.push([(await where()).startsWith('/offices/'), 'still on the office page after assigning'])
} catch (e) { results.push([false, 'ERROR ' + e.stack]) }

for (const [ok, what] of results) console.log(ok ? 'ok  ' : 'FAIL', what)
await B.finish(results.every(([ok]) => ok) ? 0 : 1)
