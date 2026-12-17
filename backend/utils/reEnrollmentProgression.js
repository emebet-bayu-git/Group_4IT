export const nextGradeByGrade = { 'Grade 9': 'Grade 10', 'Grade 10': 'Grade 11', 'Grade 11': 'Grade 12' }
const priorGradeByGrade = Object.fromEntries(
  Object.entries(nextGradeByGrade).map(([grade, nextGrade]) => [nextGrade, grade])
)

export function getReEnrollmentProgression(student) {
  const academicStatus = String(student.academicStatus || '')
  const normalizedAcademicStatus = academicStatus.toLowerCase()
  const promotionStatus = student.promotionStatus
    || (normalizedAcademicStatus.startsWith('promoted to ') ? 'Promoted'
      : normalizedAcademicStatus.startsWith('repeating grade ') ? 'Retained' : null)
  const targetGradeLevel = student.targetGradeLevel || student.gradeLevel
  const priorGradeLevel = student.priorGradeLevel
    || (promotionStatus === 'Promoted' ? priorGradeByGrade[targetGradeLevel] : targetGradeLevel)
    || student.gradeLevel
  return { ...student, priorGradeLevel, targetGradeLevel, promotionStatus }
}

export function getArchivedReEnrollmentProgression(student, priorAcademicYearId) {
  if (priorAcademicYearId === null || priorAcademicYearId === undefined
    || Number(student.promotedFromYearId) !== Number(priorAcademicYearId)) {
    return null
  }
  const progression = getReEnrollmentProgression(student)
  if (!['Promoted', 'Retained'].includes(progression.promotionStatus)) return null
  const expectedTargetGrade = progression.promotionStatus === 'Promoted'
    ? nextGradeByGrade[progression.priorGradeLevel]
    : progression.priorGradeLevel
  if (!expectedTargetGrade || progression.targetGradeLevel !== expectedTargetGrade) return null
  const expectedAcademicStatus = progression.promotionStatus === 'Promoted'
    ? `Promoted to ${expectedTargetGrade}` : `Repeating ${progression.priorGradeLevel}`
  if (String(student.academicStatus || '').trim().toLowerCase()
    !== expectedAcademicStatus.toLowerCase()) {
    return null
  }
  return progression
}
