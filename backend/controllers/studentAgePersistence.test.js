import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { registerStudent, updateStudent } from './dashboardController.js'
import { parseFlexibleDate } from '../../shared/ethiopianCalendar.js'
import { normalizeStudentBirthDetails } from '../../shared/studentAge.js'

const academicPeriod = {
  academicYearId: 5,
  academicYear: '2017/2018',
  termId: 7,
  semester: 'Semester 1',
  isActive: 1,
  isCurrent: 1,
}

function createConnection(onExecute) {
  return {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, parameters) => {
      if (sql.includes('FROM academic_years')) return [[academicPeriod]]
      if (sql.includes('FROM academic_terms')) return [[{
        termId: academicPeriod.termId,
        semester: academicPeriod.semester,
        isActive: 1,
        isCurrent: 1,
      }]]
      return onExecute(sql, parameters)
    },
  }
}

function mockSchoolDatabase(t, connection, existingStudent) {
  t.mock.method(pool, 'execute', async (sql) => {
    if (sql.includes('SELECT school_id, role FROM users')) {
      return [[{ school_id: 41, role: 'Registrar' }]]
    }
    if (sql.includes('SELECT name FROM academic_years')) return [[{ name: academicPeriod.academicYear }]]
    if (sql.includes('FROM academic_years')) return [[academicPeriod]]
    if (sql.includes('FROM academic_terms')) return [[{
      termId: academicPeriod.termId,
      semester: academicPeriod.semester,
      isActive: 1,
      isCurrent: 1,
    }]]
    if (sql.includes('FROM school_sections')) return [[]]
    if (sql.includes('JOIN users account')) return [[existingStudent]]
    assert.fail(`Unexpected pool query: ${sql}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
}

function createResponse() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
}

test('student registration persists server-derived age and birth year', async (t) => {
  let insertedStudent
  const connection = createConnection(async (sql, parameters) => {
    if (sql.includes('INSERT INTO users')) return [{ insertId: 501 }]
    if (sql.includes('INSERT INTO students')) {
      insertedStudent = { sql, parameters }
      return [{ affectedRows: 1 }]
    }
    return [{ affectedRows: 1 }]
  })
  mockSchoolDatabase(t, connection)
  const req = {
    user: { id: 8, role: 'Registrar' },
    body: {
      fullName: 'Student Example',
      dob: '1 Meskerem 2016',
      age: '4',
      gender: 'Female',
      phoneNumber: '+251 (9) 112-22333',
      previousSchool: 'Previous School',
      guardianName: 'Guardian',
      guardianRelation: 'Parent',
      guardianPhone: '+2517 1133-4455',
      emergencyContactName: 'Emergency',
      emergencyContactPhone: '+2519 1144-5566',
      region: 'Amhara',
      zone: 'North Zone',
      woreda: 'Bahir Dar',
      kebele: '03',
      grade: 'Grade 9',
      academicYear: academicPeriod.academicYear,
      registrationDate: '1 Meskerem 2017',
    },
    ip: '127.0.0.1',
  }
  const response = createResponse()

  await registerStudent(req, response, (error) => { throw error })

  const columns = insertedStudent.sql.match(/INSERT INTO students \(([^)]+)\)/)[1].split(',').map((column) => column.trim())
  const expectedBirth = normalizeStudentBirthDetails('1 Meskerem 2016', '')
  assert.equal(insertedStudent.parameters[columns.indexOf('dob')], expectedBirth.dateOfBirth)
  assert.equal(insertedStudent.parameters[columns.indexOf('age')], expectedBirth.age)
  assert.equal(insertedStudent.parameters[columns.indexOf('birth_year')], parseFlexibleDate('1 Meskerem 2016').ethiopianYear)
  assert.equal(insertedStudent.parameters[columns.indexOf('registration_date')], parseFlexibleDate('1 Meskerem 2017').date)
  assert.equal(insertedStudent.parameters[columns.indexOf('phone_number')], '0911222333')
  assert.equal(insertedStudent.parameters[columns.indexOf('guardian_phone')], '0711334455')
  assert.equal(insertedStudent.parameters[columns.indexOf('emergency_contact_phone')], '0911445566')
  assert.equal(response.statusCode, 201)
})

test('student updates recompute age from the updated date of birth', async (t) => {
  let updatedStudent
  const existingStudent = {
    id: 501,
    user_id: 501,
    school_id: 41,
    full_name: 'Student Example',
    accountName: 'Student Example',
    dob: '2008-01-02',
    date_of_birth: '2008-01-02',
    gender: 'Female',
    grade: 'Grade 9',
    grade_level: 'Grade 9',
    previous_school: 'Previous School',
    region: 'Amhara',
    zone: 'North Zone',
    woreda: 'Bahir Dar',
    kebele: '03',
    phone_number: '0911222333',
    guardian_name: 'Guardian',
    guardian_relation: 'Parent',
    guardian_phone: '0911333444',
    emergency_contact_name: 'Emergency',
    emergency_contact_phone: '0911444555',
    academic_year: academicPeriod.academicYear,
    registration_date: '2026-01-01',
    created_at: new Date('2026-01-01T00:00:00Z'),
    birth_year: 2008,
  }
  const connection = createConnection(async (sql, parameters) => {
    if (sql.includes('UPDATE students SET')) {
      updatedStudent = { sql, parameters }
    }
    return [{ affectedRows: 1 }]
  })
  mockSchoolDatabase(t, connection, existingStudent)
  const response = createResponse()

  await updateStudent({
    params: { id: '501' },
    user: { id: 8, role: 'Registrar' },
    body: {
      dob: '2008-07-14',
      birthYear: '2008',
      phoneNumber: '+2519 1122-2333',
      guardianPhone: '+2517 1133-4455',
      emergencyContactPhone: '+2519 1144-5566',
    },
  }, response, (error) => { throw error })

  const assignments = updatedStudent.sql.slice(updatedStudent.sql.indexOf('SET'), updatedStudent.sql.indexOf('WHERE'))
  const ageIndex = (assignments.match(/age = \?/g) || []).length
  assert.equal(ageIndex, 1)
  assert.equal(updatedStudent.parameters[4], new Date().getUTCFullYear() - 2008)
  assert.equal(updatedStudent.parameters[5], parseFlexibleDate('2008-07-14').ethiopianYear)
  assert.equal(updatedStudent.parameters[17], '0911222333')
  assert.equal(updatedStudent.parameters[22], '0711334455')
  assert.equal(updatedStudent.parameters[25], '0911445566')
  assert.equal(response.statusCode, 200)
})

test('student registration rejects invalid mobile numbers before saving', async () => {
  const response = createResponse()
  await registerStudent({
    user: { id: 8, role: 'Registrar' },
    body: {
      fullName: 'Student Example',
      dob: '1 Meskerem 2016',
      gender: 'Female',
      phoneNumber: '123456789012345678901234',
      previousSchool: 'Previous School',
      guardianName: 'Guardian',
      guardianRelation: 'Parent',
      guardianPhone: '0911333444',
      emergencyContactName: 'Emergency',
      emergencyContactPhone: '0911444555',
      region: 'Amhara',
      zone: 'North Zone',
      woreda: 'Bahir Dar',
      kebele: '03',
      grade: 'Grade 9',
      academicYear: academicPeriod.academicYear,
      registrationDate: '1 Meskerem 2017',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /Ethiopian mobile number/)
})

test('student updates reject invalid mobile numbers before saving', async (t) => {
  const existingStudent = {
    id: 501,
    user_id: 501,
    school_id: 41,
    full_name: 'Student Example',
    accountName: 'Student Example',
    dob: '2008-01-02',
    date_of_birth: '2008-01-02',
    gender: 'Female',
    grade: 'Grade 9',
    grade_level: 'Grade 9',
    previous_school: 'Previous School',
    region: 'Amhara',
    zone: 'North Zone',
    woreda: 'Bahir Dar',
    kebele: '03',
    phone_number: '0911222333',
    guardian_name: 'Guardian',
    guardian_relation: 'Parent',
    guardian_phone: '0911333444',
    emergency_contact_name: 'Emergency',
    emergency_contact_phone: '0911444555',
    academic_year: academicPeriod.academicYear,
    registration_date: '2026-01-01',
    created_at: new Date('2026-01-01T00:00:00Z'),
    birth_year: 2008,
  }
  const connection = createConnection(async () => [{ affectedRows: 1 }])
  mockSchoolDatabase(t, connection, existingStudent)
  const response = createResponse()

  await updateStudent({
    params: { id: '501' },
    user: { id: 8, role: 'Registrar' },
    body: { phoneNumber: '123456789012345678901234' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /Ethiopian mobile number/)
})
