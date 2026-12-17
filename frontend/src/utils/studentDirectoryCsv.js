import { calculateStudentAge } from '../../../shared/studentAge.js'
import { formatEthiopianDate, getEthiopianDateParts } from '../../../shared/ethiopianCalendar.js'

export const studentCsvColumns = [
  ['Full Name', 'name'],
  ['Student ID', 'roll'],
  ['Gender', 'gender'],
  ['Age', 'age'],
  ['Date of Birth (Ethiopian)', 'dateOfBirth'],
  ['Birth Year (Ethiopian)', 'birthYear'],
  ['Previous School', 'previousSchool'],
  ['Previous Grade', 'previousGrade'],
  ['Enrolled Grade', 'className'],
  ['Previous Transcript Reference', 'previousTranscriptRef'],
  ['Address', 'address'],
  ['Region', 'region'],
  ['Zone', 'zone'],
  ['Woreda', 'woreda'],
  ['Kebele', 'kebele'],
  ['House Number', 'houseNo'],
  ['Phone', 'phoneNumber'],
  ['Email', 'email'],
  ['Guardian Name', 'guardianName'],
  ['Guardian Occupation', 'guardianOccupation'],
  ['Guardian Relation', 'guardianRelationship'],
  ['Guardian Phone', 'guardianPhone'],
  ['Guardian Home Phone', 'guardianHomePhone'],
  ['Guardian Kebele', 'guardianKebele'],
  ['Guardian Email', 'guardianEmail'],
  ['Emergency Contact Name', 'emergencyContactName'],
  ['Emergency Contact Woreda', 'emergencyContactWoreda'],
  ['Emergency Contact Kebele', 'emergencyContactKebele'],
  ['Emergency Contact Phone', 'emergencyContactPhone'],
  ['Emergency Contact Home Phone', 'emergencyContactHomePhone'],
  ['Emergency Contact Work Phone', 'emergencyContactWorkPhone'],
  ['Registration Date (Ethiopian)', 'registrationDate'],
  ['Academic Year', 'academicYear'],
  ['Section', 'section'],
  ['Status', 'status'],
]

function csvCell(value) {
  const text = value instanceof Date
    ? value.toISOString().slice(0, 10)
    : value == null ? '' : String(value)
  const safeText = /^[=+\-@]/.test(text.trimStart()) ? `'${text}` : text
  return `"${safeText.replaceAll('"', '""')}"`
}

function getStudentField(student, field) {
  const birthDate = student.dateOfBirth instanceof Date
    ? student.dateOfBirth.toISOString().slice(0, 10)
    : String(student.dateOfBirth || '').slice(0, 10)
  if (field === 'birthYear') return (birthDate && getEthiopianDateParts(birthDate)?.year) || student.birthYear || ''
  if (['dateOfBirth', 'registrationDate'].includes(field)) {
    const value = student[field]
    return formatEthiopianDate(value)
  }
  if (field === 'age') return calculateStudentAge(student.dateOfBirth, student.birthYear) ?? student.age
  return student[field]
}

export function filterStudentsForActiveAcademicYear(students, academicYear) {
  if (!academicYear) return students
  return students.filter((student) => String(student.academicYear || '') === String(academicYear))
}

export function buildStudentDirectoryCsv(students) {
  const rows = [
    studentCsvColumns.map(([header]) => header),
    ...students.map((student) => studentCsvColumns.map(([, field]) => getStudentField(student, field))),
  ]
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`
}
