// The sign-in tables: users, emailed-code challenges, sessions, the gate row that orders code requests, passkeys and passkey challenges.
// Read and written only by this folder (auth/service.ts, session.ts, passkeys.ts, sessions.ts). A row here proves who someone is and never gives access.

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
    method: p.string().length(16).default('code'), // how it started: 'code' (emailed or recovery file) or 'passkey'. Only a code is a recent code (requireRecentCode)
  },
})
export class Session extends SessionSchema.class {}
SessionSchema.setClass(Session)

// Who is online (docs/ui-parts.md, "Who is online"): one row for each person, made at the first beat, holding only the LAST contact, overwritten and never
// a history. A person is online while seenAt is under a minute old. appearOffline is the person's own choice and keeps seenAt from being written.
const PresenceSchema = defineEntity({
  name: 'Presence',
  tableName: 'presence',
  indexes: [{ properties: ['seenAt'] }],
  properties: {
    userId: p.uuid().primary(),
    seenAt: p.datetime().length(3).nullable(),
    appearOffline: p.boolean().default(false),
  },
})
export class Presence extends PresenceSchema.class {}
PresenceSchema.setClass(Presence)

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

// A passkey (docs/authentication-and-permissions.md, Passkeys): it identifies a user and gives no access, as an emailed code does not. Only the public half is kept.
// `credentialId` is base64url of at most 191 bytes; `publicKey` is the SPKI of the key (ES256 or RS256, `alg` -7 or -257).
const PasskeySchema = defineEntity({
  name: 'Passkey',
  tableName: 'passkeys',
  indexes: [{ properties: ['userId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    userId: p.uuid(),
    credentialId: p.string().length(255).unique(),
    publicKey: p.text(),
    alg: p.smallint(),
    signCount: p.bigint('number'),
    backupEligible: p.boolean(), // the BE flag at registration: a later sign-in that says otherwise is refused
    name: p.string().length(60),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    lastUsedAt: p.datetime().length(3).nullable(),
  },
})
export class Passkey extends PasskeySchema.class {}
PasskeySchema.setClass(Passkey)

// One challenge for a registration (`userId` set) or a sign-in. Only the hash of the random bytes is stored. It lives 5 minutes and is taken once, by a conditional update, before anything is checked.
const PasskeyChallengeSchema = defineEntity({
  name: 'PasskeyChallenge',
  tableName: 'passkey_challenges',
  indexes: [{ properties: ['createdAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    purpose: p.string().length(16), // 'register' or 'sign-in'
    userId: p.uuid().nullable(),
    browserHash: p.string().length(64).nullable(), // sign-in only: the hash of the browser's own token, for a per-browser limit
    challengeHash: p.string().length(64).unique(),
    expiresAt: p.datetime().length(3),
    consumedAt: p.datetime().length(3).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class PasskeyChallenge extends PasskeyChallengeSchema.class {}
PasskeyChallengeSchema.setClass(PasskeyChallenge)
