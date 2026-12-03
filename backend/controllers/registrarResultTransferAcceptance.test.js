import assert from 'node:assert/strict'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import {
  acceptRegistrarIncomingResultTransfer,
  deleteRegistrarIncomingResultTransfer,
  listRegistrarIncomingResultTransfers,
  sendRegistrarStudentResults,
} from './teacherController.js'

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function createAcceptanceFixture(t, mode, transferOverrides = {}, sourceStudent = null) {
  const state = {
    transferStatus: 'Pending',
    newStudentValues: null,
    studentRecordValues: null,
    transcriptPeriods: [],
    transcriptSubjects: [],
    acceptedWith: null,
    commits: 0,
    hasArchivedTranscript: false,
    senderStudent: {
      academicStatus: 'Enrolled',
      status: 'Active',
      sectionStatus: 'Confirmed / Enrolled',
      sectionId: 10,
      section: 'A',
      enrollmentYearId: 19,
    },
    senderAccountActive: true,
    senderAccountTokenVersion: 4,
  }
  const transfer = {
    id: 100,
    senderSchoolId: 1,
    sourceStudentId: 61,
    sourceStudentName: 'Destaw',
    sourceStudentPhotoUrl: null,
    sourceStudentGender: 'Female',
    sourceStudentDateOfBirth: '2010-03-15',
    sourceStudentPhone: '+251900000111',
    sourceStudentBirthYear: 2002,
    sourceStudentAge: 16,
    sourceStudentAddress: 'Old school address',
    sourceStudentGuardianName: 'Old Sending Guardian',
    sourceStudentGuardianPhone: '+251900000000',
    sourceStudentInitialAdmissionDate: '2021-09-01',
    sourceSchoolName: 'Gimba',
    sourceSchoolIdentifier: 'GIM-01',
    status: 'Pending',
    ...transferOverrides,
  }
  const connection = {
    async beginTransaction() {},
    async commit() {
      state.commits += 1
    },
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes('SELECT id, sender_school_id AS senderSchoolId')) {
        return [[{ ...transfer, status: state.transferStatus }]]
      }
      if (query.includes('SELECT period.id AS periodId')) {
        return [[{
          periodId: 501,
          gradeLevel: 'Grade 9',
          sectionName: 'Section A',
          academicYear: '2019',
          semester: 'Semester 1',
          subjectName: 'Mathematics',
          total100: '87.50',
        }]]
      }
      if (query.includes('SELECT student.id, student.full_name AS fullName')) {
        assert.equal(mode, 'match')
        assert.deepEqual(parameters, ['70', 2])
        return [[{ id: 70, fullName: 'Destaw (ENESSE)', studentCode: 'EN-70' }]]
      }
      if (query.includes('SELECT id AS academicYearId')) {
        assert.equal(mode, 'register')
        return [[{
          academicYearId: 19,
          academicYear: '2019',
          yearStartDate: '2026-09-01',
          yearEndDate: '2027-08-31',
        }]]
      }
      if (query.includes('SELECT id AS termId')) {
        assert.equal(mode, 'register')
        return [[{
          termId: 29,
          semester: 'Semester 1',
          startDate: '2026-09-01',
          isActive: 1,
          isCurrent: 1,
        }]]
      }
      if (query.includes('SELECT id FROM users WHERE student_number')) return [[]]
      if (query.includes('INSERT INTO users')) return [{ insertId: 69 }]
      if (query.includes('INSERT INTO students (')) {
        assert.equal((query.match(/\?/g) || []).length, parameters.length)
        state.newStudentValues = parameters
        return [{ insertId: 69 }]
      }
      if (query.includes('INSERT INTO student_records')) {
        assert.equal((query.match(/\?/g) || []).length, parameters.length)
        state.studentRecordValues = parameters
        return [{ affectedRows: 1 }]
      }
      if (query.includes('FROM permanent_academic_records')) {
        return [state.hasArchivedTranscript ? [{ id: 501 }] : []]
      }
      if (query.includes('FROM prior_school_transcript_periods')) return [[]]
      if (query.includes('INSERT INTO prior_school_transcript_periods')) {
        state.transcriptPeriods.push(parameters)
        return [{ insertId: 601 }]
      }
      if (query.includes('INSERT INTO prior_school_transcript_subjects')) {
        state.transcriptSubjects.push(parameters)
        return [{ insertId: 701 }]
      }
      if (query.includes('UPDATE registrar_student_result_transfers')) {
        state.transferStatus = 'Accepted'
        state.acceptedWith = parameters
        return [{ affectedRows: 1 }]
      }
      if (query.includes('SELECT student.id, student.user_id AS userId, student.email')) {
        assert.deepEqual(parameters, [
          transfer.senderSchoolId,
          transfer.sourceStudentId,
          transfer.sourceStudentId,
          transfer.sourceStudentId,
        ])
        return [[sourceStudent || {
          id: 61,
          userId: null,
          email: 'demam@example.test',
          username: '',
          studentNumber: '',
        }]]
      }
      if (query.includes('UPDATE students')) {
        assert.deepEqual(parameters, [sourceStudent?.id || 61, transfer.senderSchoolId])
        state.senderStudent = {
          academicStatus: 'Transferred',
          status: 'Archived',
          sectionStatus: 'Transferred Out',
          sectionId: null,
          section: null,
          enrollmentYearId: null,
        }
        return [{ affectedRows: 1 }]
      }
      if (query.includes('UPDATE student_records')) return [{ affectedRows: 1 }]
      if (query.includes('UPDATE users')) {
        assert.deepEqual(parameters.slice(0, 4), [
          transfer.senderSchoolId,
          sourceStudent?.userId || 0,
          sourceStudent?.email || 'demam@example.test',
          sourceStudent?.email || 'demam@example.test',
        ])
        assert.match(query, /school_id = \?/)
        assert.match(query, /LOWER\(TRIM\(role\)\) = 'student'/)
        state.senderAccountActive = false
        state.senderAccountTokenVersion += 1
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected transfer acceptance query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 2 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  if (mode === 'register') {
    t.mock.method(bcrypt, 'hash', async () => 'temporary-password-hash')
  }
  return state
}

function validRegistrationBody(overrides = {}) {
  return {
    mode: 'register',
    fullName: 'Client-supplied name',
    gender: 'Male',
    dateOfBirth: '2012-01-01',
    studentPhone: '+251922222222',
    email: '',
    region: 'Amhara',
    zone: 'South Gondar',
    woreda: 'Debre Tabor',
    kebele: '01',
    houseNo: '12',
    guardianName: 'New ENESSE Guardian',
    guardianPhone: '+251911111111',
    guardianEmail: '',
    guardianRelationship: 'Aunt',
    localAddress: 'New ENESSE local address',
    emergencyContactName: 'Local Emergency Contact',
    emergencyContactPhone: '+251933333333',
    ...overrides,
  }
}

test('new-student transfer registration rejects missing receiving-school guardian details', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Invalid guardian details must be rejected before database access.'))
  t.mock.method(pool, 'getConnection', async () => assert.fail('Invalid guardian details must not start a transaction.'))
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: { mode: 'register' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /local guardian name, phone number, relationship, and address/)
})

