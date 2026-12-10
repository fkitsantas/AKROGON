// Where a test makes its temporary folders. `npm run test:all` makes one short folder of its own and names it in AKROGON_TEST_TMP, so that at its end it removes
// only what it made, and never the folders of another run or of an app that is running. Without it: /tmp (short, because app.mjs puts sockets there, and a
// socket's path may be about 100 characters long on macOS).
import { mkdtempSync } from 'node:fs'
import path from 'node:path'

/** The folder for temporary folders. */
export const base = process.env.AKROGON_TEST_TMP || '/tmp'
/** Makes a new temporary folder whose name starts with the prefix, and returns its path. */
export const tmpFolder = (prefix) => mkdtempSync(path.join(base, prefix))
