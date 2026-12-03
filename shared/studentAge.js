import { getEthiopianDateParts, parseFlexibleDate } from './ethiopianCalendar.js'

function parseBirthYear(value) {
  const text = String(value ?? '').trim()
  if (!/^\d{4}$/.test(text)) return null
  const year = Number(text)
  return Number.isInteger(year) ? year : null
}

export function normalizeStudentBirthDetails(dateOfBirth, birthYear, asOf = new Date()) {
  const currentDate = asOf instanceof Date ? asOf : new Date(asOf)
  if (Number.isNaN(currentDate.getTime())) {
    return { valid: false, dateOfBirth: null, birthYear: null, age: null }
  }

  const parsedDate = parseFlexibleDate(dateOfBirth)
  if (!parsedDate.valid) {
    return { valid: false, dateOfBirth: null, birthYear: null, age: null }
  }
  const hasSuppliedYear = birthYear !== null && birthYear !== undefined && String(birthYear).trim() !== ''
  const suppliedYear = hasSuppliedYear ? parseBirthYear(birthYear) : null
  if (hasSuppliedYear && suppliedYear === null) {
    return { valid: false, dateOfBirth: parsedDate.date, birthYear: null, age: null }
  }

  const birthYearFromDate = parsedDate.ethiopianYear
  const gregorianYearFromDate = parsedDate.date ? Number(parsedDate.date.slice(0, 4)) : null
  const year = birthYearFromDate ?? suppliedYear
  const currentGregorianDate = currentDate.toISOString().slice(0, 10)
  const currentEthiopianYear = getEthiopianDateParts(currentGregorianDate)?.year
  if (!Number.isInteger(year) || year < 1 || year > currentEthiopianYear
    || (suppliedYear !== null && birthYearFromDate !== null
      && suppliedYear !== birthYearFromDate && suppliedYear !== gregorianYearFromDate)) {
    return { valid: false, dateOfBirth: parsedDate.date, birthYear: null, age: null }
  }

  let age
  if (parsedDate.date) {
    const birthDate = new Date(`${parsedDate.date}T00:00:00Z`)
    age = currentDate.getUTCFullYear() - birthDate.getUTCFullYear()
    if (currentDate.getUTCMonth() < birthDate.getUTCMonth()
      || (currentDate.getUTCMonth() === birthDate.getUTCMonth()
        && currentDate.getUTCDate() < birthDate.getUTCDate())) age -= 1
  } else {
    age = currentEthiopianYear - year
  }

  if (age < 0 || age > 120) {
    return { valid: false, dateOfBirth: parsedDate.date, birthYear: year, age: null }
  }
  return {
    valid: true,
    dateOfBirth: parsedDate.date,
    birthYear: year,
    age,
  }
}

export function deriveStudentDateOfBirth(dateOfBirth, birthYear, age, asOf = new Date()) {
  const parsedDate = parseFlexibleDate(dateOfBirth)
  if (!parsedDate.valid) return null
  if (parsedDate.date) return parsedDate.date

  const currentDate = asOf instanceof Date ? asOf : new Date(asOf)
  if (Number.isNaN(currentDate.getTime())) return null
  const currentEthiopianYear = getEthiopianDateParts(currentDate.toISOString().slice(0, 10))?.year
  const suppliedAge = age === null || age === undefined || String(age).trim() === ''
    ? Number.NaN
    : Number(age)
  const year = parsedDate.ethiopianYear
    ?? parseBirthYear(birthYear)
    ?? (Number.isSafeInteger(suppliedAge) && suppliedAge >= 0 && suppliedAge <= 120
      ? currentEthiopianYear - suppliedAge
      : null)
  if (!Number.isInteger(year) || year < 1 || year > currentEthiopianYear) return null

  // Use the Ethiopian new year as a stable fallback when only the year or age is known.
  return parseFlexibleDate(`1 Meskerem ${year}`).date
}

export function calculateStudentAge(dateOfBirth, birthYear, asOf = new Date()) {
  return normalizeStudentBirthDetails(dateOfBirth, birthYear, asOf).age
}
