// The web addresses a lodge answers to (config.json "hosts"). A request for any other address is refused (src/proxy.ts).
// Exact match after lower-casing and dropping one trailing dot. Ports are part of the address and the default port is
// not guessed: list "lodge.example" and "lodge.example:8080" separately. Internationalised names are listed as punycode.
/** What a web address in config.json must look like: lower case, no scheme, no path, an optional port. */
export const hostPattern = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/

/** True only for exactly one of the lodge's own addresses. Used on Host and X-Forwarded-Host so a stranger's name is never answered. */
export function hostIsKnown(value: string | null, hosts: readonly string[]): boolean {
  if (!value || value.includes(',')) return false // missing, or several values (a chain of proxies, or a duplicated header)
  return hosts.includes(value.toLowerCase().replace(/\.(?=:\d+$|$)/, ''))
}
