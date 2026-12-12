// Bodies (issue 93, step 1.8) on a real database: a lodge and a chapter in one installation, the services with the real guards and real sessions, in worker processes
// (tests/support/transfers-worker.mjs), no screens. Needs TEST_DATABASES (see tests/database.test.mjs). What it holds to: a person who holds an office in one body can do nothing
// to the other body's records, through ANY exported function; the Administrator office belongs to the whole installation, so one body's officers alone cannot change it once both
// are open; the same name may be used in both bodies; a handover of the chapter is never sent to the lodge's Master; history is kept apart. Every exported function of the
// services has a case, or is named below as not reachable by a caller, with the reason: a new one fails the first test until it is given one of the two.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('bodies tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const BODY_PERMISSIONS = ['offices.view', 'offices.manage', 'transfers.manage', 'settings.view', 'settings.edit', 'audit.view', 'tasks.manage', 'members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'members.contact.view', 'candidates.manage', 'levels.set', 'files.manage', 'installation.elect', 'meetings.view', 'meetings.edit', 'meetings.summon', 'meetings.attend', 'meetings.door', 'minutes.manage', 'clearance.manage', 'clearance.state', 'mailbox.connect', 'mailbox.view', 'mailbox.draft', 'mailbox.send', 'mailbox.manage']
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const TABLES = ['lodge_year_dates', 'lodge_year_reminders', 'clearance_requests', 'offices', 'office_permissions', 'office_assignments', 'office_transfers', 'transfer_groups', 'transfer_approvals', 'handover_items', 'office_tasks', 'audit_entries', 'notices', 'jobs', 'lodge_settings', 'installation_settings', 'invitations', 'people', 'minutes', 'minutes_versions', 'memberships', 'membership_statuses', 'candidates', 'person_levels', 'person_titles', 'meetings', 'meeting_items', 'meeting_work_types', 'installation_plans', 'installation_chairs', 'installation_items', 'installation_mails', 'meeting_summons', 'meeting_recipients', 'meeting_replies', 'meeting_attendance', 'mailboxes', 'mailbox_grants', 'mailbox_client_grants', 'mailbox_folders', 'mailbox_threads', 'mailbox_messages', 'mail_drafts', 'mail_draft_revisions', 'mail_attachments', 'mail_outbox']
const PATTERN = { nth: 3, weekday: 5, months: [9, 11], startYear: 2030, firstMonth: 9, start: '19:00', end: '22:00' }
const SETTINGS = { lodgeName: 'Changed', lodgeNumber: '9', jurisdiction: 'Changed', financialYearStartMonth: '1', financialYearStartDay: '1' }
const SHARED = { currency: 'GBP', timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB' }

// Exported functions that no caller can reach to act on a record, and why. Everything else exported by the services has a case in `cases`.
const NOT_BY_A_CALLER = {
  'a helper inside a service\'s own transaction or its own guard': ['applySubmit', 'noticeHolders', 'parseCursor', 'cancelLocked', 'change', 'expireInvitations', 'holdersOf', 'incomingUser', 'insertTransfer', 'lockGroup', 'lockOffice', 'lockTransfer', 'managersOf', 'mayNow', 'mayOrNotFound', 'nameOf', 'notify', 'officeOfTransfer', 'outgoingUser', 'queueInvite', 'scopeOfGroup', 'scopeOfOfficeValue', 'scopeOfTransfer', 'transferEntry', 'validateStart', 'completeTransfers', 'holdsAll', 'seatPermissions', 'lockGate', 'changeOffices', 'renameAdder', 'secretaryOf', 'finishPlan', 'lockOrder', 'mayArrange', 'mayCompleteNow', 'mayElectNow', 'afterInstallation', 'createTransfer', 'cancelGroupLocked', 'endAssignmentRow', 'audited', 'changed', 'record', 'heldHere', 'holdings', 'forbidden', 'personActor', 'recoveryActor', 'pilotMayAdminister', 'pilotPermitted', 'requirePilot', 'requireSession'],
  'the person\'s own invitation or notices, by the secret link or by the person': ['acceptInvitation', 'declineInvitation', 'invitationFor', 'myInvitations', 'addNotice', 'addNotices', 'markAllRead', 'markNoticeRead', 'noticesFor', 'unreadCount', 'liveReader', 'liveNotices', 'readableMailboxes', 'sendNow', 'acceptLink', 'linkFor', 'ownRecord'],
  'the one door that services and guards call with an entity manager and a user id they have already checked: it decides member access from the database and gives nothing to a caller': ['memberAccess', 'memberBodies', 'ranksOf', 'styleInputs'],
  'the reply link: its secret token is the whole proof (a random 32-byte token, only its hash stored), it opens one person\'s reply to one meeting and nothing else; tests/summons-database.test.mjs covers it': ['replyLinkFor', 'replyByLink'],
  'a helper of the meetings services: the guard, the one transaction door, the name of a job key or the address of a member, called only inside a service that has checked': ['member', 'mutate', 'ofMeeting', 'asBody', 'entry', 'addressOf', 'mailKey', 'changedKey'],
  'a helper of the mailbox services: it reads the grants or the level for a caller that has already been checked, and gives nothing to a person': ['liveGrants', 'levelFor', 'endClientGrantsOfLeavers'], // endClientGrantsOfLeavers: called where a seat ends, with the change's own transaction
  'the person\'s own page: it says only whether the signed-in person has a live grant for the mailbox (null for any other), never a record or a password': ['clientAccessOf'],
  'the schedule: no person, and each record is looked at in its own body inside': ['findDue', 'transfersDue', 'enqueueDaily', 'enqueueLodgeYear', 'enqueueSyncs'],
  'the mailbox sync job and its steps: no person, they work on one mailbox by its id from a job that the schedule or requestSync (which checks the level) queued, and they only store what the mail server holds; tests/mailbox-mail-database.test.mjs covers them': ['syncMailbox', 'sendOutbox', 'saveSentCopy', 'retrySentCopies', 'ingestBatch', 'applyFlags', 'resetFolder', 'dropUnmatched', 'pruneMailbox', 'removeFromServer', 'enqueueDeletes'],
  'public: the name, the zone and the look are on every page, and the shared settings need no permission': ['currentLook', 'brandForMail', 'sharedSettings', 'lodgeZone', 'bodyName', 'lodgeName'],
  'display only: they say what to show, and no service uses them': ['allowedAnywhere', 'personMayAnywhere', 'officesHeld', 'bodiesOf', 'visibleBodies', 'shellView', 'colours', 'scopeChoice', 'backTo', 'whoOf', 'electWork', 'filesBodies'], // electWork: only about the person themself, for the menu and Home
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
      master = await w.office('Worshipful Master', { permissions: ['transfers.manage'], role: 'master' })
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
      const meeting = randomUUID(), meetingItem = randomUUID(), workType = randomUUID(), at = (hours) => (w.postgres ? `now() + interval '${hours} hours'` : `now() + interval ${hours} hour`)
      await w.d.q(`insert into meetings (id, body, kind, status, starts_at, ends_at, zone, created_by, created_at, updated_at) values (?, ?, 'regular', 'planned', ${at(50)}, ${at(53)}, 'Europe/London', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [meeting, body, P.userId])
      await w.d.q(`insert into meeting_items (id, meeting_id, position, title, created_at, updated_at) values (?, ?, 1, 'First Degree Ceremony', ${w.d.ago(60)}, ${w.d.ago(60)})`, [meetingItem, meeting])
      await w.d.q('insert into meeting_work_types (id, body, name, sort_order) values (?, ?, ?, 0)', [workType, body, `Supper ${body}`])
      const minutes = randomUUID() // the minutes of that meeting (a draft, with one version)
      await w.d.q(`insert into minutes (id, body, meeting_id, min_rank, status, created_at, updated_at) values (?, ?, ?, 1, 'draft', ${w.d.ago(60)}, ${w.d.ago(60)})`, [minutes, body, meeting])
      await w.d.q(`insert into minutes_versions (id, minutes_id, number, text, author_user_id, author_name, author_office, created_at) values (?, ?, 1, 'Draft', ?, 'N', 'Secretary', ${w.d.ago(60)})`, [randomUUID(), minutes, P.userId])
      const mailbox = randomUUID() // the connection of the office's mailbox (the sealed value is not a real one: nothing here opens it)
      await w.d.q(`insert into mailboxes (id, office_id, address, imap_host, imap_port, smtp_host, smtp_port, username, auth_type, credential, status, created_by, created_at, updated_at) values (?, ?, ?, 'mail.example.org', 993, 'mail.example.org', 465, 'u', 'password', 'v1.1.x', 'active', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [mailbox, office, `box-${body}@example.org`, P.userId])
      const mailDraft = randomUUID() // a draft in that mailbox, submitted by the office's own officer (the sealed value is not a real one)
      await w.d.q(`insert into mail_drafts (id, mailbox_id, author_user_id, author_office_id, state, revision, content, content_hash, created_at, updated_at) values (?, ?, ?, ?, 'submitted', 1, 'v1.1.x', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [mailDraft, mailbox, P.userId, office, 'a'.repeat(64)])
      const plan = randomUUID() // an open plan of this body, with no Elect recorded
      await w.d.q(`insert into installation_plans (id, body, state, open_marker, principals_appoint, set_by, created_at, updated_at) values (?, ?, 'elect', 1, ${w.d.postgres ? 'false' : '0'}, ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [plan, body, P.userId])
      const welcomed = randomUUID() // an item of that plan, arranged for a person: the one a resend of a welcome email is about
      await w.d.q(`insert into installation_items (id, plan_id, office_id, seat, outcome, email, revision, record_only, updated_by, updated_at) values (?, ?, ?, 1, 'person', ?, 0, ${w.d.postgres ? 'false' : '0'}, ?, ${w.d.ago(60)})`, [welcomed, plan, office, `welcomed-${body}@example.org`, P.userId])
      const clearance = randomUUID() // an open request of a member of the body
      await w.d.q(`insert into clearance_requests (id, body, person_id, requested_on, channel, status, open_marker, created_by, created_at, updated_at) values (?, ?, ?, '2026-01-01', 'letter', 'open', 1, ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [clearance, body, randomUUID(), P.userId])
      return { mailDraft, plan, welcomed, minutes, mailbox, clearance, body, office, P, meeting, meetingItem, workType, target: draft.target, assignment: P.assignment, draft: draft.id, open: open.id, held: held.id, invited: invited.id, accepted: accepted.id, item, task, group: await w.group(`${body} night`, P.userId, { body }) }
    }
    const counts = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await w.count(t)])))
    // 'FORBIDDEN' for anything that says no without an error: a false, a null for a person who may not see.
    const outcome = async (session, name, ...args) => {
      const answer = await w.call(0, session, name, ...args)
      if (!answer.ok) return answer.error.code ?? answer.error.message
      return answer.result === false || (answer.result === null && ['officeAdmin', 'bodiesAdminView', 'filesSpaceView', 'openFile', 'filingView', 'getMinutes', 'minutesOfMeeting', 'sharingOf'].includes(name)) ? 'FORBIDDEN' : 'OK'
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
        ['listMembers', other], ['memberPage', other, randomUUID()], ['addMember', other, { firstName: 'Cross', lastName: `Person ${n}` }], ['suggestMembers', other], ['previewImport', other, 'First name,Last name\nA,B'], ['importMembers', other, 'First name,Last name\nA,B', { map_firstName: '0', map_lastName: '1' }], ['exportMembers', other], ['contactSetting', other], ['setContactSetting', other, true], ['getContacts', other, randomUUID()], ['setContacts', other, randomUUID(), { phone: '1' }], ['listCandidates', other], ['addCandidate', other, { firstName: 'Can', lastName: 'Didate', proposerId: randomUUID(), seconderId: randomUUID() }], ['recordOutcome', other, randomUUID(), 'elected'], ['initiate', other, randomUUID()], ['removeCandidate', other, randomUUID()], ['changeStatus', other, randomUUID(), 'resigned', {}], ['inviteToLink', other, randomUUID(), 'x@example.org'], ['unlink', other, randomUUID()], ['eraseMember', other, randomUUID()], ['exportOwnData'], ['requireMemberOf', other], ['setLevel', other, randomUUID(), 3], ['voidLevel', other, randomUUID(), 'mistake'], ['setTitle', other, randomUUID(), 'W.Bro.'], ['memberDegree', other, randomUUID()],
        ['listFiles', other], ['openFile', randomUUID()], ['startUpload', other, { title: 'x', minRank: 1, size: 10, fileName: 'x.pdf' }], ['uploadParts', randomUUID()], ['receivePart', randomUUID(), 0, null, { length: 1, sha256: null }], ['finishUpload', randomUUID()], ['abortUpload', randomUUID()], ['moveFile', other, randomUUID(), 1], ['editFile', other, randomUUID(), { title: 'y' }], ['removeFile', other, randomUUID()], ['filingView', other], 
        ['workspace', theirs.office], ['officeAdmin', theirs.office, true],
        ['historyPage', other, {}], ['recentEntries', other], ['getSettings', other], ['saveSettings', other, SETTINGS, 1], ['getShared', other], ['saveShared', other, SHARED, 0], ['saveLook', 'original'],
        ['requirePermission', 'settings.edit', other], ['requireForRecord', 'offices.manage', other], ['requirePermissionIn', 'tasks.manage', theirs.office], ['requireHolder', theirs.office],
        ['listMeetings', other], ['getMeeting', theirs.meeting], ['doorSheetOf', theirs.meeting], ['doorPdfOf', theirs.meeting], ['createMeeting', other, { day: '2030-01-04', start: '19:00', end: '22:00' }], ['previewPattern', other, PATTERN], ['createFromPattern', other, PATTERN, []],
        ['editMeeting', theirs.meeting, 'x', { day: '2030-01-04', start: '19:00', end: '22:00' }], ['setMeetingStatus', theirs.meeting, 'held', 'x'], ['addItem', theirs.meeting, { title: 'x' }],
        ['editItem', theirs.meeting, theirs.meetingItem, { title: 'y' }], ['removeItem', theirs.meeting, theirs.meetingItem], ['moveItem', theirs.meeting, theirs.meetingItem, 'down'],
        ['getSummons', theirs.meeting], ['saveSummons', theirs.meeting, { business: 'x' }], ['sendSummons', theirs.meeting], ['myMeetings', other], ['replyInApp', theirs.meeting, { attending: 'no' }], ['repliesOf', theirs.meeting], ['attendanceOf', theirs.meeting], ['recordReplyFor', theirs.meeting, randomUUID(), { attending: 'no' }], ['recordAttendance', theirs.meeting, { present: [] }],
        ['draftMinutes', theirs.meeting, { text: 'x', minRank: 1 }], ['saveMinutes', theirs.minutes, { text: 'y' }], ['confirmMinutes', theirs.minutes, { confirmingMeetingId: theirs.meeting, chairPersonId: randomUUID() }], ['setMinutesDegree', theirs.minutes, 2], ['issueMinutesPdf', theirs.minutes], ['getMinutes', theirs.minutes], ['minutesOfMeeting', theirs.meeting], ['confirmChoices', theirs.minutes], ['listMinutes', other],
        ['listLodgeYear', other], ['setLodgeYearDate', other, 'year_end', { month: 3, day: 31 }], ['clearLodgeYearDate', other, 'year_end'], ['openRequest', other, randomUUID(), { channel: 'letter' }], ['stateStanding', theirs.clearance, { indebted: false }], ['withdrawRequest', theirs.clearance], ['getRequest', theirs.clearance], ['listRequests', other], ['requestChoices', other], ['issueCertificate', theirs.clearance], ['certificatePdf', theirs.clearance], ['envelopePdf', theirs.clearance], ['recordDelivery', theirs.clearance, { how: 'handed' }],
        ['listMailboxes', theirs.office], ['connectMailbox', theirs.office, { address: 'x@example.org', imapHost: 'mail.example.org', imapPort: 993, smtpHost: 'mail.example.org', smtpPort: 465, username: 'x', password: 'x' }], ['replaceMailboxPassword', theirs.mailbox, { password: 'y' }], ['setMailboxPaused', theirs.mailbox, true], ['removeMailbox', theirs.mailbox], ['testMailbox', theirs.mailbox], ['requireMailbox', theirs.mailbox, 1], ['clientGrantsOf', theirs.mailbox], ['grantClientAccess', theirs.mailbox, { user: randomUUID() }], ['withdrawClientAccess', theirs.mailbox, randomUUID()], ['allowAnotherView', theirs.mailbox, randomUUID()], ['revealClientSettings', theirs.mailbox], ['requireManage', theirs.mailbox], ['createDraft', theirs.mailbox, { to: 'a@example.org', subject: 'x', body: 'y' }], ['saveDraft', theirs.mailDraft, { revision: 1, to: 'a@example.org', subject: 'x', body: 'y' }], ['submitDraft', theirs.mailDraft, 1], ['recallDraft', theirs.mailDraft, 1], ['returnDraft', theirs.mailDraft, 1, 'no'], ['approveDraft', theirs.mailDraft, 1], ['withdrawDraft', theirs.mailDraft], ['releaseDraft', theirs.mailDraft], ['resolveUncertain', theirs.mailDraft, 'delivered'], ['listDrafts', theirs.mailbox], ['readDraft', theirs.mailDraft], ['startEditing', theirs.mailDraft], ['finishEditing', theirs.mailDraft], ['addAttachment', theirs.mailDraft, 1, 'a.pdf', { $base64: 'JVBERi0xCg==' }], ['removeAttachment', theirs.mailDraft, randomUUID(), 1], ['attachmentOf', theirs.mailDraft, randomUUID()], ['listThreads', theirs.mailbox], ['readThread', theirs.mailbox, randomUUID()], ['syncState', theirs.mailbox], ['requestSync', theirs.mailbox], ['deleteMessage', theirs.mailbox, randomUUID()], ['deleteThread', theirs.mailbox, randomUUID()], ['retryDeletes', theirs.mailbox], ['deletionState', theirs.mailbox], ['listGrants', theirs.mailbox], ['grantMailbox', theirs.mailbox, { office: theirs.office, level: 1 }], ['endGrant', theirs.mailbox, theirs.office], ['sharingOf', theirs.office],
        ['listWorkTypes', other], ['addWorkType', other, 'Supper'], ['archiveWorkType', theirs.workType],
        ['electView', other], ['setElect', other, theirs.office, { choice: 'continues' }],
        ['planView', other], ['setItem', theirs.plan, theirs.target, 1, null, { outcome: 'vacant' }], ['keepAllUndecided', theirs.plan], ['confirm', theirs.plan, { meeting: theirs.meeting }], ['linkMeeting', theirs.plan, theirs.meeting], ['resendMail', theirs.welcomed], ['cancelPlan', theirs.plan], ['completeNowByElect', theirs.plan],
        ['personMay', 'settings.edit', other], ['allowed', 'settings.edit', other],
        ['addBody', other, { lodgeName: `Cross ${++n}`, lodgeNumber: '1' }], ['closeBody', other], ['reopenBody', other], ['bodiesAdminView'], ['setFilesQuota', '5'], ['filesSpaceView'],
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

    test('seating is not giving permissions (#143): only the Administrator seats others in an office with permissions that are not for the Administrator office, never themself; every other officer and ending a seat keep the ceiling; the leaders are told', async () => {
      const A = await w.administrator() // a fresh one: the shared A has been seated in offices by other tests
      const secretary = await w.office(`Secretary ${++n}`, { permissions: ['members.view', 'members.delete'] }), plain = await w.office(`Plain ${++n}`, { permissions: ['settings.view'] })
      const lead = await w.office(`Lead ${++n}`, { permissions: ['offices.manage'] }), leader = await w.holder(lead)
      await w.d.q("update offices set role = 'secretary' where id = ?", [lead])
      const id = await w.ok(A.session, 'assignPerson', secretary, w.email(), 'holder', 1)
      assert.ok(id.id, 'another person, in an office the Administrator lacks the permissions of')
      assert.equal(await w.count("notices where kind = 'seat.by-administrator' and user_id = ? and office_id = ?", [leader.userId, secretary]), 1, 'the Secretary is told')
      const entry = (await w.d.q("select changes from audit_entries where action = 'office.assignment.started' and record_id = ?", [id.id]))[0]
      assert.ok(JSON.stringify(entry.changes).includes(`${A.email} (the Administrator)`), 'the history names who seated')
      assert.equal(await w.refused(A.session, 'assignPerson', secretary, A.email, 'holder', 1), 'NOT_FOR_ADMINISTRATOR')
      assert.equal(await w.count('office_assignments where office_id = ? and user_id = ? and active_marker = 1', [secretary, A.userId]), 0)
      assert.ok((await w.ok(A.session, 'assignPerson', plain, A.email, 'holder', 1)).id, 'themself in an office of permissions they hold')
      assert.equal(await w.count("notices where kind = 'seat.by-administrator' and office_id = ?", [plain]), 0, 'nothing exceptional, nobody told')
      assert.equal(await w.refused(leader.session, 'assignPerson', secretary, w.email(), 'holder', 1), 'NOT_GRANTABLE', 'a Secretary has no such exemption')
      assert.equal(await w.refused(A.session, 'endAssignment', id.id), 'NOT_GRANTABLE', 'ending a seat keeps the old rule')
      assert.equal(await w.refused(A.session, 'setPermissions', secretary, 'deputy', ['members.status']), 'NOT_GRANTABLE', 'changing what an office carries keeps the ceiling')
    })

    test('space for files (#126): only the Administrator sees or sets it, in whole GB from 1; the default is 10; a change is recorded; nobody else is told the figures', async () => {
      const first = await w.ok(A.session, 'filesSpaceView')
      assert.equal(first.quotaGb, 10)
      assert.ok(first.freeGb === null || first.freeGb > 0, 'the disk\'s free space is next to it')
      assert.equal(await w.ok(A.session, 'setFilesQuota', '25'), 'saved')
      assert.equal((await w.ok(A.session, 'filesSpaceView')).quotaGb, 25)
      assert.equal(Number((await w.d.q('select files_quota_bytes as v from installation_settings where slot = 1'))[0].v), 25 * 2 ** 30)
      assert.equal(await w.ok(A.session, 'setFilesQuota', '25'), 'unchanged')
      for (const bad of ['0', '-1', '1.5', 'x', '', '100001', 5, null]) assert.equal(await w.ok(A.session, 'setFilesQuota', bad), 'invalid', String(bad))
      assert.equal(await w.count("audit_entries where action = 'files.quota.set'"), 1)
      assert.equal(await w.ok(LM.session, 'filesSpaceView'), null, 'the Master sees no figures')
      const deputy = await w.person(); await w.d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) values (?, ?, ?, 'deputy', 1, ${w.d.ago(3600)}, 1)`, [randomUUID(), ADMIN_OFFICE, deputy.userId])
      assert.equal(await w.ok(deputy.session, 'filesSpaceView'), null, 'a deputy of the Administrator office sees nothing')
      assert.equal(await w.refused(deputy.session, 'setFilesQuota', '1'), 'FORBIDDEN')
      assert.equal(await w.refused(LM.session, 'setFilesQuota', '1'), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'setFilesQuota', '1'), 'FORBIDDEN')
      assert.equal((await w.ok(A.session, 'filesSpaceView')).quotaGb, 25)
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

    test('with the lodge closed, the entries with no body are shown in the chapter\'s history, to the Administrator and to the chapter\'s officer', async () => {
      const marker = randomUUID()
      await w.d.q(`insert into audit_entries (id, actor_kind, actor_name, action, record_type, record_id, result, created_at) values (?, 'person', 'x', 'backup.created', 'backup', ?, 'success', ${w.d.ago(0)})`, [randomUUID(), marker])
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 1`)
      try {
        const ids = async (session) => (await w.ok(session, 'historyPage', 'chapter', {}, 200)).entries.map((e) => e.recordId)
        assert.ok((await ids(A.session)).includes(marker), 'the Administrator')
        assert.ok((await ids(chapter.P.session)).includes(marker), 'the chapter\'s officer')
      } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 1') }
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
      assert.deepEqual(links(lv, 'Lodge'), ['/settings', '/files', '/minutes', '/offices', '/meetings/mine', '/handovers', '/audit'], 'the lodge\'s addresses are the ones it always had, and Files for a person who belongs to the lodge')
      assert.deepEqual([sections(cv), cv.bodies, cv.who], [[null, 'Chapter', 'You'], ['chapter'], 'chapter'])
      assert.deepEqual(links(cv, 'Chapter'), ['/settings?body=chapter', '/files?body=chapter', '/minutes?body=chapter', '/offices?body=chapter', '/meetings/mine?body=chapter', '/handovers?body=chapter', '/audit?body=chapter'])
      const userId = await w.user(), lodgeSeat = await w.office(`Both lodge ${++n}`, { permissions: ['settings.view'] }), chapterSeat = await w.office(`Both chapter ${++n}`, { body: 'chapter', permissions: ['audit.view'] })
      await w.assign(lodgeSeat, userId); const ended = await w.assign(chapterSeat, userId)
      const both = await view(await w.session(userId))
      assert.deepEqual([sections(both), both.bodies, both.who], [[null, 'Lodge', 'Chapter', 'You'], ['lodge', 'chapter'], 'both'])
      assert.deepEqual([links(both, 'Lodge'), links(both, 'Chapter')], [['/settings', '/files', '/minutes', '/meetings/mine', '/handovers'], ['/files?body=chapter', '/minutes?body=chapter', '/meetings/mine?body=chapter', '/handovers?body=chapter', '/audit?body=chapter']], 'each body gets the links its own seat allows, and the lodge\'s settings right gives nothing in the chapter')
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

    // The colours (PR 5): display only, read through a real session and, for the phone's switch, the stand-in cookie ("token;chapter", see tests/support/transfers-hooks.mjs).
    const only = async (slot) => { await w.openBodies(1, 2); await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot <> ?`, [slot]) } // one body alone is open: the other's row says closed
    test('the colours of a page follow the bodies a person belongs to; a visitor sees what the installation runs; the phone\'s switch counts only for a person of both', async () => {
      const colours = (session) => w.ok(session, 'colours')
      await w.d.q('delete from installation_settings')
      const L = await w.holder(await w.office(`Colour lodge ${++n}`)), C = await w.holder(await w.office(`Colour chapter ${++n}`, { body: 'chapter' }))
      const userId = await w.user(); await w.assign(await w.office(`Colour both lodge ${++n}`), userId); await w.assign(await w.office(`Colour both chapter ${++n}`, { body: 'chapter' }), userId)
      const B = await w.session(userId)
      assert.deepEqual(await colours(L.session), { who: 'lodge', join: null, scope: null }, 'a lodge officer: blue, and nothing of the join')
      assert.deepEqual(await colours(`${L.session};chapter`), { who: 'lodge', join: null, scope: null }, 'the switch\'s cookie means nothing to a person of one body')
      assert.deepEqual(await colours(C.session), { who: 'chapter', join: null, scope: null })
      assert.deepEqual(await colours(`${C.session};lodge`), { who: 'chapter', join: null, scope: null })
      assert.deepEqual(await colours(B), { who: 'both', join: 'soft', scope: null }, 'a person of both: the blend, with a soft edge unless the installation chose the line')
      for (const [cookie, scope] of [['chapter', 'chapter'], ['lodge', 'lodge'], ['both', null], ['nonsense', null]]) assert.deepEqual(await colours(`${B};${cookie}`), { who: 'both', join: 'soft', scope }, cookie)
      assert.deepEqual(await colours(A.session), { who: 'both', join: 'soft', scope: null }, 'the Administrator sees every open body')
      // A visitor, who may be on the sign-in page: the same for everybody and for any cookie, because it follows only what the installation runs.
      for (const visitor of [null, ';chapter', ';lodge', ';nonsense']) assert.deepEqual(await colours(visitor), { who: 'both', join: 'soft', scope: null }, `visitor ${visitor}`)
      await w.d.q(`insert into installation_settings (slot, look, join_style, updated_at) values (1, 'full', 'line', ${w.d.ago(0)})`)
      assert.equal((await colours(B)).join, 'line')
      assert.equal((await colours(null)).join, 'line')
      assert.equal((await colours(L.session)).join, null, 'the join is nothing to a person of one body')
      await only(2)
      assert.deepEqual(await colours(null), { who: 'chapter', join: null, scope: null }, 'a chapter alone: red for a visitor')
      await only(1)
      assert.deepEqual(await colours(null), { who: 'lodge', join: null, scope: null }, 'a lodge alone: blue, and nothing there sets the red')
      assert.deepEqual(await colours(B), { who: 'lodge', join: null, scope: null }, 'a seat of a closed body counts for nothing')
      await w.openBodies(1, 2)
      await w.d.q('delete from installation_settings')
    })

    test('the brand of an email is the body\'s name and colour; a mail for the installation is the shared name and the blend when both are open, and the one body when only one is', async () => {
      const brand = (body) => w.ok(null, 'brandForMail', ...(body ? [body] : []))
      const lodgeName = await w.ok(null, 'bodyName', 'lodge'), chapterName = await w.ok(null, 'bodyName', 'chapter')
      assert.ok(lodgeName && chapterName)
      await w.d.q('delete from installation_settings')
      assert.deepEqual(await brand('lodge'), { name: lodgeName, tone: 'blue' })
      assert.deepEqual(await brand('chapter'), { name: chapterName, tone: 'red' })
      assert.deepEqual(await brand(), { name: lodgeName, tone: 'blend' }, 'no shared name: the lodge\'s')
      await w.d.q(`insert into installation_settings (slot, look, shared_name, updated_at) values (1, 'full', 'Fidelity No. 3', ${w.d.ago(0)})`)
      assert.deepEqual(await brand(), { name: 'Fidelity No. 3', tone: 'blend' })
      assert.deepEqual(await brand('chapter'), { name: chapterName, tone: 'red' }, 'a mail about one body keeps that body\'s name')
      await only(1)
      assert.deepEqual(await brand(), { name: lodgeName, tone: 'blue' }, 'a lodge alone')
      await only(2)
      assert.deepEqual(await brand(), { name: chapterName, tone: 'red' }, 'a chapter alone: its own name, not the lodge\'s')
      await w.openBodies(1, 2)
      await w.d.q('delete from installation_settings')
    })

    test('a chapter handover is sent to the First Principal, as a lodge\'s is to the Master, and the Administrator office when the chapter has none seated', async () => {
      const approvalsOf = async (id) => {
        const policy = (await w.d.q('select policy from office_transfers where id = ?', [id]))[0].policy
        return (typeof policy === 'string' ? JSON.parse(policy) : policy).approvals.map((a) => a.officeId).sort()
      }
      const target = await w.office(`Chapter target ${++n}`, { body: 'chapter' }); await w.holder(target)
      const principal = await w.office('First Principal', { body: 'chapter', role: 'first-principal' }) // the head is found by its role, never by its name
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
      await w.d.q('update offices set role = null, head_marker = null where id = ?', [principal]) // one head for a body at a time
      await w.d.q("update offices set role = 'first-principal', head_marker = 1 where id = ?", [renamed])
      const third = await w.office(`Chapter target ${++n}`, { body: 'chapter' }); await w.holder(third)
      assert.deepEqual(await approvalsOf((await w.ok(chapter.P.session, 'startTransfer', { officeId: third, email: w.email() })).id), [renamed, third].sort(), 'the role is found before the name')
    })
  })
}

