// Lodge settings as the form holds them: every value is text. Checked on the server, with what the platform knows (Intl).
export const fields = ['lodgeName', 'lodgeNumber', 'jurisdiction', 'currency', 'financialYearStartMonth', 'financialYearStartDay', 'timezone', 'dateFormat', 'language'] as const
export type Field = (typeof fields)[number]
export type Values = Record<Field, string>
export type Errors = Partial<Record<Field, string>>

// The two looks of the whole installation (#97). They are Akrogon's own: a value outside this list is refused, and no colour or code is ever stored.
export const looks = ['full', 'original'] as const
export type Look = (typeof looks)[number]
export const isLook = (value: unknown): value is Look => (looks as readonly unknown[]).includes(value)

export const dateFormats = ['d MMMM yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd'] as const
// The interface is in British English only for now (docs/architecture.md, Languages).
export const languages = ['en-GB'] as const
export const currencies = Intl.supportedValuesOf('currency')
export const timezones = ['UTC', ...Intl.supportedValuesOf('timeZone')]
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] // 29 February is not a usable start of a year

export const defaults: Values = {
  lodgeName: '', lodgeNumber: '', jurisdiction: '', currency: 'GBP', financialYearStartMonth: '1', financialYearStartDay: '1',
  timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB',
}

const text = (input: Record<string, unknown>, field: Field) => (typeof input[field] === 'string' ? input[field].normalize('NFC').trim() : '')
const plain = (value: string) => !/\p{C}/u.test(value) // no control or invisible formatting characters

// Another Node version may know fewer currencies or time zones than the one that saved them. A value that is already saved is accepted
// as it is, so it can never stop other fields being saved; only a changed value is checked against the list.
export function validate(input: Record<string, unknown>, saved?: Values): { values: Values; errors: Errors } {
  const values = Object.fromEntries(fields.map((f) => [f, text(input, f)])) as Values
  values.currency = values.currency.toUpperCase()
  const errors: Errors = {}
  const words = (field: Field, label: string, max: number) => {
    if (!values[field]) errors[field] = `Enter ${label}.`
    else if (values[field].length > max) errors[field] = `Use ${max} characters or fewer.`
    else if (!plain(values[field])) errors[field] = 'Use letters, numbers and ordinary punctuation only.'
  }
  words('lodgeName', 'the name of the lodge', 120)
  words('lodgeNumber', 'the lodge number', 16)
  words('jurisdiction', 'the jurisdiction, for example the name of the Grand Lodge', 120)
  if (values.currency !== saved?.currency && !currencies.includes(values.currency)) errors.currency = 'Enter a three-letter currency code, for example GBP.'
  const month = Number(values.financialYearStartMonth), day = Number(values.financialYearStartDay)
  if (!/^\d{1,2}$/.test(values.financialYearStartMonth) || month < 1 || month > 12) errors.financialYearStartMonth = 'Choose a month.'
  if (!/^\d{1,2}$/.test(values.financialYearStartDay) || day < 1 || (!errors.financialYearStartMonth && day > MONTH_DAYS[month - 1]!)) errors.financialYearStartDay = 'Enter a day that exists in that month.'
  if (values.timezone !== saved?.timezone && !timezones.includes(values.timezone)) errors.timezone = 'Choose a time zone from the list, for example Europe/London.'
  if (!(dateFormats as readonly string[]).includes(values.dateFormat)) errors.dateFormat = 'Choose one of the date formats.'
  if (!(languages as readonly string[]).includes(values.language)) errors.language = 'Choose a language from the list.'
  return { values, errors }
}