test('new-student transfer registration requires standard locality and emergency contact fields', async (t) => {
  const state = createAcceptanceFixture(t, 'register')
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: validRegistrationBody({ region: '' }),
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /required receiving-school address and emergency contact/)
  assert.equal(state.newStudentValues, null)
  assert.equal(state.commits, 0)
})

test('registering and accepting preserves transferred identity, saves the new guardian photos, and imports marks', async (t) => {
  const state = createAcceptanceFixture(t, 'register')
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: validRegistrationBody({ studentPhone: '' }),
    file: { filename: 'receiving-photo.png', path: 'uploads/students/receiving-photo.png' },
    parentPhotoFile: { filename: 'receiving-guardian.png', path: 'uploads/students/receiving-guardian.png' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.student.id, 69)
  assert.deepEqual(state.newStudentValues.slice(2, 7), [
    'Destaw',
    null,
    '2010-03-15',
    '2010-03-15',
    'Female',
  ])
  assert.equal(state.newStudentValues[7], 16)
  assert.equal(state.newStudentValues[8], 2002)
  assert.equal(state.newStudentValues[13], 'Gimba')
  assert.deepEqual(state.newStudentValues.slice(14, 21), [
    'Amhara',
    'South Gondar',
    'Debre Tabor',
    '01',
    '12',
    '+251900000111',
    '+251900000111',
  ])
  assert.deepEqual(state.newStudentValues.slice(21, 30), [
    'New ENESSE Guardian',
    'Aunt',
    'Aunt',
    '+251911111111',
    null,
    'Local Emergency Contact',
    '+251933333333',
    '+251911111111',
    'New ENESSE local address',
  ])
  assert.equal(state.newStudentValues[30], '/uploads/students/receiving-photo.png')
  assert.equal(state.newStudentValues[31], '/uploads/students/receiving-guardian.png')
  assert.deepEqual(state.studentRecordValues.slice(3, 8), [
    '+251900000111',
    'New ENESSE Guardian',
    'Aunt',
    '+251911111111',
    null,
  ])
  assert.equal(state.studentRecordValues[8], 'New ENESSE local address')
  assert.equal(state.studentRecordValues[10], '/uploads/students/receiving-photo.png')
  assert.equal(state.transcriptPeriods.length, 1)
  assert.deepEqual(state.transcriptPeriods[0].slice(0, 8), [
    2, 69, 'Gimba', 'GIM-01', 'Grade 9', 'Section A', '2019', 'Semester 1',
  ])
  assert.deepEqual(state.transcriptSubjects, [[601, 'Mathematics', 87.5]])
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.senderStudent.academicStatus, 'Transferred')
  assert.equal(state.senderAccountActive, false)
  assert.deepEqual(state.acceptedWith, [69, 8, 100, 2])
  assert.equal(state.commits, 1)
})

