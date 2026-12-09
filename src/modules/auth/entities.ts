import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Plain uuid columns with indexes, and no database foreign keys: a restore has no load order for them yet (docs/database-strategy.md).
// A user exists once an address has proved itself with a code. It gives no access: that comes only from office assignments.
const UserSchema = defineEntity({
  name: 'User',
  tableName: 'users',
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    email: p.string().length(254).unique(), // normalised: trimmed, lower case
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    appearOffline: p.boolean().default(false), // the person's choice (#115): everyone is visible in "who is online" until they turn it on
  },
})
export class User extends UserSchema.class {}
UserSchema.setClass(User)

// One emailed code. Found by the hash of the browser cookie, never by the address, so a stranger who knows an address cannot touch the row.
// `counted` is false for an address that holds an office: those sends do not use the installation's hourly limit.
const SignInChallengeSchema = defineEntity({
  name: 'SignInChallenge',
  tableName: 'sign_in_challenges',
  indexes: [{ properties: ['browserHash'] }, { properties: ['email', 'createdAt'] }, { properties: ['createdAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    email: p.string().length(254),
    codeHash: p.string().length(64),
    browserHash: p.string().length(64),
    attemptsLeft: p.smallint(),
    counted: p.boolean(),
    expiresAt: p.datetime().length(3),
    consumedAt: p.datetime().length(3).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class SignInChallenge extends SignInChallengeSchema.class {}
SignInChallengeSchema.setClass(SignInChallenge)

// Only the SHA-256 of the token is stored. lastSeenAt is moved at most once a minute.
const SessionSchema = defineEntity({
  name: 'Session',
  tableName: 'sessions',
  indexes: [{ properties: ['userId'] }, { properties: ['expiresAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    userId: p.uuid(),
    tokenHash: p.string().length(64).unique(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    lastSeenAt: p.datetime().length(3),
    expiresAt: p.datetime().length(3),
    contactAt: p.datetime().length(3).nullable(), // the last time a page of this session asked who is online (#115): overwritten, never a history; null once the page was left
  },
})
export class Session extends SessionSchema.class {}
SessionSchema.setClass(Session)

// One row, made when first needed. Every code request updates it first, so requests take turns while the limits are counted:
// a count followed by an insert is not atomic on its own, least of all with snapshot isolation.
const SignInGateSchema = defineEntity({
  name: 'SignInGate',
  tableName: 'sign_in_gate',
  checks: [{ name: 'sign_in_gate_one_row', expression: 'slot = 1' }],
  properties: {
    slot: p.smallint().primary().autoincrement(false),
    turns: p.integer(),
  },
})
export class SignInGate extends SignInGateSchema.class {}
SignInGateSchema.setClass(SignInGate)
