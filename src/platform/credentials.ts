import 'server-only'
import { keys } from './keys'
import { sealWith, unsealWith } from './seal'

// Stored credentials, sealed with the lodge's own credential keys (shared/keys.json). `where` is "table:row:column" (see seal.ts).
export const seal = (where: string, secret: string) => sealWith(keys().credentials[0]!, where, secret)
export const unseal = (where: string, sealed: string) => unsealWith(keys().credentials, where, sealed)