test('registering and accepting derives the missing date of birth from the source birth year', async (t) => {
  const state = createAcceptanceFixture(t, 'register', { sourceStudentDateOfBirth: null })
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: validRegistrationBody({ dateOfBirth: '' }),
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.newStudentValues[4], '2009-09-11')
  assert.equal(state.transcriptSubjects.length, 1)
  assert.equal(state.transferStatus, 'Accepted')
  assert.deepEqual(state.senderStudent, {
    academicStatus: 'Transferred',
    status: 'Archived',
    sectionStatus: 'Transferred Out',
    sectionId: null,
    section: null,
    enrollmentYearId: null,
  })
  assert.equal(state.senderAccountActive, false)
  assert.equal(state.senderAccountTokenVersion, 5)
  assert.equal(state.commits, 1)
})

test('registering a transfer does not require a student phone when neither school has one', async (t) => {
  const state = createAcceptanceFixture(t, 'register', { sourceStudentPhone: null })
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: validRegistrationBody({ studentPhone: '' }),
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.newStudentValues[19], null)
  assert.equal(state.newStudentValues[20], null)
  assert.equal(state.studentRecordValues[3], null)
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.senderAccountActive, false)
  assert.equal(state.commits, 1)
})

test('registering from JSON without a photo persists the student and guardian without requiring req.file', async (t) => {
  const state = createAcceptanceFixture(t, 'register')
  const response = createResponse()
  const body = JSON.stringify(validRegistrationBody())

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body,
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.newStudentValues[30], null)
  assert.equal(state.newStudentValues[31], null)
  assert.equal(state.studentRecordValues[10], null)
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.commits, 1)
})

test('removes an uploaded photo when acceptance rolls back after a database conflict', async (t) => {
  const state = createAcceptanceFixture(t, 'register')
  state.hasArchivedTranscript = true
  const response = createResponse()
  const uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'sims-transfer-photo-'))
  const photoPath = path.join(uploadDirectory, 'student.png')
  const parentPhotoPath = path.join(uploadDirectory, 'guardian.png')
  await writeFile(photoPath, Buffer.from('test image'))
  await writeFile(parentPhotoPath, Buffer.from('guardian image'))
  t.after(() => rm(uploadDirectory, { recursive: true, force: true }))

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: validRegistrationBody(),
    file: { filename: 'student.png', path: photoPath },
    parentPhotoFile: { filename: 'guardian.png', path: parentPhotoPath },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 409)
  assert.equal(state.commits, 0)
  await assert.rejects(access(photoPath), { code: 'ENOENT' })
  await assert.rejects(access(parentPhotoPath), { code: 'ENOENT' })
})

