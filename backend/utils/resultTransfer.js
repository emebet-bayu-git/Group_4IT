import { parseFlexibleDate } from '../../shared/ethiopianCalendar.js'
import { deriveStudentDateOfBirth } from '../../shared/studentAge.js'

const transcriptGrades = new Set(['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'])

function positiveInteger(value) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function dateOnly(value) {
  const parsed = parseFlexibleDate(value)
  return parsed.valid ? parsed.date : null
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
  const resolvedDateOfBirth = deriveStudentDateOfBirth(value.dateOfBirth, value.birthYear, value.age)
  const dateOfBirth = dateOnly(resolvedDateOfBirth)
  const parsedBirthDate = parseFlexibleDate(resolvedDateOfBirth)
  const suppliedBirthYear = value.birthYear === null || value.birthYear === undefined || value.birthYear === ''
    ? Number.NaN
    : Number(value.birthYear)
  const suppliedAge = value.age === null || value.age === undefined || value.age === ''
    ? Number.NaN
    : Number(value.age)
  const address = String(value.address ?? '').trim()
  const phone = String(value.phone ?? '').trim()
  const region = String(value.region ?? '').trim()
  const zone = String(value.zone ?? '').trim()
  const woreda = String(value.woreda ?? '').trim()
  const kebele = String(value.kebele ?? '').trim()
  const houseNo = String(value.houseNo ?? '').trim()
  const emergencyContactName = String(value.emergencyContactName ?? '').trim()
  const emergencyContactPhone = String(value.emergencyContactPhone ?? '').trim()
  const email = String(value.email ?? '').trim()
  const guardianEmail = String(value.guardianEmail ?? '').trim()
  const sourceSchoolName = String(value.sourceSchoolName ?? '').trim()
  const initialAdmissionDate = dateOnly(value.initialAdmissionDate)

  if (!fullName || fullName.length > 100
    || !['Female', 'Male'].includes(gender)
    || !dateOfBirth
    || address.length > 1000
    || (email && (email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    || (guardianEmail && (guardianEmail.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)))
    || !sourceSchoolName || sourceSchoolName.length > 150) {
    return {
      error: 'Enter a valid student name, gender, and date of birth to register a new student.',
    }
  }

  if (phone && (phone.length > 40 || phone.replace(/\D/g, '').length < 7)) {
    return { error: 'Enter a valid student phone number or leave it blank.' }
  }

  if ([region, zone, woreda, kebele, emergencyContactName].some((field) => !field || field.length > 100)
    || houseNo.length > 40
    || !emergencyContactPhone || emergencyContactPhone.length > 40
    || emergencyContactPhone.replace(/\D/g, '').length < 7) {
    return { error: 'Complete the required receiving-school address and emergency contact details.' }
  }

  return {
    value: {
      fullName,
      gender,
      dateOfBirth,
      birthYear: Number.isSafeInteger(suppliedBirthYear) && suppliedBirthYear > 0
        ? suppliedBirthYear
        : parsedBirthDate.ethiopianYear,
      age: Number.isSafeInteger(suppliedAge) && suppliedAge >= 0 && suppliedAge <= 150
        ? suppliedAge
        : null,
      address,
      phone: phone || null,
      email,
      guardianEmail,
      region,
      zone,
      woreda,
      kebele,
      houseNo,
      emergencyContactName,
      emergencyContactPhone,
      sourceSchoolName,
      initialAdmissionDate,
    },
  }
}

export function validateReceivingTransferGuardian(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const guardianName = typeof value.guardianName === 'string' ? value.guardianName.trim() : ''
  const guardianPhone = typeof value.guardianPhone === 'string' ? value.guardianPhone.trim() : ''
  const relationship = typeof value.relationship === 'string' ? value.relationship.trim() : ''
  const address = typeof value.address === 'string' ? value.address.trim() : ''

  if (!guardianName || guardianName.length > 150
    || !guardianPhone || guardianPhone.length > 40 || guardianPhone.replace(/\D/g, '').length < 7
    || !relationship || relationship.length > 50
    || !address || address.length > 1000) {
    return {
      error: 'Enter a valid local guardian name, phone number, relationship, and address.',
    }
  }

  return {
    value: { guardianName, guardianPhone, relationship, address },
  }
}
