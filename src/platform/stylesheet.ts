// Finds the built stylesheet for the two pages that proxy.ts writes by hand. Reads the build folder only; no config, no database.

import { readdirSync } from 'node:fs'
import path from 'node:path'

// The two pages that the proxy answers by itself (a new copy, and a site closed for maintenance) are plain HTML and cannot import the
// stylesheet, whose name carries a hash. The build folder names it: the link is read from there on each use (it is rare, and the launcher
// runs the server in the release folder). Without a build (next dev) there is no link and the page is plain but readable.
/** The <link> tags for the built CSS, or an empty string when there is no build. */
export function stylesheetLinks(): string {
  try {
    const dir = path.join(process.cwd(), '.next/static/chunks')
    return readdirSync(dir).filter((name) => /^[\w.-]+\.css$/.test(name)).map((name) => `<link rel="stylesheet" href="/_next/static/chunks/${name}">`).join('')
  } catch { return '' }
}
