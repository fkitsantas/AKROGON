import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ONLINE_MS, initialsOf, isOnline, shown } from '../src/modules/presence/names.ts'

test('initials come from the first two words of the office, and never from an address', () => {
  assert.equal(initialsOf('Worshipful Master'), 'WM')
  assert.equal(initialsOf('Secretary'), 'S')
  assert.equal(initialsOf('Junior Deacon of the lodge'), 'JD')
  assert.equal(initialsOf(''), 'M')
  assert.equal(initialsOf('42 !!'), 'M')
})

test('a person is shown by their offices: the first one, and how many more', () => {
  assert.deepEqual(shown(['Secretary']), { name: 'Secretary', initials: 'S' })
  assert.deepEqual(shown(['Treasurer', 'Almoner', 'Steward']), { name: 'Treasurer and 2 more', initials: 'T' })
  assert.deepEqual(shown([]), { name: 'Member', initials: 'M' })
})

test('online means a contact in the last minute', () => {
  const now = 1_000_000_000
  assert.equal(isOnline(new Date(now - 5000), now), true)
  assert.equal(isOnline(new Date(now - ONLINE_MS), now), false)
  assert.equal(isOnline(null, now), false)
})
