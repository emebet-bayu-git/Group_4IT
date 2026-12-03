export function formatAcademicYearEc(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''

  const match = /^(\d{4})(?:\s*(?:\/|-|–|—)\s*\d{4})?(?:\s*E\.?\s*C\.?)?$/i.exec(text)
  return match ? `${match[1]} E.C` : text
}

export function formatAcademicPeriodEc(academicYear, semester) {
  return [formatAcademicYearEc(academicYear), semester].filter(Boolean).join(' · ')
}
