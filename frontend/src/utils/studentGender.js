function normalizeGender(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'male' || normalized === 'm') return 'Male'
  if (normalized === 'female' || normalized === 'f') return 'Female'
  return ''
}

export function normalizeStudentGender(student) {
  return normalizeGender(student.gender) || normalizeGender(student.sex)
}
