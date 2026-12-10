// What an erased person is called to a body that erased them (#134), the pure part: one rule for the "Former member #..." value. Runs the source as it is (Node strips the types).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FORMER, actorShown, formerLast } from '../src/modules/members/names.ts'

const person = '12345678-aaaa-bbbb-cccc-1234567890ab'
const erased = new Map([['user-1', person]])

test('an erased sign-in is shown as the erased record is', () => {
  assert.equal(FORMER, 'Former member')
  assert.equal(formerLast(person), '#12345678')
  assert.equal(actorShown(erased, 'user-1', 'W.Bro. John Smith'), 'Former member #12345678')
})

test('anyone else keeps the name as written, whatever the actor is', () => {
  assert.equal(actorShown(erased, 'user-2', 'W.Bro. Jane Doe'), 'W.Bro. Jane Doe')
  assert.equal(actorShown(erased, null, 'The schedule'), 'The schedule')
  assert.equal(actorShown(erased, undefined, 'The schedule'), 'The schedule')
  assert.equal(actorShown(new Map(), 'user-1', 'Name'), 'Name')
})
