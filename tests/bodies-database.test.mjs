// Bodies (issue 93, step 1.8) on a real database: a lodge and a chapter in one installation, the services with the real guards and real sessions, in worker processes
// (tests/support/transfers-worker.mjs), no screens. Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy
// work was taken): if a test fails, read the first failure (it carries the answer of the service and the worker's log) before judging the code or the test.
//
// What it holds to: a person who holds an office in one body can do nothing to the other body's records, through ANY exported function; the Administrator office belongs to
// the whole installation, so one body's officers alone cannot change it once both are open; the same name may be used in both bodies; a handover of the chapter is never sent
// to the lodge's Master; history is kept apart. Every exported function of the services has a case, or is named below as not reachable by a caller, with the reason: a new
// one fails the first test until it is given one of the two.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('bodies tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const BODY_PERMISSIONS = ['offices.view', 'offices.manage', 'transfers.manage', 'settings.view', 'settings.edit', 'audit.view', 'tasks.manage']
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const TABLES = ['offices', 'office_permissions', 'office_assignments', 'office_transfers', 'transfer_groups', 'transfer_approvals', 'handover_items', 'office_tasks', 'audit_entries', 'notices', 'jobs', 'lodge_settings', 'installation_settings', 'invitations']
const SETTINGS = { lodgeName: 'Changed', lodgeNumber: '9', jurisdiction: 'Changed', financialYearStartMonth: '1', financialYearStartDay: '1' }
const SHARED = { currency: 'GBP', timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB' }

// Exported functions that no caller can reach to act on a record, and why. Everything else exported by the services has a case in `cases`.
const NOT_BY_A_CALLER = {
  'a helper inside a service\'s own transaction or its own guard': ['applySubmit', 'cancelLocked', 'change', 'expireInvitations', 'holdersOf', 'incomingUser', 'insertTransfer', 'lockGroup', 'lockOffice', 'lockTransfer', 'managersOf', 'mayNow', 'mayOrNotFound', 'nameOf', 'notify', 'officeOfTransfer', 'outgoingUser', 'queueInvite', 'scopeOfGroup', 'scopeOfOfficeValue', 'scopeOfTransfer', 'transferEntry', 'validateStart', 'completeTransfers', 'holdsAll', 'seatPermissions', 'audited', 'changed', 'record', 'heldHere', 'holdings', 'forbidden', 'personActor', 'recoveryActor', 'pilotMayAdminister', 'pilotPermitted', 'requirePilot', 'requireSession'],
  'the person\'s own invitation or notices, by the secret link or by the person': ['acceptInvitation', 'declineInvitation', 'invitationFor', 'myInvitations', 'addNotice', 'addNotices', 'markAllRead', 'markNoticeRead', 'noticesFor', 'unreadCount', 'sendNow'],
  'the schedule: no person, and each record is looked at in its own body inside': ['findDue', 'transfersDue'],
  'public: the name, the zone and the look are on every page, and the shared settings need no permission': ['currentLook', 'lodgeNameForMail', 'sharedSettings', 'lodgeZone', 'bodyName', 'lodgeName'],
  'display only: they say what to show, and no service uses them': ['allowedAnywhere', 'personMayAnywhere', 'officesHeld', 'bodiesOf', 'visibleBodies', 'shellView'],
}

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`bodies on ${where}`, { concurrency: 1 }, () => {
    let w, A, lodge, chapter, master, LM, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      A = await w.administrator()
      lodge = await records('lodge')
      chapter = await records('chapter')
      master = await w.office('Worshipful Master', { permissions: ['transfers.manage'] })
      LM = await w.holder(master)
    })
    after(async () => { await w?.close() })

    // Everything one body has: an officer who holds a full set, a handover in each state, an Installation, a checklist item and a task.
    async function records(body) {
      const office = await w.office(`${body} Officer`, { body, permissions: BODY_PERMISSIONS })
      const P = await w.holder(office)
      const handover = async (status, { held = false, approvals = [] } = {}) => {
        const target = await w.office(`${body} Seat ${++n}`, { body })
        const outgoing = await w.holder(target)
        return { target, id: await w.seed({ office: target, outgoing, incoming: await w.person(), createdBy: P.userId, status, held, approvals }) }
      }
      const draft = await handover('draft'), open = await handover('awaiting_approval'), held = await handover('accepted', { held: true }), invited = await handover('invited'), accepted = await handover('accepted')
      const item = randomUUID(), task = randomUUID()
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [item, draft.id, 'Keys', true])
      await w.d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, 'A task', 'open', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [task, office, P.userId])
      return { body, office, P, target: draft.target, assignment: P.assignment, draft: draft.id, open: open.id, held: held.id, invited: invited.id, accepted: accepted.id, item, task, group: await w.group(`${body} night`, P.userId, { body }) }
    }
    const counts = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await w.count(t)])))
    // 'FORBIDDEN' for anything that says no without an error: a false, a null for a person who may not see.
    const outcome = async (session, name, ...args) => {
      const answer = await w.call(0, session, name, ...args)
      if (!answer.ok) return answer.error.code ?? answer.error.message
      return answer.result === false || (answer.result === null && name === 'officeAdmin') ? 'FORBIDDEN' : 'OK'
    }

    // One call of every exported service function, as a person of `mine` makes it, about the records of `theirs`.
    const cases = (theirs) => {
      const email = w.email(), other = theirs.body, input = { name: `Cross ${++n}` }
      return [
        ['listOffices', other], ['createOffice', other, input], ['editOffice', theirs.office, input], ['setSeats', theirs.office, 2], ['moveOffice', theirs.office, 'up'], ['archiveOffice', theirs.target],
        ['setPermissions', theirs.office, 'holder', ['settings.edit']], ['assignPerson', theirs.office, email, 'holder', 1], ['endAssignment', theirs.assignment], ['getOffice', theirs.office],
        ['startTransfer', { officeId: theirs.target, email }], ['editDraft', theirs.draft, { email }], ['submitTransfer', theirs.draft], ['cancelTransfer', theirs.open], ['continueHeld', theirs.held],
        ['resendInvitation', theirs.invited], ['completeNow', theirs.accepted], ['transferView', theirs.draft], ['listTransfers', other], ['manager', other],
        ['createInstallation', other, input], ['addToInstallation', theirs.group, { transferId: theirs.draft }], ['addToInstallation', theirs.group, { officeId: theirs.target, email }],
        ['submitInstallation', theirs.group], ['cancelInstallation', theirs.group], ['completeInstallation', theirs.group], ['installationView', theirs.group],
        ['startChoices', other], ['draftPlan', theirs.draft], ['approve', theirs.open, theirs.office], ['refuseApproval', theirs.open, theirs.office, 'no'], ['replaceHolderApproval', theirs.open, 'cannot act'],
        ['tickItem', theirs.item, true], ['acceptHandoverRisk', theirs.item, 'we accept'],
        ['listTasks', theirs.office], ['addTask', theirs.office, { title: 'x' }], ['completeTask', theirs.office, theirs.task], ['reopenTask', theirs.office, theirs.task], ['editTask', theirs.office, theirs.task, { title: 'y', version: 'x' }],
        ['workspace', theirs.office], ['officeAdmin', theirs.office, true],
        ['historyPage', other, {}], ['recentEntries', other], ['getSettings', other], ['saveSettings', other, SETTINGS, 1], ['getShared', other], ['saveShared', other, SHARED, 0], ['saveLook', 'original'],
        ['requirePermission', 'settings.edit', other], ['requireForRecord', 'offices.manage', other], ['requirePermissionIn', 'tasks.manage', theirs.office], ['requireHolder', theirs.office],
        ['personMay', 'settings.edit', other], ['allowed', 'settings.edit', other],
      ]
    }

    test('every exported service function has a case below, or is named as one that no caller can reach, with the reason', async () => {
      const exported = Object.values(await w.ok(null, 'exports')).flat()
      const cased = new Set(cases(lodge).map(([name]) => name)), named = new Set(Object.values(NOT_BY_A_CALLER).flat())
      assert.deepEqual([...cased].filter((name) => named.has(name)), [], 'in both')
      assert.deepEqual(exported.filter((name) => !cased.has(name) && !named.has(name)), [], 'an exported function with no case: give it one in `cases`, or say in NOT_BY_A_CALLER why no caller can reach it')
      assert.deepEqual([...cased, ...named].filter((name) => !exported.includes(name)), [], 'a name that is no longer exported')
    })

    test('every exported service function refuses the other body\'s office and records, in both directions and for nobody signed in, and writes nothing', async () => {
      const before_ = await counts()
      for (const [mine, theirs] of [[lodge, chapter], [chapter, lodge], [null, lodge], [null, chapter]]) {
        for (const [name, ...args] of cases(theirs)) {
          const answer = await outcome(mine?.P.session ?? null, name, ...args)
          assert.ok(REFUSED.includes(answer), `${name} for ${mine?.body ?? 'nobody'} about ${theirs.body}: ${answer}`)
        }
      }
      assert.deepEqual(await counts(), before_, 'nothing was written')
    })

    test('a person is refused another body\'s record in the words of a record that does not exist, so nothing is learnt about it', async () => {
      assert.equal(await outcome(lodge.P.session, 'getOffice', chapter.office), await outcome(lodge.P.session, 'getOffice', randomUUID()))
      assert.equal(await outcome(lodge.P.session, 'transferView', chapter.draft), await outcome(lodge.P.session, 'transferView', randomUUID()))
      assert.equal(await outcome(lodge.P.session, 'cancelTransfer', chapter.open), 'NOT_FOUND')
      assert.equal(await outcome(lodge.P.session, 'cancelTransfer', randomUUID()), 'NOT_FOUND')
      assert.equal(await outcome(null, 'cancelTransfer', randomUUID()), 'FORBIDDEN', 'a stranger is refused whether the record exists or not')
    })

    test('a person is not refused their own body: the same calls work for the lodge on the lodge and for the chapter on the chapter', async () => {
      for (const r of [lodge, chapter]) {
        const s = r.P.session
        assert.equal((await w.ok(s, 'listOffices', r.body)).length > 0, true)
        assert.equal((await w.ok(s, 'getOffice', r.office)).office.id, r.office)
        assert.equal((await w.ok(s, 'getSettings', r.body)).version, 1)
        assert.equal((await w.ok(s, 'startChoices', r.body)).choices.length > 0, true)
        assert.equal((await w.ok(s, 'workspace', r.office)).office.id, r.office)
        assert.ok(Array.isArray((await w.ok(s, 'listTransfers', r.body))))
        assert.ok(Array.isArray((await w.ok(s, 'listTasks', r.office))))
        assert.ok((await w.ok(s, 'transferView', r.draft)).id === r.draft)
        assert.ok((await w.ok(s, 'startTransfer', { officeId: await w.office(`${r.body} Free ${++n}`, { body: r.body }), email: w.email() })).id)
      }
    })

    test('a lodge holder cannot grant a permission on a chapter office, even one held in the lodge, and a person of both grants only what they hold in that body', async () => {
      const lodgeSeat = await w.office('Dual lodge', { permissions: ['offices.manage', 'settings.edit'] }), chapterSeat = await w.office('Dual chapter', { body: 'chapter', permissions: ['offices.manage'] })
      const userId = await w.user(), steward = await w.office('Chapter Steward', { body: 'chapter' })
      await w.assign(lodgeSeat, userId); await w.assign(chapterSeat, userId)
      const session = await w.session(userId)
      assert.equal(await w.refused(session, 'setPermissions', steward, 'holder', ['settings.edit']), 'NOT_GRANTABLE', 'settings.edit is held in the lodge only')
      assert.equal(await w.ok(session, 'setPermissions', steward, 'holder', ['offices.manage']), 'saved')
      assert.equal(await w.refused(lodge.P.session, 'setPermissions', steward, 'holder', ['offices.manage']), 'NOT_FOUND')
    })

    test('the same name is accepted in the two bodies and refused twice in one, and Administrator is nobody\'s to take', async () => {
      assert.ok((await w.ok(A.session, 'createOffice', 'lodge', { name: 'Treasurer' })).id)
      assert.ok((await w.ok(A.session, 'createOffice', 'chapter', { name: 'Treasurer' })).id)
      for (const body of ['lodge', 'chapter']) {
        assert.equal(await w.refused(A.session, 'createOffice', body, { name: 'treasurer' }), 'NAME_TAKEN')
        assert.equal(await w.refused(A.session, 'createOffice', body, { name: 'Administrator' }), 'NAME_TAKEN')
      }
      const renamed = (await w.ok(A.session, 'createOffice', 'chapter', { name: 'Almoner' })).id
      assert.equal(await w.refused(A.session, 'editOffice', renamed, { name: 'Administrator' }), 'NAME_TAKEN')
      assert.equal(await w.ok(A.session, 'editOffice', renamed, { name: 'Worshipful Master' }), 'saved', 'a name of the lodge\'s is free in the chapter')
    })

    test('a chapter handover never asks the lodge\'s Master, and a lodge handover does', async () => {
      const approvalsOf = async (id) => {
        const policy = (await w.d.q('select policy from office_transfers where id = ?', [id]))[0].policy
        return (typeof policy === 'string' ? JSON.parse(policy) : policy).approvals.map((a) => a.officeId).sort()
      }
      const seatOf = async (body) => { const office = await w.office(`${body} Policy ${++n}`, { body }); await w.holder(office); return office }
      const cTarget = await seatOf('chapter'), lTarget = await seatOf('lodge')
      const c = await w.ok(chapter.P.session, 'startTransfer', { officeId: cTarget, email: w.email() })
      const l = await w.ok(lodge.P.session, 'startTransfer', { officeId: lTarget, email: w.email() })
      assert.deepEqual(await approvalsOf(c.id), [ADMIN_OFFICE, cTarget].sort(), 'the holder, and the Administrator office when the chapter has no head')
      assert.deepEqual(await approvalsOf(l.id), [master, lTarget].sort())
      // And the Master cannot decide for a chapter handover that somehow names the Master's office.
      const forged = await w.seed({ office: await seatOf('chapter'), outgoing: null, incoming: await w.person(), createdBy: chapter.P.userId, status: 'awaiting_approval' })
      await w.d.q('insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ?)', [randomUUID(), forged, master, false])
      assert.ok(REFUSED.includes(await w.refused(LM.session, 'approve', forged, master)))
      assert.equal(await w.count('transfer_approvals where transfer_id = ? and decision is not null', [forged]), 0)
    })

    test('the Administrator office is the whole installation\'s: the officers of one body alone cannot change it, its deputies\' permissions, its seats or its handover; the Administrator can', async () => {
      const email = w.email(), N = await w.person()
      const draft = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: N, createdBy: A.userId, status: 'draft', approvals: [] })
      const attempts = [
        ['setPermissions', ADMIN_OFFICE, 'deputy', ['settings.view']], ['assignPerson', ADMIN_OFFICE, email, 'deputy', 1], ['endAssignment', A.assignment], ['editOffice', ADMIN_OFFICE, { name: 'Administrator', description: 'x' }],
        ['setSeats', ADMIN_OFFICE, 2], ['getOffice', ADMIN_OFFICE], ['workspace', ADMIN_OFFICE],
        ['startTransfer', { officeId: ADMIN_OFFICE, email }], ['editDraft', draft, { email }], ['submitTransfer', draft], ['continueHeld', draft], ['resendInvitation', draft], ['completeNow', draft], ['cancelTransfer', draft],
        ['transferView', draft], ['draftPlan', draft], ['addToInstallation', lodge.group, { transferId: draft }],
      ]
      const before_ = await counts()
      for (const who of [lodge, chapter]) {
        for (const [name, ...args] of attempts) assert.ok(REFUSED.includes(await outcome(who.P.session, name, ...args)), `${name} by the ${who.body} alone, with both open`)
      }
      assert.deepEqual(await counts(), before_, 'nothing was written')
      assert.equal(await w.ok(A.session, 'setPermissions', ADMIN_OFFICE, 'deputy', ['settings.view']), 'saved')
      assert.equal(await w.ok(A.session, 'cancelTransfer', draft), 'cancelled')
      // With only the lodge, today's behaviour: the lodge's own officer, who holds what the seat grants, may.
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try {
        assert.equal(await w.ok(lodge.P.session, 'setPermissions', ADMIN_OFFICE, 'deputy', ['settings.view', 'tasks.manage']), 'saved')
        assert.equal(await w.refused(chapter.P.session, 'getOffice', ADMIN_OFFICE), 'FORBIDDEN', 'a closed body counts for nothing')
      } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('an Installation that holds the Administrator\'s handover is acted on only by a person who may act in every member\'s scope', async () => {
      const group = await w.group('Mixed night', A.userId, { body: 'lodge' })
      const member = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: await w.person(), createdBy: A.userId, status: 'draft', group })
      const before_ = await counts()
      for (const who of [lodge, chapter]) {
        for (const name of ['submitInstallation', 'cancelInstallation', 'completeInstallation']) {
          assert.ok(REFUSED.includes(await outcome(who.P.session, name, group)), `${name} by the ${who.body} alone`)
        }
      }
      assert.deepEqual(await counts(), before_, 'nothing was written')
      assert.equal(await w.status(member), 'draft')
      assert.equal((await w.ok(A.session, 'cancelInstallation', group)).cancelled, 1, 'the Administrator may')
      // With only the lodge open, today\'s behaviour: the lodge\'s manager may.
      const again = await w.group('Lodge only', lodge.P.userId, { body: 'lodge' })
      await w.seed({ office: ADMIN_OFFICE, outgoing: null, incoming: await w.person(), createdBy: lodge.P.userId, status: 'draft', group: again })
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try { assert.equal((await w.ok(lodge.P.session, 'cancelInstallation', again)).cancelled, 1) } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('the lists show the Administrator office, its holders and its handovers only to a person who holds the permission in the whole installation', async () => {
      const draft = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: await w.person(), createdBy: A.userId, status: 'draft' })
      const offices = async (s, body) => (await w.ok(s, 'listOffices', body)).map((o) => o.id)
      const transfers = async (s, body) => (await w.ok(s, 'listTransfers', body)).map((t) => t.id)
      const choices = async (s, body) => (await w.ok(s, 'startChoices', body)).choices.map((c) => c.officeId)
      for (const who of [lodge, chapter]) {
        assert.ok(!(await offices(who.P.session, who.body)).includes(ADMIN_OFFICE), `${who.body}: offices`)
        assert.ok(!(await transfers(who.P.session, who.body)).includes(draft), `${who.body}: handovers, drafts included`)
        assert.ok(!(await choices(who.P.session, who.body)).includes(ADMIN_OFFICE), `${who.body}: choices`)
      }
      assert.ok((await offices(A.session, 'lodge')).includes(ADMIN_OFFICE))
      assert.ok((await transfers(A.session, 'chapter')).includes(draft))
      assert.ok((await choices(A.session, 'lodge')).includes(ADMIN_OFFICE))
      // The history of the Administrator office is the same: not in one body\'s history, while both are open.
      await w.ok(A.session, 'setPermissions', ADMIN_OFFICE, 'deputy', ['settings.view', 'tasks.manage'])
      const seen = async (s, body) => (await w.ok(s, 'historyPage', body, {}, 200)).entries.map((e) => e.recordId)
      assert.ok(!(await seen(lodge.P.session, 'lodge')).includes(ADMIN_OFFICE))
      assert.ok((await seen(A.session, 'lodge')).includes(ADMIN_OFFICE))
      // With only the lodge open the lodge\'s officer sees it all, as today.
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try {
        assert.ok((await offices(lodge.P.session, 'lodge')).includes(ADMIN_OFFICE))
        assert.ok((await transfers(lodge.P.session, 'lodge')).includes(draft))
      } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('the time zone, currency, date format and language are saved once for the installation, and only by a person who holds settings.edit in every open body', async () => {
      const rows = async () => [await w.count('lodge_settings'), await w.count('installation_settings'), await w.count('audit_entries')]
      const current = async (body) => (await w.ok(A.session, 'getShared', body)).version
      await w.d.q('delete from installation_settings')
      const before_ = await rows()
      assert.equal(await w.refused(lodge.P.session, 'saveShared', 'lodge', { ...SHARED, timezone: 'Asia/Tokyo', currency: 'JPY' }, 0), 'FORBIDDEN', 'a lodge officer alone cannot change what the chapter also sees')
      assert.equal(await w.refused(chapter.P.session, 'saveShared', 'chapter', { ...SHARED, timezone: 'Asia/Tokyo', currency: 'JPY' }, 0), 'FORBIDDEN')
      assert.deepEqual(await rows(), before_, 'nothing is written')
      const lodgeBefore = (await w.d.q('select * from lodge_settings where slot = 1'))[0]
      const saved = await w.ok(A.session, 'saveShared', 'lodge', { ...SHARED, timezone: 'Asia/Tokyo', currency: 'JPY' }, await current('lodge'))
      assert.equal(saved.status, 'saved')
      const installation = (await w.d.q('select timezone, currency, date_format, language, version from installation_settings'))[0]
      assert.deepEqual([installation.timezone, installation.currency, Number(installation.version)], ['Asia/Tokyo', 'JPY', 1])
      assert.deepEqual((await w.d.q('select * from lodge_settings where slot = 1'))[0], lodgeBefore, 'the lodge\'s own row is the same')
      assert.equal((await w.ok(null, 'sharedSettings')).timezone, 'Asia/Tokyo')
      assert.equal((await w.ok(chapter.P.session, 'getShared', 'chapter')).values.timezone, 'Asia/Tokyo', 'the chapter shows the installation\'s')
      assert.equal((await w.ok(lodge.P.session, 'getShared', 'lodge')).values.currency, 'JPY')
      await w.d.q('select 1'); await assert.rejects(w.d.q('select timezone from lodge_settings'), 'the old column is gone: nothing keeps a second copy')
      const entry = (await w.d.q("select body, subject_office_id from audit_entries where action = 'lodge.shared.update'"))[0]
      assert.deepEqual([entry.body, entry.subject_office_id], [null, null], 'the entry belongs to no body')
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try { assert.equal((await w.ok(lodge.P.session, 'saveShared', 'lodge', { ...SHARED, timezone: 'Europe/London', currency: 'GBP' }, await current('lodge'))).status, 'saved', 'with only the lodge open, today\'s behaviour') } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('saving a body\'s own details leaves the shared ones, and a name saved for the chapter never changes the lodge\'s', async () => {
      const shared = (await w.d.q('select * from installation_settings'))[0], lodgeRow = (await w.d.q('select lodge_name from lodge_settings where slot = 1'))[0]
      const version = (await w.ok(chapter.P.session, 'getSettings', 'chapter')).version
      assert.equal((await w.ok(chapter.P.session, 'saveSettings', 'chapter', { ...SETTINGS, lodgeName: 'The Chapter Of Hope' }, version)).status, 'saved')
      assert.deepEqual((await w.d.q('select * from installation_settings'))[0], shared)
      assert.equal((await w.d.q('select lodge_name from lodge_settings where slot = 1'))[0].lodge_name, lodgeRow.lodge_name)
      assert.equal((await w.d.q('select lodge_name from lodge_settings where slot = 2'))[0].lodge_name, 'The Chapter Of Hope')
      assert.equal((await w.d.q("select body from audit_entries where action = 'lodge.settings.update' order by created_at desc, id desc limit 1"))[0].body, 'chapter')
    })

    test('two people saving the shared settings at once: one wins, the other is told, and the name and the join style are kept', async () => {
      const { version } = await w.ok(A.session, 'getShared', 'lodge')
      const answers = await Promise.all([{ joinStyle: 'line', sharedName: 'Both one' }, { joinStyle: 'soft', sharedName: 'Both two' }].map((c) => w.ok(A.session, 'saveShared', 'lodge', { ...SHARED, ...c }, version)))
      assert.deepEqual(answers.map((x) => x.status).sort(), ['saved', 'stale'])
      const winner = answers.find((x) => x.status === 'saved').values
      const row = (await w.d.q('select shared_name, join_style, version from installation_settings'))[0]
      assert.deepEqual([row.shared_name, row.join_style, Number(row.version)], [winner.sharedName, winner.joinStyle, version + 1])
      assert.equal((await w.ok(null, 'sharedSettings')).joinStyle, winner.joinStyle)
      assert.equal((await w.ok(A.session, 'saveShared', 'lodge', { currency: 'GBP', timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB' }, version + 1)).values.joinStyle, winner.joinStyle, 'a form that does not offer them keeps what is saved')
    })

    test('a lodge that never saved its settings is open when only the chapter has a row; a closed lodge is closed', async () => {
      await w.d.q('delete from lodge_settings where slot = 1')
      try {
        assert.equal(await w.refused(lodge.P.session, 'requirePermission', 'settings.view', 'lodge'), 'OK', 'no row for the lodge: it is open')
        assert.equal(await w.refused(chapter.P.session, 'requirePermission', 'settings.view', 'chapter'), 'OK')
        await w.openBodies(1)
        await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 1`)
        assert.equal(await w.refused(lodge.P.session, 'requirePermission', 'settings.view', 'lodge'), 'FORBIDDEN', 'its row says closed')
        assert.equal(await w.refused(chapter.P.session, 'requirePermission', 'settings.view', 'chapter'), 'OK')
        await w.d.q('update lodge_settings set closed_at = null where slot = 1')
      } finally {
        await w.d.q('update lodge_settings set closed_at = null')
        if (!(await w.count('lodge_settings where slot = 1'))) await w.openBodies(1)
      }
    })

    test('a closed body gives no right at all: the host\'s permissions, the seat\'s tasks and holding, the decision on an approval, and the completion of a handover; the Administrator\'s seat still works', async () => {
      const host = await w.holder(await w.office('Closing host', { body: 'chapter', permissions: ['backups.manage', 'tasks.manage'] }))
      const hostOffice = (await w.d.q('select office_id from office_assignments where id = ?', [host.assignment]))[0].office_id
      assert.equal(await w.refused(host.session, 'requirePermission', 'backups.manage'), 'OK')
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try {
        assert.equal(await w.refused(host.session, 'requirePermission', 'backups.manage'), 'FORBIDDEN', 'a host permission from a seat of a closed body')
        assert.equal(await w.refused(host.session, 'requirePermissionIn', 'tasks.manage', hostOffice), 'FORBIDDEN')
        assert.equal(await w.refused(host.session, 'requireHolder', hostOffice), 'FORBIDDEN', 'the seat is not held for any purpose')
        assert.equal(await w.refused(A.session, 'requirePermission', 'backups.manage'), 'OK', 'the Administrator\'s seat always counts for the host\'s permissions')
        assert.ok(REFUSED.includes(await w.refused(chapter.P.session, 'approve', chapter.open, chapter.target)), 'approval')
        assert.ok(REFUSED.includes(await w.refused(chapter.P.session, 'completeNow', chapter.accepted)), 'completion by a person')
        assert.equal(await w.status(chapter.accepted), 'accepted', 'nothing was completed')
      } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('the members of an Installation that are the Administrator office\'s are left out for a person who may not manage them as the whole installation\'s', async () => {
      const group = await w.group('View night', A.userId, { body: 'lodge' })
      const admin = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: await w.person(), createdBy: A.userId, status: 'draft', group, seat: 7 })
      const own = await w.seed({ office: lodge.target, outgoing: null, incoming: await w.person(), createdBy: A.userId, status: 'draft', group, seat: 8 })
      const ids = async (s) => (await w.ok(s, 'installationView', group)).members.map((m) => m.id)
      assert.deepEqual((await ids(lodge.P.session)).sort(), [own], 'no member of the Administrator office, and no address of it')
      assert.deepEqual((await ids(A.session)).sort(), [admin, own].sort())
      const address = (await w.d.q('select incoming_email from office_transfers where id = ?', [admin]))[0].incoming_email
      assert.ok(!JSON.stringify(await w.ok(lodge.P.session, 'installationView', group)).includes(address), 'the address is not in the page')
    })

    test('the settings of a body are refused to a person who has just lost the office, and nothing is written', async () => {
      const gone = await w.holder(await w.office('Gone settings', { body: 'chapter', permissions: ['settings.view', 'settings.edit'] }))
      await w.d.q('update office_assignments set active_marker = null, ended_at = ' + w.d.ago(0) + ' where id = ?', [gone.assignment])
      const before_ = await counts()
      assert.equal(await w.refused(gone.session, 'saveSettings', 'chapter', { ...SETTINGS, lodgeName: 'Late' }, 1), 'FORBIDDEN')
      assert.deepEqual(await counts(), before_)
    })

    test('a settings save that waits for the office is refused when the person loses it meanwhile, and nothing is written', async () => {
      const gone = await w.holder(await w.office('Racing settings', { body: 'chapter', permissions: ['settings.view', 'settings.edit'] }))
      const before_ = await counts()
      const answers = await w.holding('select id from office_assignments where id = ? for update', [gone.assignment], async (started, run) => {
        started.push(w.refused(gone.session, 'saveSettings', 'chapter', { ...SETTINGS, lodgeName: 'Raced' }, 1)) // passes the first, plain read, then waits for the locked one
        await w.waitFor(1)
        await run(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where id = ?`, [gone.assignment])
      })
      assert.deepEqual(answers, ['FORBIDDEN'])
      assert.deepEqual(await counts(), before_)
    })

    test('an id of the other body is answered as an id that does not exist: an Installation, a handover started into one, an item, an approval', async () => {
      const gone = randomUUID()
      const same = async (session, name, theirs, ...rest) => {
        const real = await w.refused(session, name, theirs, ...rest), none = await w.refused(session, name, gone, ...rest)
        assert.equal(real, none, `${name}: the other body's id and a missing one differ`)
        assert.equal(real, 'NOT_FOUND', name)
      }
      const draft = await w.seed({ office: lodge.target, outgoing: null, incoming: await w.person(), createdBy: lodge.P.userId, status: 'draft', seat: 9 })
      await same(lodge.P.session, 'addToInstallation', chapter.group, { transferId: draft })
      await same(lodge.P.session, 'tickItem', chapter.item, true)
      const start = (group) => ({ officeId: lodge.target, email: w.email(), groupId: group })
      assert.equal(await w.refused(lodge.P.session, 'startTransfer', start(chapter.group)), await w.refused(lodge.P.session, 'startTransfer', start(gone)))
      assert.equal(await w.refused(LM.session, 'approve', chapter.open, master), 'NOT_FOUND', 'the lodge\'s Master and a chapter\'s handover')
      assert.equal(await w.refused(LM.session, 'approve', gone, master), 'NOT_FOUND')
    })

    test('a permission of the whole installation works from any body, a permission of a body does not cross, and a closed body gives nothing', async () => {
      const host = await w.holder(await w.office('Chapter host', { body: 'chapter', permissions: ['backups.manage'] }))
      assert.equal(await w.refused(host.session, 'requirePermission', 'backups.manage'), 'OK')
      assert.equal(await w.refused(lodge.P.session, 'requirePermission', 'settings.edit', 'lodge'), 'OK')
      assert.equal(await w.refused(lodge.P.session, 'requirePermission', 'settings.edit', 'chapter'), 'FORBIDDEN')
      assert.equal(await w.refused(A.session, 'requirePermission', 'settings.view', 'chapter'), 'OK')
      assert.equal(await w.refused(lodge.P.session, 'saveLook', 'original'), 'FORBIDDEN', 'the look is the whole installation\'s: the lodge\'s officer alone cannot change it while the chapter is open')
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      try {
        assert.equal(await w.refused(A.session, 'requirePermission', 'settings.view', 'chapter'), 'FORBIDDEN')
        assert.equal(await w.refused(A.session, 'requirePermission', 'settings.view', 'lodge'), 'OK')
        assert.equal(await w.refused(host.session, 'requirePermission', 'backups.manage'), 'FORBIDDEN', 'a closed body gives no right, not even a host permission')
        assert.equal(await w.ok(lodge.P.session, 'saveLook', 'original'), 'saved')
        assert.equal(await w.ok(lodge.P.session, 'saveLook', 'full'), 'saved')
      } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    test('the history of a body shows its own entries; entries with no body are shown to the lodge and the Administrator, never to the chapter', async () => {
      const l = (await w.ok(lodge.P.session, 'createOffice', 'lodge', { name: 'History L' })).id, c = (await w.ok(chapter.P.session, 'createOffice', 'chapter', { name: 'History C' })).id
      await w.d.q(`insert into audit_entries (id, actor_kind, actor_name, action, record_type, record_id, result, created_at) values (?, 'person', 'x', 'backup.created', 'backup', 'marker-null', 'success', ${w.d.ago(0)})`, [randomUUID()])
      const ids = async (session, body) => (await w.ok(session, 'historyPage', body, {}, 200)).entries.map((e) => e.recordId)
      const mine = await ids(lodge.P.session, 'lodge'), theirs = await ids(chapter.P.session, 'chapter')
      assert.ok(mine.includes(l) && mine.includes('marker-null') && !mine.includes(c))
      assert.ok(theirs.includes(c) && !theirs.includes(l) && !theirs.includes('marker-null'))
      assert.ok((await ids(A.session, 'lodge')).includes(l) && (await ids(A.session, 'chapter')).includes(c))
      assert.ok((await w.ok(lodge.P.session, 'recentEntries', 'lodge')).every((e) => e.recordId !== c))
      assert.equal(await w.refused(lodge.P.session, 'historyPage', 'chapter', {}), 'FORBIDDEN')
    })

    test('the shared settings come from the installation\'s row, field by field, then from the defaults, and a chapter alone still has a time zone', async () => {
      const shared = () => w.ok(null, 'sharedSettings')
      await w.d.q('delete from installation_settings') // an earlier test saved shared values or the look
      assert.deepEqual([(await shared()).timezone, (await shared()).currency, (await shared()).joinStyle], ['Europe/London', 'GBP', 'soft'])
      await w.d.q(`insert into installation_settings (slot, look, timezone, updated_at) values (1, 'full', 'Africa/Cairo', ${w.d.ago(0)})`)
      assert.deepEqual([(await shared()).timezone, (await shared()).currency], ['Africa/Cairo', 'GBP'], 'a field that is empty there is the default')
      await w.d.q('delete from lodge_settings where slot = 1')
      assert.deepEqual([(await shared()).timezone, (await shared()).currency], ['Africa/Cairo', 'GBP'], 'a chapter alone: no lodge row, and still a zone and a currency')
      await w.d.q('delete from installation_settings')
      assert.equal((await shared()).timezone, 'Europe/London')
      await w.openBodies(1)
    })

    // What each person is shown: the menu the shell draws, from the real seats, through a real session (src/modules/offices/shell.ts).
    test('a seat in one body shows only that body\'s menu, a person in both sees both sections joined, and the Administrator sees every open body', async () => {
      const view = (session) => w.ok(session, 'shellView')
      const sections = (v) => v.menu.groups.map((g) => g.name)
      const links = (v, name) => v.menu.groups.find((g) => g.name === name)?.links.map((l) => l.href) ?? []
      const full = ['offices.view', 'settings.view', 'audit.view']
      const L = await w.holder(await w.office(`Menu lodge ${++n}`, { permissions: full })), C = await w.holder(await w.office(`Menu chapter ${++n}`, { body: 'chapter', permissions: full }))
      const lv = await view(L.session), cv = await view(C.session)
      assert.deepEqual([sections(lv), lv.bodies, lv.who], [[null, 'Lodge', 'You'], ['lodge'], 'lodge'])
      assert.deepEqual(links(lv, 'Lodge'), ['/settings', '/offices', '/handovers', '/audit'], 'the lodge\'s addresses are the ones it always had')
      assert.deepEqual([sections(cv), cv.bodies, cv.who], [[null, 'Chapter', 'You'], ['chapter'], 'chapter'])
      assert.deepEqual(links(cv, 'Chapter'), ['/settings?body=chapter', '/offices?body=chapter', '/handovers?body=chapter', '/audit?body=chapter'])
      const userId = await w.user(), lodgeSeat = await w.office(`Both lodge ${++n}`, { permissions: ['settings.view'] }), chapterSeat = await w.office(`Both chapter ${++n}`, { body: 'chapter', permissions: ['audit.view'] })
      await w.assign(lodgeSeat, userId); const ended = await w.assign(chapterSeat, userId)
      const both = await view(await w.session(userId))
      assert.deepEqual([sections(both), both.bodies, both.who], [[null, 'Lodge', 'Chapter', 'You'], ['lodge', 'chapter'], 'both'])
      assert.deepEqual([links(both, 'Lodge'), links(both, 'Chapter')], [['/settings', '/handovers'], ['/handovers?body=chapter', '/audit?body=chapter']], 'each body gets the links its own seat allows, and the lodge\'s settings right gives nothing in the chapter')
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where id = ?`, [ended])
      const rest = await view(await w.session(userId))
      assert.deepEqual([rest.bodies, rest.who, sections(rest)], [['lodge'], 'lodge', [null, 'Lodge', 'You']], 'an ended seat is ignored')
      const admin = await view(A.session)
      assert.deepEqual([admin.bodies, admin.who, sections(admin)], [['lodge', 'chapter'], 'both', [null, 'Lodge', 'Chapter', 'Your offices', 'Akrogon', 'You']], 'the Administrator office counts for no body, and the Administrator sees every open body')
      assert.deepEqual(links(admin, 'Akrogon'), ['/backups', '/updates'], 'the installation\'s links are made once')
      assert.deepEqual(await w.ok(A.session, 'bodiesOf', A.userId), { bodies: [], administrator: true }, 'the Administrator office belongs to no body')
      const deputy = await w.user(); await w.assign(await w.office(`Menu deputy ${++n}`, { body: 'chapter' }), deputy, { capacity: 'deputy' })
      assert.deepEqual(await w.ok(null, 'bodiesOf', deputy), { bodies: ['chapter'], administrator: false }, 'a deputy seat counts')
      assert.deepEqual(admin.names, { lodge: 'The Test Lodge', chapter: 'The Chapter Of Hope' })
      assert.equal(both.lodge, 'The Test Lodge', 'the heading of a person of both is the name for both, else the lodge\'s')
      assert.equal(cv.lodge, 'The Chapter Of Hope', 'a person of the chapter alone is headed by the chapter')
    })

    test('a chapter handover is sent to the First Principal, as a lodge\'s is to the Master, and the Administrator office when the chapter has none seated', async () => {
      const approvalsOf = async (id) => {
        const policy = (await w.d.q('select policy from office_transfers where id = ?', [id]))[0].policy
        return (typeof policy === 'string' ? JSON.parse(policy) : policy).approvals.map((a) => a.officeId).sort()
      }
      const target = await w.office(`Chapter target ${++n}`, { body: 'chapter' }); await w.holder(target)
      const principal = await w.office('First Principal', { body: 'chapter' })
      const empty = await w.ok(chapter.P.session, 'startTransfer', { officeId: target, email: w.email() })
      assert.deepEqual(await approvalsOf(empty.id), [ADMIN_OFFICE, target].sort(), 'nobody seated: the Administrator office')
      const head = await w.holder(principal)
      const other = await w.office(`Chapter target ${++n}`, { body: 'chapter' }); await w.holder(other)
      const sent = await w.ok(chapter.P.session, 'startTransfer', { officeId: other, email: w.email() })
      assert.deepEqual(await approvalsOf(sent.id), [principal, other].sort(), 'the First Principal approves a chapter handover')
      const lodgeTarget = await w.office(`Lodge target ${++n}`); await w.holder(lodgeTarget)
      assert.deepEqual(await approvalsOf((await w.ok(lodge.P.session, 'startTransfer', { officeId: lodgeTarget, email: w.email() })).id), [master, lodgeTarget].sort(), 'the lodge\'s is still the Master\'s')
      assert.ok(head.userId)
      // An office with the role is the head whatever it is called, and wins over one that only has the name.
      const renamed = await w.office(`Chapter lead ${++n}`, { body: 'chapter' }); await w.holder(renamed)
      await w.d.q("update offices set role = 'first-principal' where id = ?", [renamed])
      const third = await w.office(`Chapter target ${++n}`, { body: 'chapter' }); await w.holder(third)
      assert.deepEqual(await approvalsOf((await w.ok(chapter.P.session, 'startTransfer', { officeId: third, email: w.email() })).id), [renamed, third].sort(), 'the role is found before the name')
    })
  })
}
