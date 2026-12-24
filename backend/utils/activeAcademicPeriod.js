import { normalizeAcademicYearName } from '../../shared/ethiopianCalendar.js'

function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
}

export function normalizeSemesterNumber(value) {
  const text = normalizeText(value)
  if (/^[12]$/.test(text)) return Number(text)
  const explicitNumber = text.match(/(?:semester|semister|term)\s*([12])|([12])\s*(?:semester|semister|term)/)
  if (explicitNumber) return Number(explicitNumber[1] || explicitNumber[2])
  if (/\b(first|1st|one)\b/.test(text)) return 1
  if (/\b(second|2nd|two)\b/.test(text)) return 2
  return null
}

function isSet(value) {
  return value !== undefined && value !== null && String(value).trim() !== ''
}

function isEnabled(value) {
  return value === true || Number(value) === 1
}

function normalizeAcademicYearLabel(value) {
  const text = String(value ?? '').trim()
  const ethiopianYear = /^(\d{4})\s*(?:e\.?\s*c\.?|ethiopian calendar)$/i.exec(text)
  if (ethiopianYear) return `${ethiopianYear[1]}/${Number(ethiopianYear[1]) + 1}`
  return normalizeAcademicYearName(text)?.toLowerCase() || text.toLowerCase().replace(/\s+/g, ' ')
}

export function matchesAcademicPeriod(record, period) {
  if (!record || !isSet(period?.academicYearId)) return false

  const sectionYearId = record.academicYearId ?? record.academic_year_id
  if (isSet(sectionYearId)) {
    if (Number(sectionYearId) !== Number(period.academicYearId)) return false
  } else {
    const sectionYear = record.academicYear
      ?? record.academic_year
      ?? record.academicYearLabel
      ?? record.academic_year_label
    if (!isSet(sectionYear)
      || normalizeAcademicYearLabel(sectionYear) !== normalizeAcademicYearLabel(period.academicYear)) {
      return false
    }
  }

  const sectionTermId = record.academicTermId
    ?? record.academic_term_id
    ?? record.semesterId
    ?? record.semester_id
  if (isSet(sectionTermId) && isSet(period.termId)) {
    return Number(sectionTermId) === Number(period.termId)
  }
  if (isSet(period.termId)) {
    const sectionSemester = record.semester ?? record.term ?? record.academicSemester
    if (isSet(sectionSemester) && isSet(period.semester)) {
      const sectionNumber = normalizeSemesterNumber(sectionSemester)
      const periodNumber = normalizeSemesterNumber(period.semester)
      return sectionNumber && periodNumber
        ? sectionNumber === periodNumber
        : normalizeText(sectionSemester) === normalizeText(period.semester)
    }
  }
  return true
}

export function getAcademicPeriodHint(request) {
  const header = (name) => request?.get?.(name)
    ?? request?.headers?.[name.toLowerCase()]
  const query = request?.query ?? {}
  return {
    academicYearId: header('x-academic-year-id') ?? query.academicYearId,
    termId: header('x-academic-semester-id')
      ?? header('x-academic-term-id')
      ?? query.semesterId
      ?? query.termId,
    semester: header('x-academic-semester')
      ?? query.semester
      ?? query.semesterName,
    semesterNumber: header('x-academic-semester-number') ?? query.semesterNumber,
  }
}

export function selectAcademicTerm(terms, hint = {}) {
  const available = Array.isArray(terms) ? terms : []
  if (!available.length) return null

  if (isSet(hint.termId)) {
    const hintedTerm = available.find((term) => Number(term.termId ?? term.id) === Number(hint.termId))
    if (hintedTerm) return hintedTerm
  }

  const hintedSemesterNumber = normalizeSemesterNumber(hint.semesterNumber ?? hint.semester)
  if (hintedSemesterNumber) {
    const hintedSemester = available.find((term) =>
      normalizeSemesterNumber(term.semester ?? term.name) === hintedSemesterNumber)
    if (hintedSemester) return hintedSemester
  }

  return [...available].sort((left, right) => (
    Number(isEnabled(right.isCurrent ?? right.is_current))
      - Number(isEnabled(left.isCurrent ?? left.is_current))
    || Number(isEnabled(right.isActive ?? right.is_active))
      - Number(isEnabled(left.isActive ?? left.is_active))
    || String(right.startDate ?? right.start_date ?? '').localeCompare(
      String(left.startDate ?? left.start_date ?? '')
    )
    || Number(right.termId ?? right.id) - Number(left.termId ?? left.id)
  ))[0]
}

export async function getActiveAcademicPeriod(executor, schoolId, hint = {}, options = {}) {
  if (!schoolId) return null

  const [[year]] = await executor.execute(
    `SELECT id AS academicYearId, name AS academicYear,
            start_date AS yearStartDate, end_date AS yearEndDate
     FROM academic_years
     WHERE school_id = ? AND is_active = TRUE
     ORDER BY start_date DESC, id DESC
     LIMIT 1`,
    [schoolId]
  )
  if (!year) return null

  const [terms] = await executor.execute(
    `SELECT id AS termId, name AS semester, start_date AS startDate,
            is_active AS isActive, is_current AS isCurrent
     FROM academic_terms
     WHERE school_id = ? AND academic_year_id = ?
     ORDER BY is_current DESC, is_active DESC, start_date DESC, id DESC`,
    [schoolId, year.academicYearId]
  )
  const validYearHint = !isSet(hint.academicYearId)
    || Number(hint.academicYearId) === Number(year.academicYearId)
  const termHint = validYearHint ? hint : {}
  const term = selectAcademicTerm(terms, termHint)
  if (!term && options.requireTerm !== false) return null

  return {
    ...year,
    termId: term?.termId ?? null,
    semester: term?.semester ?? null,
    termIsActive: Number(isEnabled(term?.isActive) || isEnabled(term?.isCurrent)),
    semesterNumber: normalizeSemesterNumber(term?.semester),
  }
}
