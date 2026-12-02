import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validateResultTransferPayload,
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

test('validates profile fields required to register an incoming student', () => {
  const validProfile = {
    fullName: 'Incoming Student',
    gender: 'Female',
    dateOfBirth: '2010-03-15',
    address: 'School Road',
    guardianName: 'Parent Name',
    guardianPhone: '+251911111111',
    sourceSchoolName: 'Source School',
    initialAdmissionDate: '2021-09-01',
  }

  assert.deepEqual(validateTransferStudentProfile(validProfile), {
    value: {
      ...validProfile,
      initialAdmissionDate: '2021-09-01',
    },
  })
  assert.match(validateTransferStudentProfile({
    ...validProfile,
    guardianPhone: '',
  }).error, /guardian phone/)
})
