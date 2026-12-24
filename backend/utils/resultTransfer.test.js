import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validateResultTransferPayload,
  validateReceivingTransferGuardian,
  validateTransferStudentProfile,
} from './resultTransfer.js'

test('validates transfer routing and strips client-supplied marks', () => {
  const result = validateResultTransferPayload({
    recipientSchoolId: '4',
    studentId: '12',
    periods: [{
      academicYearId: '8',
      termId: '2',
      gradeLevel: 'Grade 11',
      subjects: [{ name: 'English', total100: 100 }],
    }],
  })

  assert.deepEqual(result, {
    value: {
      recipientSchoolId: 4,
      studentId: 12,
      periods: [{ academicYearId: 8, termId: 2, gradeLevel: 'Grade 11' }],
    },
  })
})

test('rejects duplicate or invalid transfer periods', () => {
  const payload = {
    recipientSchoolId: 4,
    studentId: 12,
    periods: [
      { academicYearId: 8, termId: 2, gradeLevel: 'Grade 11' },
      { academicYearId: 8, termId: 2, gradeLevel: 'Grade 11' },
    ],
  }
  assert.match(validateResultTransferPayload(payload).error, /only be selected once/)
  assert.match(validateResultTransferPayload({
    ...payload,
    periods: [{ academicYearId: 8, termId: 2, gradeLevel: 'Grade 8' }],
  }).error, /valid grade/)
})

test('validates transfer identity and receiving registration details without requiring the sending-school guardian', () => {
  const validProfile = {
    fullName: 'Incoming Student',
    gender: 'Female',
    dateOfBirth: '2010-03-15',
    phone: '+251911111111',
    region: 'Amhara',
    zone: 'South Gondar',
    woreda: 'Debre Tabor',
    kebele: '01',
    emergencyContactName: 'Emergency Contact',
    emergencyContactPhone: '+251922222222',
    sourceSchoolName: 'Source School',
    initialAdmissionDate: '2021-09-01',
  }

  assert.deepEqual(validateTransferStudentProfile(validProfile), {
    value: {
      ...validProfile,
      phone: '0911111111',
      emergencyContactPhone: '0922222222',
      birthYear: 2002,
      age: null,
      address: '',
      houseNo: '',
      email: '',
      guardianEmail: '',
      initialAdmissionDate: '2021-09-01',
    },
  })
  assert.equal(validateTransferStudentProfile({ ...validProfile, phone: '' }).value.phone, null)
  assert.match(validateTransferStudentProfile({ ...validProfile, phone: '123' }).error, /phone number/)
  assert.match(validateTransferStudentProfile({ ...validProfile, phone: '123456789012345678901234' }).error, /phone number/)
  assert.match(validateTransferStudentProfile({ ...validProfile, dateOfBirth: '15/03/2010' }).value.dateOfBirth, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(validateTransferStudentProfile({ ...validProfile, region: '' }).error, /address and emergency contact/)
})

test('derives a missing transfer date of birth from the source birth year or age', () => {
  const profile = {
    fullName: 'Incoming Student',
    gender: 'Female',
    birthYear: 1999,
    age: 20,
    sourceSchoolName: 'Source School',
    region: 'Amhara',
    zone: 'South Gondar',
    woreda: 'Debre Tabor',
    kebele: '01',
    emergencyContactName: 'Emergency Contact',
    emergencyContactPhone: '+251922222222',
  }
  const result = validateTransferStudentProfile(profile)

  assert.equal(result.value.dateOfBirth, '2006-09-11')
  assert.equal(result.value.birthYear, 1999)
  assert.equal(result.value.age, 20)
})

test('requires a valid receiving-school guardian and local address', () => {
  const guardian = {
    guardianName: 'Local Guardian',
    guardianPhone: '+251911111111',
    relationship: 'Aunt',
    address: 'ENESSE local address',
  }
  assert.deepEqual(validateReceivingTransferGuardian(guardian), {
    value: { ...guardian, guardianPhone: '0911111111' },
  })
  assert.match(validateReceivingTransferGuardian({ ...guardian, guardianName: '' }).error, /guardian name/)
  assert.match(validateReceivingTransferGuardian({ ...guardian, guardianPhone: '555' }).error, /phone number/)
  assert.match(validateReceivingTransferGuardian({ ...guardian, relationship: '' }).error, /relationship/)
  assert.match(validateReceivingTransferGuardian({ ...guardian, address: '' }).error, /address/)
})
