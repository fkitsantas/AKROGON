// The rules of the handover engine that need no database (policy.ts, words.ts, template.ts), run from the source. Prints RESULT <json>.
//   node --experimental-strip-types --no-warnings --import ./ts-hooks.mjs transfers-units-worker.mjs
const src = (name) => import(new URL(`../../src/${name}`, import.meta.url).href)
const policy = await src('modules/transfers/policy.ts')
const words = await src('modules/notices/words.ts')
const template = await src('modules/handover/template.ts')
const ADMIN = 'a3d1c0de-0000-4000-8000-000000000001'
const out = {}
const throws = (fn) => { try { fn(); return null } catch (error) { return error.code ?? error.message } }

// The policy: holder and Master; the Administrator when there is no Master; one row when the Master's own office is handed over; none for a vacant Administrator seat.
out.policyWithMaster = policy.policyFor({ officeId: 'S', hasOutgoing: true, masterOfficeId: 'M', adminOfficeId: ADMIN }).approvals
out.policyWithoutMaster = policy.policyFor({ officeId: 'S', hasOutgoing: true, masterOfficeId: null, adminOfficeId: ADMIN }).approvals
out.policyOfMaster = policy.policyFor({ officeId: 'M', hasOutgoing: true, masterOfficeId: 'M', adminOfficeId: ADMIN }).approvals
out.policyVacant = policy.policyFor({ officeId: 'S', hasOutgoing: false, masterOfficeId: 'M', adminOfficeId: ADMIN }).approvals
out.policyAdminVacantNoMaster = policy.policyFor({ officeId: ADMIN, hasOutgoing: false, masterOfficeId: null, adminOfficeId: ADMIN }).approvals
out.firstStep = [policy.afterSubmit(policy.readPolicy({ timing: 'before_invitation', approvals: [{ kind: 'holder', officeId: 'S' }] })), policy.afterSubmit(policy.readPolicy({ timing: 'before_invitation', approvals: [] })), policy.afterSubmit(policy.readPolicy({ timing: 'before_completion', approvals: [{ kind: 'holder', officeId: 'S' }] })), policy.afterSubmit(policy.readPolicy(null))]
out.open = ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'arranged'].every(policy.isOpen) && !['completed', 'rejected', 'declined', 'cancelled'].some(policy.isOpen)

// Ready or not, and why.
const now = new Date('2027-03-01T12:00:00Z')
const base = { status: 'accepted', heldAt: null, incomingUserId: 'u', effectiveAt: null }
out.ready = policy.notReady(base, ['approved', 'approved'], { ignoreDate: false, now })
out.notAccepted = ['draft', 'awaiting_approval', 'invited', 'expired', 'completed', 'rejected'].map((status) => policy.notReady({ ...base, status }, ['approved'], { ignoreDate: false, now }) !== null)
out.held = policy.notReady({ ...base, heldAt: now }, [], { ignoreDate: true, now }) !== null
out.noIncoming = policy.notReady({ ...base, incomingUserId: null }, [], { ignoreDate: true, now }) !== null
out.pending = policy.notReady(base, ['approved', null], { ignoreDate: true, now }) !== null && policy.notReady(base, ['approved', 'refused'], { ignoreDate: true, now }) !== null
out.future = [policy.notReady({ ...base, effectiveAt: new Date('2027-03-02T00:00:00Z') }, [], { ignoreDate: false, now }) !== null, policy.notReady({ ...base, effectiveAt: new Date('2027-03-02T00:00:00Z') }, [], { ignoreDate: true, now }), policy.notReady({ ...base, effectiveAt: new Date('2027-02-01T00:00:00Z') }, [], { ignoreDate: false, now })]

// An arranged handover (the Master Elect's route) needs no acceptance and no approval: only that it is not held and its date has come.
const arranged = { status: 'arranged', heldAt: null, incomingUserId: null, effectiveAt: null }
out.arranged = [policy.notReady(arranged, [], { ignoreDate: false, now }), policy.notReady({ ...arranged, heldAt: now }, [], { ignoreDate: true, now }) !== null, policy.notReady({ ...arranged, effectiveAt: new Date('2027-03-02T00:00:00Z') }, [], { ignoreDate: false, now }) !== null, policy.notReady({ ...arranged, effectiveAt: new Date('2027-03-02T00:00:00Z') }, [], { ignoreDate: true, now }), policy.notReady({ ...arranged, status: 'accepted' }, [], { ignoreDate: true, now }) !== null]

// Input: every value from a person is checked.
out.uuid = [throws(() => policy.uuid('nope')), throws(() => policy.uuid(null)), throws(() => policy.uuid('00000000-0000-4000-8000-000000000001'))]
out.text = [throws(() => policy.text('x'.repeat(201), 200, true)), throws(() => policy.text('', 200, true)), throws(() => policy.text('a\u0000b', 200, true)), throws(() => policy.text('a‮b', 200, true)), policy.text('  hello  ', 200, true), policy.text('', 200, false), throws(() => policy.text(5, 200, false))]
out.when = [policy.when('2027-03-12').toISOString(), policy.when(''), throws(() => policy.when('12 March')), throws(() => policy.when('1999-01-01')), throws(() => policy.when(5)), policy.when('2027-03-12T10:00:00Z').toISOString()]
out.key = policy.inviteKey('t', 3)
out.limits = [policy.INVITE_DAYS, policy.RESEND_GAP_MS, policy.MAX_SENDS]

// The words: a kind for each notice the code writes, and no placeholder left over.
out.kinds = Object.keys(words.NOTICE_KINDS).sort()
out.texts = Object.fromEntries(out.kinds.map((kind) => [kind, words.noticeText(kind, 'Secretary')]))
out.unknown = words.noticeText('made.up', 'Secretary')
out.emailed = Object.entries(words.NOTICE_KINDS).filter(([, v]) => v.email).map(([k]) => k).sort()
out.isKind = [words.isNoticeKind('transfer.completed'), words.isNoticeKind('toString'), words.isNoticeKind(undefined)]

// The checklist template: every office has a list, at least one required item, and no title is repeated.
out.templates = Object.fromEntries(['secretary', 'scribe-e', 'treasurer', 'master', 'first-principal', 'almoner', null, 'toString'].map((name) => { const items = template.itemsFor(name); return [String(name), [items.length, items.some((i) => i.required), new Set(items.map((i) => i.title)).size === items.length]] }))
out.sameList = [template.itemsFor('scribe-e') === template.itemsFor('secretary'), template.itemsFor('first-principal') === template.itemsFor('master'), template.itemsFor('almoner') === template.itemsFor(null), template.itemsFor('treasurer') !== template.itemsFor(null)]
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
