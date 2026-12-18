const monthNames = [
  ['መስከረም', 'meskerem'],
  ['ጥቅምት', 'tikimt'],
  ['ህዳር', 'ኅዳር', 'ህዳር', 'hedar', 'hidar'],
  ['ታኅሣሥ', 'ታህሳስ', 'tahsas'],
  ['ጥር', 'tir'],
  ['የካቲት', 'yekatit'],
  ['መጋቢት', 'megabit'],
  ['ሚያዝያ', 'miazia'],
  ['ግንቦት', 'ginbot'],
  ['ሰኔ', 'sene'],
  ['ሐምሌ', 'ሀምሌ', 'hamle'],
  ['ነሐሴ', 'ነሀሴ', 'nehase'],
  ['ጳጉሜ', 'ጳጉሜን', 'pagume'],
]

const monthNumberByName = new Map(
  monthNames.flatMap((aliases, index) => aliases.map((name) => [normalizeMonthName(name), index + 1]))
)

function normalizeMonthName(value) {
  return String(value ?? '').normalize('NFC').trim().toLowerCase().replace(/[\s.,፣፤:]/g, '')
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function validGregorianDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function isEthiopianLeapYear(year) {
  return Number.isInteger(year) && year % 4 === 3
}

function ethiopianMonthLength(year, month) {
  if (month >= 1 && month <= 12) return 30
  return month === 13 ? (isEthiopianLeapYear(year) ? 6 : 5) : 0
}

function validEthiopianDate(year, month, day) {
  return Number.isInteger(year) && year >= 1
    && Number.isInteger(month) && month >= 1 && month <= 13
    && Number.isInteger(day) && day >= 1 && day <= ethiopianMonthLength(year, month)
}

function ethiopianNewYearGregorian(year) {
  const gregorianYear = year + 7
  const nextGregorianYear = gregorianYear + 1
  const nextYearIsLeap = nextGregorianYear % 4 === 0
    && (nextGregorianYear % 100 !== 0 || nextGregorianYear % 400 === 0)
  return `${gregorianYear}-09-${nextYearIsLeap ? '12' : '11'}`
}

function addUtcDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function convertEthiopianToGregorian(year, month, day) {
  const offset = (month - 1) * 30 + day - 1
  return addUtcDays(ethiopianNewYearGregorian(year), offset)
}

export function getEthiopianDateParts(gregorianDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(gregorianDate ?? '').trim())
  if (!match) return null
  const [, yearText, monthText, dayText] = match
  const gregorianYear = Number(yearText)
  const gregorianMonth = Number(monthText)
  const gregorianDay = Number(dayText)
  if (!validGregorianDate(gregorianYear, gregorianMonth, gregorianDay)) return null

  const date = new Date(`${gregorianDate}T00:00:00Z`)
  let year = gregorianYear - 7
  if (date < new Date(`${ethiopianNewYearGregorian(year)}T00:00:00Z`)) year -= 1
  const yearStart = new Date(`${ethiopianNewYearGregorian(year)}T00:00:00Z`)
  const dayOffset = Math.round((date - yearStart) / 86400000)
  return {
    year,
    month: Math.floor(dayOffset / 30) + 1,
    day: (dayOffset % 30) + 1,
  }
}

function ethiopianDateResult(year, month, day) {
  if (!validEthiopianDate(year, month, day)) {
    return { valid: false, calendar: 'ethiopian', date: null, ethiopianYear: null }
  }
  return {
    valid: true,
    calendar: 'ethiopian',
    date: convertEthiopianToGregorian(year, month, day),
    ethiopianYear: year,
  }
}

function monthNumber(value) {
  const text = String(value ?? '').trim()
  if (/^\d{1,2}$/.test(text)) return Number(text)
  return monthNumberByName.get(normalizeMonthName(text)) ?? null
}

export function parseFlexibleDate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { valid: false, calendar: null, date: null, ethiopianYear: null }
    const date = value.toISOString().slice(0, 10)
    const parts = getEthiopianDateParts(date)
    return { valid: true, calendar: 'gregorian', date, ethiopianYear: parts?.year ?? null }
  }

  const text = String(value ?? '').trim()
  if (!text) return { valid: true, calendar: null, date: null, ethiopianYear: null }
  const yearOnly = /^(\d{4})$/.exec(text)
  if (yearOnly) {
    const year = Number(yearOnly[1])
    return year >= 1
      ? { valid: true, calendar: 'ethiopian', date: null, ethiopianYear: year }
      : { valid: false, calendar: 'ethiopian', date: null, ethiopianYear: null }
  }

  const dateWithTime = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.exec(text)
  if (dateWithTime) return parseFlexibleDate(dateWithTime[1])

  const isoGregorian = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (isoGregorian) {
    const [, year, month, day] = isoGregorian
    if (!validGregorianDate(Number(year), Number(month), Number(day))) {
      return { valid: false, calendar: 'gregorian', date: null, ethiopianYear: null }
    }
    const parts = getEthiopianDateParts(text)
    return { valid: true, calendar: 'gregorian', date: text, ethiopianYear: parts.year }
  }

  const tokens = text.replace(/[,\u1363\u1364]/g, ' ').split(/[\s./-]+/).filter(Boolean)
  if (tokens.length !== 3) return { valid: false, calendar: null, date: null, ethiopianYear: null }

  let year
  let month
  let day
  if (/^\d{4}$/.test(tokens[0])) {
    year = Number(tokens[0])
    month = monthNumber(tokens[1])
    day = Number(tokens[2])
  } else if (/^\d{4}$/.test(tokens[2])) {
    year = Number(tokens[2])
    const firstMonth = monthNumber(tokens[0])
    if (monthNumberByName.has(normalizeMonthName(tokens[0]))) {
      month = firstMonth
      day = Number(tokens[1])
    } else {
      day = Number(tokens[0])
      month = monthNumber(tokens[1])
    }
  } else {
    return { valid: false, calendar: null, date: null, ethiopianYear: null }
  }

  if (!Number.isInteger(day)) return { valid: false, calendar: 'ethiopian', date: null, ethiopianYear: null }
  return ethiopianDateResult(year, month, day)
}

export function formatEthiopianDate(value) {
  const parsed = parseFlexibleDate(value)
  if (!parsed.valid || !parsed.date) return ''
  const parts = getEthiopianDateParts(parsed.date)
  return parts ? `${pad(parts.day)}/${pad(parts.month)}/${parts.year}` : ''
}

export function normalizeAcademicYearName(value) {
  const text = String(value ?? '').trim()
  const singleYear = /^(\d{4})$/.exec(text)
  if (singleYear) {
    const year = Number(singleYear[1])
    return year >= 1 && year < 9999 ? `${singleYear[1]}/${year + 1}` : null
  }
  const range = /^(\d{4})\s*(?:\/|-|–|—|to|\s+)\s*(\d{4})$/i.exec(text)
  if (!range) return null
  const [start, end] = range.slice(1).map(Number)
  return start > 0 && end > 0 ? `${range[1]}/${range[2]}` : null
}
