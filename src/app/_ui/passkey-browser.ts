// The browser's half of a passkey: the server's JSON options become what navigator.credentials wants, and the result goes back as base64url strings.
// Only runs in a browser. It holds and logs nothing.
const toBytes = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const toText = (buffer: ArrayBuffer | null) => buffer ? btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : null
type Ids = { id: string; type: string }[]
export const passkeysWork = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials

// Returns the response to send, or null when the person closed the browser's window.
export async function makePasskey(options: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const o = options as { challenge: string; user: { id: string; name: string; displayName: string }; excludeCredentials: Ids }
  const credential = await navigator.credentials.create({ publicKey: { ...options, challenge: toBytes(o.challenge), user: { ...o.user, id: toBytes(o.user.id) }, excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: toBytes(c.id) })) } as unknown as PublicKeyCredentialCreationOptions }).catch(() => null)
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse)) return null
  return { clientDataJSON: toText(credential.response.clientDataJSON), attestationObject: toText(credential.response.attestationObject) }
}
export async function signWithPasskey(options: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const credential = await navigator.credentials.get({ publicKey: { ...options, challenge: toBytes((options as { challenge: string }).challenge) } as unknown as PublicKeyCredentialRequestOptions }).catch(() => null)
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) return null
  const r = credential.response
  return { credentialId: toText(credential.rawId), clientDataJSON: toText(r.clientDataJSON), authenticatorData: toText(r.authenticatorData), signature: toText(r.signature), userHandle: toText(r.userHandle) }
}