test('matching an existing receiving-school student still accepts without local guardian fields', async (t) => {
  const state = createAcceptanceFixture(t, 'match')
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: { mode: 'match', studentId: '70' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.student.id, 70)
  assert.equal(state.newStudentValues, null)
  assert.equal(state.studentRecordValues, null)
  assert.equal(state.transcriptPeriods.length, 1)
  assert.equal(state.transcriptSubjects.length, 1)
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.senderAccountActive, false)
  assert.equal(state.commits, 1)
})

test('accepting a transfer resolves the source student when its stored ID is the linked user ID', async (t) => {
  const state = createAcceptanceFixture(
    t,
    'match',
    { sourceStudentId: 79 },
    {
      id: 62,
      userId: 79,
      email: 'demam@example.test',
      username: 'demam.ayale',
      studentNumber: 'GIM-79',
    }
  )
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: { mode: 'match', studentId: '70' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.senderStudent.status, 'Archived')
  assert.equal(state.senderStudent.academicStatus, 'Transferred')
  assert.equal(state.senderStudent.sectionStatus, 'Transferred Out')
  assert.equal(state.senderAccountActive, false)
  assert.equal(state.senderAccountTokenVersion, 5)
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.commits, 1)
})

test('accepting demam ayale student 79 archives the exact source-school student record', async (t) => {
  const state = createAcceptanceFixture(
    t,
    'match',
    { sourceStudentId: 79 },
    {
      id: 79,
      userId: 80,
      email: 'demam@example.test',
      username: 'demam.ayale',
      studentNumber: 'GIM-79',
    }
  )
  const response = createResponse()

  await acceptRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    body: { mode: 'match', studentId: '70' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.senderStudent.status, 'Archived')
  assert.equal(state.senderStudent.academicStatus, 'Transferred')
  assert.equal(state.senderStudent.sectionStatus, 'Transferred Out')
  assert.equal(state.senderAccountActive, false)
  assert.equal(state.senderAccountTokenVersion, 5)
  assert.equal(state.transferStatus, 'Accepted')
  assert.equal(state.commits, 1)
})

