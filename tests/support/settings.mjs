// Helpers for the settings and history tests. The form is submitted the way a browser without JavaScript does it: the page's own hidden
// fields (which name the action and carry the version) plus the typed ones, so the real action is reached through the real page.
import { auth } from './backups.mjs'

// The page escapes quotes and angle brackets; decode() undoes that so messages can be compared as typed.
const decode = (text) => text.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

// The lodge's own details (its form), and what the lodge and the chapter share (the form of its own).
export const good = { lodgeName: 'Ακρογωνιαίος Λίθος', lodgeNumber: '1234', jurisdiction: 'Μεγάλη Στοά της Ελλάδος', financialYearStartMonth: '4', financialYearStartDay: '1' }
export const goodShared = { currency: 'EUR', timezone: 'Europe/Athens', dateFormat: 'dd/MM/yyyy', language: 'en-GB' }

// The hidden fields of the form on the page, as the signed-in administrator sees it.
export async function openForm(app, { path = '/settings', field = 'name="lodgeName"' } = {}) {
  const html = (await app.request('GET', path, auth)).text
  const own = html.split('<form').find((part) => part.includes(field)) ?? '' // the page also holds the other forms
  const hidden = [...own.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?\/>/g)].map(([, name, value]) => [name, decode(value ?? '')])
  if (!hidden.some(([name]) => name.startsWith('$ACTION_REF'))) throw new Error('The form was not found. ' + app.log().slice(-500))
  return { hidden, html, version: Number(hidden.find(([name]) => name === 'version')?.[1]) }
}

/** The hidden fields of the shared-settings form (currency, time zone, date format, language). */
export const openShared = (app, options = {}) => openForm(app, { field: 'name="timezone"', ...options })

// The page holds the answer of each form: the message is the first one that says something.
export async function submit(app, form, fields, { headers = auth, origin = 'http://lodge.test', version, path = '/settings' } = {}) {
  const data = new FormData()
  for (const [name, value] of form.hidden) data.append(name, name === 'version' && version !== undefined ? String(version) : value)
  for (const [name, value] of Object.entries(fields)) data.append(name, value)
  const encoded = new Response(data)
  const response = await app.request('POST', path, { ...headers, origin, 'content-type': encoded.headers.get('content-type') }, await encoded.text())
  return { ...response, message: decode([...response.text.matchAll(/<p[^>]*(?:role="(?:alert|status)"|class="say[^"]*")[^>]*>([^<]*)</g)].map((m) => m[1]).find(Boolean) ?? '') }
}

/** Opens the lodge's own form and submits it with these fields. */
export const save = async (app, fields, options) => submit(app, await openForm(app), fields, options)
/** Opens the shared form and submits it with these fields. */
export const saveShared = async (app, fields, options) => submit(app, await openShared(app), fields, options)
