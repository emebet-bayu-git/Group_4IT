import { normalizeSemesterNumber } from './activeAcademicPeriod.js'

function parseYearRange(value) {
  const match = String(value ?? '').match(/(\d{4})\s*(?:\/|[-\u2010-\u2015])\s*(\d{4})/)
  return match ? { startYear: Number(match[1]), endYear: Number(match[2]) } : null
}

function getYearNumber(year, field, dateField, rangeField) {
  const explicitValue = Number(year?.[field] ?? year?.[field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)])
  if (Number.isInteger(explicitValue) && explicitValue > 0) return explicitValue
  const range = parseYearRange(year?.name)
  if (range) return range[rangeField]
  const date = year?.[dateField] ?? year?.[dateField.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)]
  const dateMatch = String(date ?? '').match(/^(\d{4})/)
  return dateMatch ? Number(dateMatch[1]) : null
}

function getDateValue(value) {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''))
  return Number.isFinite(time) ? time : null
}

function byIdDescending(left, right) {
  return Number(right.id) - Number(left.id)
}

export function selectPreviousAcademicYear(years, activePeriod) {
  const candidates = (Array.isArray(years) ? years : [])
    .filter((year) => Number(year.id) !== Number(activePeriod?.academicYearId))
  const activeYear = (Array.isArray(years) ? years : []).find(
    (year) => Number(year.id) === Number(activePeriod?.academicYearId)
  ) || {
    name: activePeriod?.academicYear,
    startDate: activePeriod?.yearStartDate,
    start_date: activePeriod?.yearStartDate,
  }
  const activeStartYear = getYearNumber(activeYear, 'startYear', 'startDate', 'startYear')
  if (activeStartYear !== null) {
    const adjacentYears = candidates.filter((year) => {
      const startYear = getYearNumber(year, 'startYear', 'startDate', 'startYear')
      const endYear = getYearNumber(year, 'endYear', 'endDate', 'endYear')
      return startYear < activeStartYear
        && (endYear === activeStartYear || startYear === activeStartYear - 1)
    })
    if (adjacentYears.length) {
      return adjacentYears.sort((left, right) => (
        getYearNumber(right, 'startYear', 'startDate', 'startYear')
          - getYearNumber(left, 'startYear', 'startDate', 'startYear')
        || byIdDescending(left, right)
      ))[0]
    }
  }

  const activeStartDate = getDateValue(activeYear.startDate ?? activeYear.start_date)
  if (activeStartDate !== null) {
    const earlierYears = candidates.filter((year) => {
      const startDate = getDateValue(year.startDate ?? year.start_date)
      return startDate !== null && startDate < activeStartDate
    })
    if (earlierYears.length) {
      return earlierYears.sort((left, right) => (
        getDateValue(right.startDate ?? right.start_date)
          - getDateValue(left.startDate ?? left.start_date)
        || byIdDescending(left, right)
      ))[0]
    }
  }

  return candidates
    .filter((year) => Number(year.id) < Number(activePeriod?.academicYearId))
    .sort(byIdDescending)[0] || null
}

export function selectAcademicSemester(terms, semesterNumber) {
  return (Array.isArray(terms) ? terms : []).find((term) => (
    normalizeSemesterNumber(term.semesterNumber ?? term.semester_number) === semesterNumber
    || normalizeSemesterNumber(term.name) === semesterNumber
  )) || null
}

export function selectPreviousAcademicYearPeriod(years, terms, activePeriod) {
  const year = selectPreviousAcademicYear(years, activePeriod)
  if (!year) return null
  const yearTerms = (Array.isArray(terms) ? terms : [])
    .filter((term) => Number(term.academicYearId ?? term.academic_year_id) === Number(year.id))
  const semesterOne = selectAcademicSemester(yearTerms, 1)
  const semesterTwo = selectAcademicSemester(yearTerms, 2)
  return {
    ...year,
    id: Number(year.id),
    semesterOneTermId: semesterOne ? Number(semesterOne.id) : null,
    termId: semesterTwo ? Number(semesterTwo.id) : null,
    semesterTwoStartDate: semesterTwo?.startDate ?? semesterTwo?.start_date ?? null,
  }
}

export function selectPreviousArchivedAcademicYear(years, activePeriod) {
  const uniqueYears = [...new Map((Array.isArray(years) ? years : [])
    .map((year) => [String(year.name ?? '').trim(), year])
    .filter(([name]) => name)).values()]
  const candidates = uniqueYears.map((year, index) => {
    const range = parseYearRange(year.name)
    return {
      ...year,
      id: -(index + 1),
      startDate: range ? `${range.startYear}-01-01` : year.startDate,
    }
  })
  const previous = selectPreviousAcademicYear(candidates, activePeriod)
  return previous
    ? uniqueYears.find((year) => String(year.name).trim() === String(previous.name).trim()) || null
    : null
}
