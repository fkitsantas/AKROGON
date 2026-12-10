// The version and build of the running copy, for the update screens to see that a new version has started. It reads nothing from the database and names no person.
export const dynamic = 'force-dynamic'
export const GET = () => Response.json({ ok: true, version: process.env.AKROGON_VERSION, build: process.env.AKROGON_BUILD })
