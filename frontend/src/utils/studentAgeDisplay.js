import { calculateStudentAge } from '../../../shared/studentAge.js'

export function getStudentAgeDisplay(student) {
  const calculated = calculateStudentAge(student.dateOfBirth, student.birthYear)
  if (calculated !== null) return calculated
  const stored = student.age === null || student.age === undefined || student.age === ''
    ? null
    : Number(student.age)
  return Number.isInteger(stored) && stored >= 0 && stored <= 120 ? stored : '—'
}
