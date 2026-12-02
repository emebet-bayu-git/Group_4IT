const transcriptGrades = new Set(['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'])

function positiveInteger(value) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function dateOnly(value) {
  const date = value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : String(value ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : date
}

export function validateResultTransferPayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Provide a valid student result transfer.' }
  }

  const recipientSchoolId = positiveInteger(input.recipientSchoolId)
  const studentId = positiveInteger(input.studentId)
  if (!recipientSchoolId || !studentId) {
    return { error: 'Choose a receiving school and a valid sending student.' }
  }
  if (!Array.isArray(input.periods) || input.periods.length < 1 || input.periods.length > 40) {
    return { error: 'Select between 1 and 40 archived result periods to send.' }
  }

  const periods = []
  const seenPeriods = new Set()
  for (const period of input.periods) {
    const academicYearId = positiveInteger(period?.academicYearId)
    const termId = positiveInteger(period?.termId)
    const gradeLevel = String(period?.gradeLevel || '').trim()
    if (!academicYearId || !termId || !transcriptGrades.has(gradeLevel)) {
      return { error: 'Each selected period must have a valid grade, academic year, and semester.' }
    }
    const key = `${academicYearId}:${termId}:${gradeLevel}`
    if (seenPeriods.has(key)) return { error: 'A result period can only be selected once.' }
    seenPeriods.add(key)
    periods.push({ academicYearId, termId, gradeLevel })
  }

  return { value: { recipientSchoolId, studentId, periods } }
}

export function validateTransferStudentProfile(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const fullName = String(value.fullName ?? '').trim()
  const gender = String(value.gender ?? '').trim()
  const dateOfBirth = dateOnly(value.dateOfBirth)
  const address = String(value.address ?? '').trim()
  const guardianName = String(value.guardianName ?? '').trim()
  const guardianPhone = String(value.guardianPhone ?? '').trim()
  const sourceSchoolName = String(value.sourceSchoolName ?? '').trim()
  const initialAdmissionDate = dateOnly(value.initialAdmissionDate)

  if (!fullName || fullName.length > 100
    || !['Female', 'Male'].includes(gender)
    || !dateOfBirth
    || !address || address.length > 1000
    || !guardianName || guardianName.length > 150
    || !guardianPhone || guardianPhone.length > 40 || guardianPhone.replace(/\D/g, '').length < 7
    || !sourceSchoolName || sourceSchoolName.length > 150) {
    return {
      error: 'The transfer needs a valid full name, gender, date of birth, address, guardian name, guardian phone, and source school to register a new student.',
    }
  }

  return {
    value: {
      fullName,
      gender,
      dateOfBirth,
      address,
      guardianName,
      guardianPhone,
      sourceSchoolName,
      initialAdmissionDate,
    },
  }
}
