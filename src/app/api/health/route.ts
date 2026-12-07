export const dynamic = 'force-dynamic'
export const GET = () => Response.json({ ok: true, version: process.env.AKROGON_VERSION })