// Adding a chapter, closing it and bringing it back (issue 123, part of 93). Its own database for each test: closing changes what the other tests stand on.
for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`adding and closing a body on ${where}`, { concurrency: 1 }, () => {
    // A lodge and a chapter, the Administrator, and in the chapter: an office of two seats (two holders), one with a holder who also holds a lodge seat, one with no holder, one archived by hand earlier.
    async function build(w) {
      await w.openBodies(1, 2)
      const A = await w.administrator()
      const first = await w.office('Chapter First', { body: 'chapter', seats: 2, permissions: ['offices.view', 'offices.manage', 'transfers.manage', 'settings.view', 'tasks.manage'] })
      const second = await w.office('Chapter Second', { body: 'chapter', permissions: ['settings.view'] })
      const empty = await w.office('Chapter Empty', { body: 'chapter' })
      const old = await w.office('Chapter Old', { body: 'chapter' })
      await w.d.q(`update offices set archived_at = ${w.d.ago(86400)} where id = ?`, [old])
      const lodgeSeat = await w.office('Lodge Seat', { permissions: ['settings.view', 'offices.view'] })
      const P1 = await w.holder(first)
      const P2 = { userId: await w.user() }; P2.assignment = await w.assign(first, P2.userId, { seat: 2 }); P2.session = await w.session(P2.userId)
      const P3 = await w.holder(second); await w.assign(lodgeSeat, P3.userId)
      const task = randomUUID()
      await w.d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, 'A task', 'open', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [task, first, P1.userId])
      return { A, first, second, empty, old, lodgeSeat, P1, P2, P3 }
    }
    const CHAPTER = "office_id in (select id from offices where body = 'chapter')"
    // Everything a close may change, in one value.
    const state = async (w) => JSON.stringify([
      await w.count(`office_assignments where active_marker = 1 and ${CHAPTER}`), await w.count("offices where body = 'chapter' and archived_at is not null"),
      (await w.d.q('select closed_at from lodge_settings where slot = 2'))[0].closed_at === null, await w.count('sessions'), await w.count('audit_entries'),
      (await w.d.q('select version from lodge_settings where slot = 2'))[0].version,
    ])
    const using = async (fn) => {
      const server_ = server
      const w = await world(server_, { mail: false })
      try { return await fn(w) } finally { await w.close() }
    }

    test('only the Administrator may add, close or bring back, with a code from the last 15 minutes, and a refusal writes nothing', () => using(async (w) => {
      await w.openBodies(1)
      const A = await w.administrator()
      const full = await w.office('Everything', { permissions: ['offices.manage', 'offices.view', 'settings.edit', 'settings.view', 'audit.view', 'transfers.manage', 'tasks.manage', 'backups.manage', 'updates.manage'] })
      const officer = await w.holder(full)
      const deputy = await w.person(); await w.assign(ADMIN_OFFICE, deputy.userId, { capacity: 'deputy' })
      await w.d.q("insert into office_permissions (id, office_id, capacity, permission) values (?, ?, 'deputy', 'offices.manage')", [randomUUID(), ADMIN_OFFICE])
      const stale = await w.session(A.userId, 20)
      const input = { lodgeName: 'Chapter of Fidelity', lodgeNumber: 'No. 3', joinStyle: 'soft' }
      const tables = ['lodge_settings', 'installation_settings', 'offices', 'audit_entries', 'office_assignments']
      const counts = async () => Promise.all(tables.map((t) => w.count(t)))
      const before_ = await counts()
      for (const [who, session, expected] of [['nobody', null, 'FORBIDDEN'], ['an officer with every permission', officer.session, 'FORBIDDEN'], ['the Administrator\'s deputy', deputy.session, 'FORBIDDEN'], ['the Administrator, signed in 20 minutes ago', stale, 'SIGN_IN_AGAIN']]) {
        assert.equal(await w.refused(session, 'addBody', 'chapter', input), expected, `add by ${who}`)
        assert.equal(await w.refused(session, 'closeBody', 'lodge'), expected, `close by ${who}`)
        assert.equal(await w.refused(session, 'reopenBody', 'chapter'), expected, `reopen by ${who}`)
      }
      assert.deepEqual(await counts(), before_, 'nothing was written')
      assert.equal(await w.ok(officer.session, 'bodiesAdminView'), null, 'the page offers nothing to anyone else')
      assert.equal(await w.refused(A.session, 'addBody', 'sideways', input), 'BAD_INPUT')
      assert.equal(await w.refused(A.session, 'addBody', 'chapter', { ...input, lodgeName: '' }), 'BAD_INPUT')
      assert.equal(await w.refused(A.session, 'addBody', 'chapter', { ...input, joinStyle: 'zigzag' }), 'BAD_INPUT')
      assert.deepEqual(await counts(), before_)
    }))

    test('adding a chapter makes its row and its starting offices and one entry with no body, and gives nobody access', () => using(async (w) => {
      await w.openBodies(1)
      const A = await w.administrator()
      const officer = await w.holder(await w.office('Lodge officer', { permissions: ['settings.view', 'settings.edit', 'offices.manage', 'offices.view'] }))
      assert.deepEqual(await w.ok(A.session, 'bodiesAdminView'), { open: ['lodge'], closed: [], addable: ['chapter'] })
      assert.equal(await w.ok(A.session, 'addBody', 'chapter', { lodgeName: 'Chapter of Fidelity', lodgeNumber: 'No. 3', joinStyle: 'line' }), 'added')
      const row = (await w.d.q('select * from lodge_settings where slot = 2'))[0]
      assert.deepEqual([row.lodge_name, row.lodge_number, row.closed_at, Number(row.version)], ['Chapter of Fidelity', 'No. 3', null, 1])
      assert.equal((await w.d.q("select join_style from installation_settings"))[0].join_style, 'line')
      const entries = await w.d.q("select action, body, subject_office_id, actor_id from audit_entries where action like 'body.%'")
      assert.deepEqual(entries.map((e) => [e.action, e.body, e.subject_office_id, e.actor_id]), [['body.added', null, null, A.userId]])
      assert.equal(await w.count("offices where body = 'chapter'"), 17, 'the chapter\'s 17 offices of the Royal Arch, and no Membership Officer')
      assert.equal(await w.count("offices where body = 'chapter' and name = 'Membership Officer'"), 0)
      assert.equal(await w.count("offices where body = 'chapter' and role = 'first-principal'"), 1)
      assert.equal(await w.count("offices where body = 'chapter' and role is null"), 0, 'every one has its role')
      assert.equal(await w.count("audit_entries where action = 'office.defaults.added' and body = 'chapter'"), 1)
      assert.equal(await w.count(`office_assignments where active_marker = 1 and office_id <> '${ADMIN_OFFICE}'`), 1, 'nobody was given a seat')
      assert.equal(await w.refused(officer.session, 'getSettings', 'chapter'), 'FORBIDDEN', 'a lodge officer gains nothing of the chapter')
      assert.equal(await w.refused(officer.session, 'createOffice', 'chapter', { name: 'Treasurer' }), 'FORBIDDEN')
      assert.equal((await w.ok(A.session, 'getSettings', 'chapter')).values.lodgeName, 'Chapter of Fidelity')
      assert.equal(await w.refused(A.session, 'addBody', 'chapter', { lodgeName: 'Again', lodgeNumber: '2' }), 'ALREADY_OPEN')
      assert.deepEqual(await w.ok(A.session, 'bodiesAdminView'), { open: ['lodge', 'chapter'], closed: [], addable: [] })
    }))

    test('adding the lodge to a chapter alone fills in the empty closed row that setup made, and writes the lodge\'s starting set; that row is not something to bring back', () => using(async (w) => {
      await w.d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at, closed_at) values (1, 1, '', '', '', 1, 1, ${w.d.ago(0)}, ${w.d.ago(0)})`)
      await w.d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at) values (2, 1, 'Chapter of Fidelity', 'No. 3', '', 1, 1, ${w.d.ago(0)})`)
      const A = await w.administrator()
      assert.deepEqual(await w.ok(A.session, 'bodiesAdminView'), { open: ['chapter'], closed: [], addable: ['lodge'] })
      assert.equal(await w.refused(A.session, 'reopenBody', 'lodge'), 'NOT_CLOSED')
      assert.equal(await w.refused(A.session, 'closeBody', 'chapter'), 'LAST_BODY', 'the only body is never closed')
      assert.equal(await w.ok(A.session, 'addBody', 'lodge', { lodgeName: 'Lodge of Fidelity', lodgeNumber: 'No. 3' }), 'added')
      const row = (await w.d.q('select lodge_name, closed_at, version from lodge_settings where slot = 1'))[0]
      assert.deepEqual([row.lodge_name, row.closed_at, Number(row.version)], ['Lodge of Fidelity', null, 2])
      assert.equal(await w.count("offices where body = 'lodge'") - 1, 22, 'the lodge\'s starting set, besides the Administrator office')
      assert.equal(await w.count("offices where body = 'lodge' and role = 'master'"), 1, 'the lodge\'s head has its role')
      assert.equal(await w.count("audit_entries where action = 'office.defaults.added' and body = 'lodge'"), 1)
    }))

    test('closing refuses with an open handover or Installation and for the last body, and then ends the seats, archives the offices and closes the body at one moment; the Administrator office is untouched', () => using(async (w) => {
      const { A, old, lodgeSeat, P1, P2, P3 } = await build(w)
      const target = await w.office('Chapter Target', { body: 'chapter' })
      const open = await w.seed({ office: target, outgoing: null, incoming: await w.person(), createdBy: P1.userId, status: 'draft' })
      const before_ = await state(w)
      assert.equal(await w.refused(A.session, 'closeBody', 'chapter'), 'OPEN_HANDOVER')
      await w.d.q("update office_transfers set status = 'cancelled', open_marker = null where id = ?", [open])
      const group = await w.group('Chapter night', A.userId, { body: 'chapter' })
      assert.equal(await w.refused(A.session, 'closeBody', 'chapter'), 'OPEN_HANDOVER', 'an open Installation stops it too')
      await w.d.q("update transfer_groups set status = 'cancelled' where id = ?", [group])
      assert.equal(await state(w), before_, 'a refusal changed nothing')
      // The Administrator office is a row of the lodge by default, and belongs to neither body: closing the chapter never touches it.
      assert.equal(await w.count(`offices where id = '${ADMIN_OFFICE}' and archived_at is null`), 1)
      const tasks = await w.count('office_tasks'), history = await w.count('audit_entries')
      assert.equal(await w.ok(A.session, 'closeBody', 'chapter'), 'closed')
      assert.equal(await w.count(`office_assignments where active_marker = 1 and ${CHAPTER}`), 0, 'every seat of the chapter ended')
      assert.equal(await w.count(`office_assignments where active_marker is null and ended_at is not null and ${CHAPTER}`), 3, 'the three seats are history')
      assert.equal(await w.count(`office_assignments where active_marker = 1 and office_id = '${ADMIN_OFFICE}'`), 1, 'the Administrator\'s seat is untouched')
      assert.equal(await w.count('office_assignments where active_marker = 1 and office_id = ?', [lodgeSeat]), 1, 'the lodge\'s seats are untouched')
      assert.equal(await w.count("offices o join lodge_settings s on s.slot = 2 where o.body = 'chapter' and o.archived_at = s.closed_at and o.id <> ?", [old]), 4, 'the offices were archived at the very moment the body was closed')
      assert.equal(await w.count("offices where id = ? and archived_at is not null", [old]), 1)
      assert.notEqual(new Date((await w.d.q('select archived_at from offices where id = ?', [old]))[0].archived_at).getTime(), new Date((await w.d.q('select closed_at from lodge_settings where slot = 2'))[0].closed_at).getTime(), 'the one archived by hand keeps its own time')
      assert.equal(await w.count(`offices where body = 'lodge' and archived_at is not null`), 0, 'no lodge office is archived')
      assert.equal(await w.count('office_tasks'), tasks, 'its tasks stay')
      assert.ok((await w.count('audit_entries')) > history, 'its history stays and grows')
      const ended = await w.d.q("select count(*) as n from audit_entries where action = 'office.assignment.ended' and body = 'chapter'")
      assert.equal(Number(ended[0].n), 3, 'one entry per seat that was held (three people)')
      assert.equal(await w.count("audit_entries where action = 'body.closed' and body is null and actor_id = ?", [A.userId]), 1)
      // Nobody of the chapter has anything of it, in an open tab or not; the Administrator has nothing there either.
      for (const who of [P1, P2, P3, A]) assert.equal(await w.refused(who.session, 'listOffices', 'chapter'), 'FORBIDDEN')
      assert.equal(await w.count('sessions where user_id = ?', [P1.userId]), 0, 'a person left with no seat is signed out')
      assert.equal(await w.count('sessions where user_id = ?', [P3.userId]), 1, 'a person who still holds a lodge seat is not')
      assert.equal(await w.count('sessions where user_id = ?', [A.userId]) > 0, true, 'the Administrator stays signed in')
      assert.equal(await w.refused(A.session, 'closeBody', 'chapter'), 'NOT_OPEN')
      assert.deepEqual(await w.ok(A.session, 'bodiesAdminView'), { open: ['lodge'], closed: ['chapter'], addable: [] })
      assert.equal(await w.refused(A.session, 'closeBody', 'lodge'), 'LAST_BODY')
      assert.equal(await w.refused(A.session, 'addBody', 'chapter', { lodgeName: 'X', lodgeNumber: '1' }), 'CLOSED', 'a closed chapter is brought back, not added again')
    }))

    test('closing the lodge, with both open, ends its seats and archives its offices and leaves the Administrator office, which is a row of the lodge, alone; it comes back with no seats', () => using(async (w) => {
      const { A, lodgeSeat, P1, P3 } = await build(w)
      await w.ok(A.session, 'closeBody', 'lodge')
      assert.equal(await w.count('office_assignments where active_marker = 1 and office_id = ?', [lodgeSeat]), 0, 'the lodge\'s seats ended')
      assert.equal(await w.count('offices where id = ? and archived_at is not null', [lodgeSeat]), 1)
      assert.equal(await w.count('offices where id = ? and archived_at is null', [ADMIN_OFFICE]), 1, 'the Administrator office is not archived')
      assert.equal(await w.count('office_assignments where active_marker = 1 and office_id = ?', [ADMIN_OFFICE]), 1, 'and its seat is active')
      assert.equal(await w.count(`office_assignments where active_marker = 1 and ${CHAPTER}`), 3, 'the chapter\'s seats are untouched')
      assert.deepEqual(await w.ok(A.session, 'bodiesAdminView'), { open: ['chapter'], closed: ['lodge'], addable: [] })
      assert.equal(await w.refused(A.session, 'listOffices', 'lodge'), 'FORBIDDEN')
      assert.equal(await w.refused(P3.session, 'listOffices', 'lodge'), 'FORBIDDEN', 'a person of both keeps the chapter and loses the lodge')
      assert.equal(await w.ok(P1.session, 'listOffices', 'chapter').then((r) => r.length > 0), true)
      assert.equal(await w.refused(A.session, 'closeBody', 'chapter'), 'LAST_BODY')
      assert.equal(await w.ok(A.session, 'reopenBody', 'lodge'), 'reopened')
      assert.equal(await w.count('offices where id = ? and archived_at is null', [lodgeSeat]), 1)
      assert.equal(await w.count('office_assignments where active_marker = 1 and office_id = ?', [lodgeSeat]), 0, 'no seat comes back')
      assert.equal(await w.ok(A.session, 'listOffices', 'lodge').then((r) => r.some((o) => o.id === ADMIN_OFFICE)), true)
    }))

    test('bringing it back unarchives exactly what the closing archived, restores no seat and records it', () => using(async (w) => {
      const { A, first, old, P1 } = await build(w)
      assert.equal(await w.refused(A.session, 'reopenBody', 'chapter'), 'NOT_CLOSED')
      await w.d.q("update offices set role = 'first-principal', head_marker = 1 where id = ?", [first]) // the chapter's head: archiving it must give up the place (offices_head_marker), and bringing it back must take it again
      await w.ok(A.session, 'closeBody', 'chapter')
      assert.equal(await w.count('offices where id = ? and head_marker is null', [first]), 1, 'an archived head gives up its place')
      assert.equal(await w.ok(A.session, 'reopenBody', 'chapter'), 'reopened')
      assert.equal(await w.count('offices where id = ? and head_marker = 1 and archived_at is null', [first]), 1, 'the head takes its place again')
      assert.equal((await w.d.q('select closed_at from lodge_settings where slot = 2'))[0].closed_at, null)
      assert.equal(await w.count("offices where body = 'chapter' and archived_at is null"), 3)
      assert.equal(await w.count('offices where id = ? and archived_at is not null', [old]), 1, 'what was archived by hand stays archived')
      assert.equal(await w.count(`office_assignments where active_marker = 1 and ${CHAPTER}`), 0, 'no seat comes back')
      assert.equal(await w.count("audit_entries where action = 'body.reopened' and body is null"), 1)
      assert.equal(await w.refused(P1.session, 'listOffices', 'chapter'), 'FORBIDDEN', 'its old holders have nothing until they are seated again')
      const rows = await w.ok(A.session, 'listOffices', 'chapter')
      assert.deepEqual(rows.filter((o) => !o.archived && o.id !== ADMIN_OFFICE).map((o) => o.name).sort(), ['Chapter Empty', 'Chapter First', 'Chapter Second'])
      assert.ok((await w.ok(A.session, 'assignPerson', first, w.email(), 'holder', 1)).id, 'the Administrator seats someone again')
    }))

    test('closing that fails after the seats ended and the offices were archived leaves everything as it was', () => using(async (w) => {
      const { A } = await build(w)
      const before_ = await state(w)
      for (const action of ['body.closed', 'office.assignment.ended']) {
        await w.d.q(`alter table audit_entries add constraint no_close check (action <> '${action}')`)
        try {
          const answer = await w.refused(A.session, 'closeBody', 'chapter')
          assert.notEqual(answer, 'OK', `the entry ${action} cannot be written`)
          assert.equal(await state(w), before_, `nothing stayed of a close that failed at ${action}`)
        } finally { await w.d.q('alter table audit_entries drop constraint no_close') }
      }
      assert.equal(await w.ok(A.session, 'closeBody', 'chapter'), 'closed', 'and it can be done once the fault is gone')
    }))

    test('two closes at once: one wins and the seats end once; a close and an assignment at once leave no seat in a closed body; a close and a handover at once never leave an open handover in it', () => using(async (w) => {
      const { A } = await build(w)
      const [a, b] = await Promise.all([w.call(0, A.session, 'closeBody', 'chapter'), w.call(1, A.session, 'closeBody', 'chapter')])
      assert.deepEqual([a, b].filter((r) => r.ok).length, 1, `exactly one closes: ${JSON.stringify([a, b])}`)
      assert.ok(['NOT_OPEN', 'CHANGED'].includes([a, b].find((r) => !r.ok).error.code), 'the other is told')
      assert.equal(await w.count("audit_entries where action = 'body.closed'"), 1)
      assert.equal(await w.count("audit_entries where action = 'office.assignment.ended' and body = 'chapter'"), 3, 'each seat ended once')
      // Close against an assignment.
      await w.ok(A.session, 'reopenBody', 'chapter')
      const empty = (await w.d.q("select id from offices where name = 'Chapter Empty'"))[0].id
      const [closed, assigned] = await Promise.all([w.call(0, A.session, 'closeBody', 'chapter'), w.call(1, A.session, 'assignPerson', empty, w.email(), 'holder', 1)])
      assert.ok(closed.ok || ['OPEN_HANDOVER', 'CHANGED'].includes(closed.error.code), JSON.stringify(closed))
      if (closed.ok) assert.equal(await w.count(`office_assignments where active_marker = 1 and ${CHAPTER}`), 0, `no seat is left in a closed body (the assignment answered ${JSON.stringify(assigned)})`)
      // Close against a handover started by the chapter's own manager.
      if (closed.ok) await w.ok(A.session, 'reopenBody', 'chapter')
      const seat = await w.office('Chapter Handover Seat', { body: 'chapter' }); await w.holder(seat)
      const mgr = await w.holder(await w.office('Chapter Manager', { body: 'chapter', permissions: ['transfers.manage'] }))
      const [c, s] = await Promise.all([w.call(0, A.session, 'closeBody', 'chapter'), w.call(1, mgr.session, 'startTransfer', { officeId: seat, email: w.email() })])
      const closedNow = (await w.d.q('select closed_at from lodge_settings where slot = 2'))[0].closed_at !== null
      const openHandovers = await w.count(`office_transfers where open_marker = 1 and ${CHAPTER}`)
      assert.ok(!(closedNow && openHandovers), `a closed chapter has no open handover: close ${JSON.stringify(c)}, start ${JSON.stringify(s)}`)
      assert.ok(c.ok || c.error.code === 'OPEN_HANDOVER' || c.error.code === 'CHANGED', JSON.stringify(c))
    }))
  })
}
