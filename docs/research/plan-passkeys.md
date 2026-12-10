# Plan: passkeys ([#147](https://github.com/fkitsantas/AKROGON/issues/147))

**Goal.** A signed-in person adds passkeys on `/account/sessions`, names and removes them, and signs in with one instead of the emailed code. The code and the recovery file stay as the fallback. A passkey identifies a user and nothing else: permissions still come only from office assignments and membership.

## Decision: own verification with `node:crypto`, no new dependency

`@simplewebauthn/server` is pure JavaScript, but it pulls in a tree (`@peculiar/x509`, `@peculiar/asn1-*`, `@hexagon/base64`, a CBOR library, `cross-fetch`) mostly for attestation statements and the FIDO metadata. We ask for `attestation: "none"` and need none of that. What is left is about 150 lines: a small CBOR reader, the COSE key to a `KeyObject`, and `crypto.verify` over `authData || SHA-256(clientDataJSON)` for ES256 and RS256. The signature maths is the platform's, not ours. The earlier text in `authentication-and-permissions.md` said "SimpleWebAuthn"; this changes it. Open question 1.

## Tables (code-first, both families, no foreign keys)

- `passkeys`: `id`, `user_id` (index), `credential_id` (base64url, 255, unique), `public_key` (SPKI DER, base64url, text), `alg` (-7 or -257), `sign_count` (bigint), `name` (60), `created_at`, `last_used_at` null.
- `passkey_challenges`: `id`, `purpose` (`register` or `sign-in`), `user_id` null (set for `register`), `challenge_hash` (SHA-256 of the 32 random bytes, unique), `expires_at` (5 minutes), `consumed_at` null, `created_at` (index). Single use: one conditional update takes it before anything is checked, so a failed attempt burns the challenge.

Both are in the backup (the existing completeness test). A restore deletes `passkey_challenges` with the codes; `passkeys` come back with the data.

## Services (`src/modules/auth/passkeys.ts`, pure parts in `webauthn.ts`)

| Function | Guard |
|---|---|
| `listOwnPasskeys`, `renamePasskey` | `requirePerson()` |
| `beginAddPasskey`, `finishAddPasskey`, `removePasskey` | `requirePerson()` and `requireRecentCode()` (the table of sensitive actions already names passkeys) |
| `beginPasskeySignIn`, `finishPasskeySignIn` | none: they are how a session starts (listed exceptions beside the code sign-in) |

Rules: user verification required; resident (discoverable) keys, so no address is asked and nothing says whether an address is known; the relying party ID is the host name of the request, which must be one of `config().hosts` (the site and the members' area share one address), origin `https://<host>`; at most 10 passkeys a person; `sign_count` raised by a conditional update, and a counter that does not rise while either value is non-zero is a suspected clone: refused, recorded as `auth.passkey.refused`. Limits (provisional, as the code's): 10 registration challenges an hour per person, 120 sign-in challenges an hour for the installation (the code route is the fallback when a stranger uses them up). Audit: `auth.passkey.added`, `.renamed`, `.removed`, `.refused`, with the name and id only, never key material or credential id. Change and entry in one transaction. Erasure (`anonymisePerson`, `cutAccess`) deletes the person's passkeys.

## Screens

On `/account/sessions`: a "Passkeys" section (list, add with a name, rename, remove). On `/sign-in`: "Sign in with a passkey" beside the code. Passkeys need JavaScript and a browser that supports them; without either, the code form is unchanged. Actions are thin and call no `redirect()`.

## Phone apps ([#132](https://github.com/fkitsantas/AKROGON/issues/132))

The services take the host and a JSON response, not cookies, so a mobile API calls the same functions. A native app's passkey origin is not `https://host` (Android uses `android:apk-key-hash:...`); `expectedOrigins` is one function to extend then, and the site must serve `/.well-known/assetlinks.json` and `apple-app-site-association`.

## Steps

1. Plan, issue (this). 2. Pure verification and its unit tests. 3. Entities, migrations, services, database tests (written, not run). 4. Actions and screens, guard test. 5. Docs.

## Open questions for the owner

1. Own verification instead of SimpleWebAuthn: agreed? (An external review of `webauthn.ts` is advised before release.)
2. Does a passkey sign-in count as "a recent code" for the 15 minutes? It is built that way (it is stronger).
3. Limits: 10 passkeys a person, 10 registrations an hour, 120 sign-ins an hour.
4. No attestation, so the make of the authenticator is unknown and cannot be required.