test('sending a transfer snapshots the source date of birth and derived birth year', async (t) => {
  let insertedTransferValues
  let committed = false
  const sourceState = {
    student: {
      status: 'Active',
      academicStatus: 'Enrolled',
      sectionStatus: 'Confirmed / Enrolled',
      sectionId: 10,
      section: 'A',
      enrollmentYearId: 19,
    },
    studentRecord: { status: 'Active', section: 'Section A' },
    account: { isActive: true, tokenVersion: 4 },
  }
  const connection = {
    async beginTransaction() {},
    async commit() { committed = true },
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes("SELECT id, name FROM schools WHERE id = ? AND status = 'active'")) {
        return [[{ id: 2, name: 'Gimba' }]]
      }
      if (query.includes('SELECT name, code FROM schools')) {
        return [[{ name: 'ENESSE', code: 'ENE-01' }]]
      }
      if (query.includes('SELECT student.id, student.user_id AS userId')) {
        assert.deepEqual(parameters, [1, 79, 79, 79])
        return [[{
          id: 62,
          userId: 79,
          fullName: 'Destaw',
          studentNumber: 'SRC-61',
          photoUrl: null,
          gender: 'Female',
          dateOfBirth: '2010-03-15',
          birthYear: null,
          age: 15,
          phone: null,
          address: null,
          guardianName: 'Sending Guardian',
          guardianPhone: '0912345678',
          initialAdmissionDate: '2021-09-01',
        }]]
      }
      if (query.includes('FROM permanent_academic_records record')) {
        return [[{
          academicYearId: 19,
          termId: 29,
          gradeLevel: 'Grade 9',
          sectionName: 'A',
          academicYear: '2019',
          semester: 'Semester 1',
          subject: 'Mathematics',
          total100: 88,
        }]]
      }
      if (query.includes('INSERT INTO registrar_student_result_transfers')) {
        insertedTransferValues = parameters
        assert.equal((query.match(/\?/g) || []).length, parameters.length)
        return [{ insertId: 100 }]
      }
      if (query.includes('INSERT INTO registrar_student_result_transfer_periods')) {
        return [{ insertId: 501 }]
      }
      if (query.includes('INSERT INTO registrar_student_result_transfer_subjects')) {
        return [{ insertId: 601 }]
      }
      if (query.includes('UPDATE students')) {
        assert.deepEqual(parameters, [62, 1])
        sourceState.student = {
          status: 'Archived',
          academicStatus: 'Transferred',
          sectionStatus: 'Transferred Out',
          sectionId: null,
          section: null,
          enrollmentYearId: null,
        }
        return [{ affectedRows: 1 }]
      }
      if (query.includes('UPDATE student_records')) {
        assert.deepEqual(parameters.slice(0, 2), [1, 79])
        sourceState.studentRecord = { status: 'Archived', section: null }
        return [{ affectedRows: 1 }]
      }
      if (query.includes('UPDATE users')) {
        assert.deepEqual(parameters.slice(0, 2), [1, 79])
        assert.match(query, /school_id = \?/)
        assert.match(query, /LOWER\(TRIM\(role\)\) = 'student'/)
        sourceState.account.isActive = false
        sourceState.account.tokenVersion += 1
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected send transfer query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 1 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await sendRegistrarStudentResults({
    body: {
      recipientSchoolId: 2,
      studentId: 79,
      periods: [{ academicYearId: 19, termId: 29, gradeLevel: 'Grade 9' }],
    },
    user: { id: 5, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.equal(committed, true)
  assert.equal(insertedTransferValues[2], 62)
  assert.equal(insertedTransferValues[7], '2010-03-15')
  assert.equal(insertedTransferValues[8], null)
  assert.equal(insertedTransferValues[9], 2002)
  assert.equal(insertedTransferValues[10], 15)
  assert.deepEqual(sourceState, {
    student: {
      status: 'Archived',
      academicStatus: 'Transferred',
      sectionStatus: 'Transferred Out',
      sectionId: null,
      section: null,
      enrollmentYearId: null,
    },
    studentRecord: { status: 'Archived', section: null },
    account: { isActive: false, tokenVersion: 5 },
  })
})

test('sending a transfer derives a missing source date of birth from the recorded birth year', async (t) => {
  let insertedTransferValues
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes("SELECT id, name FROM schools WHERE id = ? AND status = 'active'")) {
        return [[{ id: 2, name: 'ENESSE' }]]
      }
      if (query.includes('SELECT name, code FROM schools')) return [[{ name: 'Gimba', code: 'GIM-01' }]]
      if (query.includes('SELECT student.id, student.user_id AS userId')) {
        return [[{
          id: 61,
          userId: 61,
          fullName: 'Destaw',
          studentNumber: 'SRC-61',
          photoUrl: null,
          gender: 'Female',
          dateOfBirth: null,
          birthYear: 1999,
          age: 20,
          phone: null,
          address: null,
          guardianName: null,
          guardianPhone: null,
          initialAdmissionDate: null,
        }]]
      }
      if (query.includes('FROM permanent_academic_records record')) {
        return [[{
          academicYearId: 19,
          termId: 29,
          gradeLevel: 'Grade 9',
          sectionName: 'A',
          academicYear: '2019',
          semester: 'Semester 1',
          subject: 'Mathematics',
          total100: 88,
        }]]
      }
      if (query.includes('INSERT INTO registrar_student_result_transfers')) {
        insertedTransferValues = parameters
        assert.equal((query.match(/\?/g) || []).length, parameters.length)
        return [{ insertId: 100 }]
      }
      if (query.includes('INSERT INTO registrar_student_result_transfer_periods')) return [{ insertId: 501 }]
      if (query.includes('INSERT INTO registrar_student_result_transfer_subjects')) return [{ insertId: 601 }]
      if (query.includes('UPDATE students') || query.includes('UPDATE student_records') || query.includes('UPDATE users')) {
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected send transfer query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 1 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await sendRegistrarStudentResults({
    body: {
      recipientSchoolId: 2,
      studentId: 61,
      periods: [{ academicYearId: 19, termId: 29, gradeLevel: 'Grade 9' }],
    },
    user: { id: 5, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.equal(insertedTransferValues[7], '2006-09-11')
  assert.equal(insertedTransferValues[9], 1999)
  assert.equal(insertedTransferValues[10], 20)
})

test('incoming transfer payload exposes source date of birth, birth year, and age', async (t) => {
  const row = {
    transferId: 100,
    status: 'Pending',
    sourceStudentName: 'Destaw',
    sourceStudentNumber: 'SRC-61',
    sourceStudentPhotoUrl: '/uploads/students/source.png',
    sourceStudentGender: 'Female',
    sourceStudentDateOfBirth: null,
    sourceStudentPhone: '',
    sourceStudentBirthYear: 2002,
    sourceStudentAge: 15,
    sourceStudentAddress: 'Sending address',
    sourceStudentGuardianName: 'Sending guardian',
    sourceStudentGuardianPhone: '0912345678',
    sourceStudentInitialAdmissionDate: '2021-09-01',
    sourceSchoolName: 'ENESSE',
    sourceSchoolIdentifier: 'ENE-01',
    sentAt: '2026-12-01T10:00:00.000Z',
    acceptedAt: null,
    recipientStudentName: '',
    recipientStudentNumber: '',
    periodId: 501,
    gradeLevel: 'Grade 9',
    sectionName: 'A',
    academicYear: '2019',
    semester: 'Semester 1',
    subjectName: 'Mathematics',
    total100: 88,
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 2 }]]
    if (query.includes('SELECT transfer.id AS transferId')) return [[row]]
    assert.fail(`Unexpected incoming transfer query: ${query}`)
  })
  const response = createResponse()

  await listRegistrarIncomingResultTransfers({
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.body.transfers[0].sourceStudentDateOfBirth, '2009-09-11')
  assert.equal(response.body.transfers[0].sourceStudentBirthYear, 2002)
  assert.equal(response.body.transfers[0].sourceStudentAge, 15)
})

test('deletes a pending incoming transfer within the Registrar receiving school', async (t) => {
  let committed = false
  let deleted = false
  let released = false
  const connection = {
    async beginTransaction() {},
    async commit() { committed = true },
    async rollback() { assert.fail('A valid pending transfer should commit.') },
    release() { released = true },
    async execute(query, parameters) {
      if (query.includes('SELECT id, status FROM registrar_student_result_transfers')) {
        assert.deepEqual(parameters, ['100', 2])
        return [[{ id: 100, status: 'Pending' }]]
      }
      if (query.includes('DELETE FROM registrar_student_result_transfers')) {
        assert.match(query, /recipient_school_id = \? AND status = 'Pending'/)
        assert.deepEqual(parameters, ['100', 2])
        deleted = true
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected incoming transfer delete query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 2 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await deleteRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, {
    message: 'Pending incoming transfer request deleted.',
    transferId: 100,
  })
  assert.equal(deleted, true)
  assert.equal(committed, true)
  assert.equal(released, true)
})

test('does not expose or delete an incoming transfer owned by another school', async (t) => {
  let deleted = false
  const connection = {
    async beginTransaction() {},
    async commit() { assert.fail('An out-of-scope transfer must not commit.') },
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes('SELECT id, status FROM registrar_student_result_transfers')) {
        assert.deepEqual(parameters, ['100', 2])
        return [[]]
      }
      if (query.includes('DELETE FROM registrar_student_result_transfers')) deleted = true
      assert.fail(`Unexpected out-of-scope transfer query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 2 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await deleteRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 404)
  assert.match(response.body.message, /not found/)
  assert.equal(deleted, false)
})

test('protects accepted transfer records from deletion', async (t) => {
  let deleted = false
  const connection = {
    async beginTransaction() {},
    async commit() { assert.fail('An accepted transfer must not commit a deletion.') },
    async rollback() {},
    release() {},
    async execute(query) {
      if (query.includes('SELECT id, status FROM registrar_student_result_transfers')) {
        return [[{ id: 100, status: 'Accepted' }]]
      }
      if (query.includes('DELETE FROM registrar_student_result_transfers')) deleted = true
      assert.fail(`Unexpected accepted transfer query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 2 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await deleteRegistrarIncomingResultTransfer({
    params: { transferId: '100' },
    user: { id: 8, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 409)
  assert.match(response.body.message, /Only pending/)
  assert.equal(deleted, false)
})
