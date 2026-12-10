// The settings as the forms hold them: every value is text. Checked on the server, with what the platform knows (Intl). There are two groups. A body's own (its name, number,
// jurisdiction and financial year) are one set for the lodge and one for the chapter; the shared ones are one set for the installation, so that a page that is not about one body never shows two.
export const bodyFields = ['lodgeName', 'lodgeNumber', 'jurisdiction', 'financialYearStartMonth', 'financialYearStartDay'] as const
/**
 * Fields of the installation-wide settings.
 */
export const sharedFields = ['currency', 'timezone', 'dateFormat', 'language', 'sharedName', 'joinStyle'] as const
export type Field = (typeof bodyFields)[number]
export type SharedField = (typeof sharedFields)[number]
export type Values = Record<Field, string>
export type SharedValues = Record<SharedField, string>
export type Errors = Partial<Record<Field | SharedField, string>>
// The two looks of the whole installation (#97). They are Akrogon's own: a value outside this list is refused, and no colour or code is ever stored.
export const looks = ['full', 'original'] as const
export type Look = (typeof looks)[number]
/**
 * True for a known look.
 */
export const isLook = (value: unknown): value is Look => (looks as readonly unknown[]).includes(value)

export const dateFormats = ['d MMMM yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd'] as const
// The interface is in British English only for now (docs/architecture.md, Languages).
export const languages = ['en-GB'] as const
/**
 * Currency and time zone lists come from this Node version's Intl, so another version may know fewer (see validateShared).
 */
export const currencies = Intl.supportedValuesOf('currency')
export const timezones = ['UTC', ...Intl.supportedValuesOf('timeZone')]
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] // 29 February is not a usable start of a year

/**
 * Defaults for a body's settings, and for the shared settings below.
 */
export const defaults: Values = { lodgeName: '', lodgeNumber: '', jurisdiction: '', financialYearStartMonth: '1', financialYearStartDay: '1' }
export const sharedDefaults: SharedValues = { currency: 'GBP', timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB', sharedName: '', joinStyle: 'soft' }
export const joinStyles = ['soft', 'line'] as const
const text = (input: Record<string, unknown>, field: string) => (typeof input[field] === 'string' ? input[field].normalize('NFC').trim() : '')
const plain = (value: string) => !/\p{C}/u.test(value) // no control or invisible formatting characters
const words = (values: Record<string, string>, errors: Errors, field: Field | SharedField, label: string, max: number) => {
  if (!values[field]) errors[field] = `Enter ${label}.`
  else if (values[field].length > max) errors[field] = `Use ${max} characters or fewer.`
  else if (!plain(values[field])) errors[field] = 'Use letters, numbers and ordinary punctuation only.'
}
// `body` names the lodge or the chapter in the words of the messages.
export function validate(input: Record<string, unknown>, body: 'lodge' | 'chapter' = 'lodge'): { values: Values; errors: Errors } {
  const values = Object.fromEntries(bodyFields.map((f) => [f, text(input, f)])) as Values
  const errors: Errors = {}
  words(values, errors, 'lodgeName', `the name of the ${body}`, 120)
  words(values, errors, 'lodgeNumber', `the ${body} number`, 16)
  words(values, errors, 'jurisdiction', body === 'lodge' ? 'the jurisdiction, for example the name of the Grand Lodge' : 'the jurisdiction, for example the name of the Supreme Grand Chapter', 120)
  const month = Number(values.financialYearStartMonth), day = Number(values.financialYearStartDay)
  if (!/^\d{1,2}$/.test(values.financialYearStartMonth) || month < 1 || month > 12) errors.financialYearStartMonth = 'Choose a month.'
  if (!/^\d{1,2}$/.test(values.financialYearStartDay) || day < 1 || (!errors.financialYearStartMonth && day > MONTH_DAYS[month - 1]!)) errors.financialYearStartDay = 'Enter a day that exists in that month.'
  return { values, errors }
}
// What setup and "add a chapter" ask of a body: its name and number only (the jurisdiction and the year are filled in on the settings page).
export function validateBodyNames(input: Record<string, unknown>, body: 'lodge' | 'chapter'): { values: Pick<Values, 'lodgeName' | 'lodgeNumber'>; errors: Errors } {
  const values = { lodgeName: text(input, 'lodgeName'), lodgeNumber: text(input, 'lodgeNumber') }
  const errors: Errors = {}
  words(values, errors, 'lodgeName', `the name of the ${body}`, 120)
  words(values, errors, 'lodgeNumber', `the ${body} number`, 16)
  return { values, errors }
}
// Another Node version may know fewer currencies or time zones than the one that saved them. A value that is already saved is accepted
// as it is, so it can never stop other fields being saved; only a changed value is checked against the list.
export function validateShared(input: Record<string, unknown>, saved?: SharedValues): { values: SharedValues; errors: Errors } {
  const values = Object.fromEntries(sharedFields.map((f) => [f, text(input, f)])) as SharedValues
  // The form offers these two only when they apply (the name and the join are for an installation with both bodies): left out, they keep what is saved.
  for (const f of ['sharedName', 'joinStyle'] as const) if (!(f in input)) values[f] = saved?.[f] ?? sharedDefaults[f]
  values.currency = values.currency.toUpperCase()
  const errors: Errors = {}
  if (values.currency !== saved?.currency && !currencies.includes(values.currency)) errors.currency = 'Enter a three-letter currency code, for example GBP.'
  if (values.timezone !== saved?.timezone && !timezones.includes(values.timezone)) errors.timezone = 'Choose a time zone from the list, for example Europe/London.'
  if (!(dateFormats as readonly string[]).includes(values.dateFormat)) errors.dateFormat = 'Choose one of the date formats.'
  if (!(languages as readonly string[]).includes(values.language)) errors.language = 'Choose a language from the list.'
  if (!(joinStyles as readonly string[]).includes(values.joinStyle)) errors.joinStyle = 'Choose how the blue and the red meet.'
  if (values.sharedName.length > 120) errors.sharedName = 'Use 120 characters or fewer.'
  else if (!plain(values.sharedName)) errors.sharedName = 'Use letters, numbers and ordinary punctuation only.'
  return { values, errors }
}
