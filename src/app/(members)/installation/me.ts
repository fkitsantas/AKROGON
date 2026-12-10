// Server-only helpers saying which bodies' Installation this person has a part in. Display only.

import 'server-only'
import { electWork, type MyPart } from '../../../modules/installation/mine'
import { isBody, type Body } from '../../../modules/offices/permissions'

// Which bodies' Installation this person has a part in. Display only: every service checks its own right again.
/** The person's parts, or null when they cannot be read. */
export async function myParts(userId: string): Promise<MyPart[] | null> { return electWork(userId).catch(() => null) }
/** The body asked for in `?body=` if the person has a part in it, otherwise their first. */
export const chosen = (value: unknown, parts: readonly MyPart[]): Body | null => (typeof value === 'string' && isBody(value) && parts.some((p) => p.body === value) ? value : (parts[0]?.body ?? null))
