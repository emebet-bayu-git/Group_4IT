import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { pool } from '../config/db.js'
import {
  bulkImportStudents,
  downloadStudentImportTemplate,
  parseStudentBulkFile,
  validateStudentBulkRow,
} from './dashboardController.js'

const requiredHeaders = [
  'Full Name',
  'Date of Birth (YYYY-MM-DD)',
  'Gender (Female/Male)',
  'Enrolled Grade',
  'Previous School',
  'Region',
  'Zone',
  'Woreda',
  'Kebele',
  'Phone Number',
  'Guardian Name',
  'Guardian Relation',
  'Guardian Phone',
  'Emergency Contact Name',
  'Emergency Contact Phone',
  'Academic Year',
]

const requiredRow = [
  'ሚካኤል, "M"',
  '2008-01-02',
  'f',
  'Grade 9',
  'Previous School',
  'Amhara',
  'North Zone',
  'Bahir Dar',
  '03',
  '+251911234567',
  'Guardian',
  'Parent',
  '0911222333',
  'Emergency Person',
  '0911333444',
  '2017',
]

test('parses CSV headers and quoted Ethiopic student values', async () => {
  const quote = (value) => `"${String(value).replaceAll('"', '""')}"`
  const buffer = Buffer.from(`\uFEFF${requiredHeaders.map(quote).join(',')}\r\n${requiredRow.map(quote).join(',')}\r\n`)

  const [parsed] = await parseStudentBulkFile({ originalname: 'students.csv', buffer })

  assert.equal(parsed.row, 2)
  assert.equal(parsed.raw.full_name, 'ሚካኤል, "M"')
  assert.equal(parsed.raw.kebele, '03')
  assert.equal(parsed.raw.grade, 'Grade 9')
})

test('parses Excel date cells and validates imported registration data', async () => {
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet('Students')
  worksheet.addRow(requiredHeaders)
  worksheet.addRow(requiredRow.map((value, index) => index === 1 ? new Date('2008-01-02T00:00:00Z') : value))
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())

  const [parsed] = await parseStudentBulkFile({ originalname: 'students.xlsx', buffer })
  const { student, errors } = validateStudentBulkRow(parsed.raw, {
    academicOptions: { years: ['2017'], sections: [] },
    activeAcademicYear: '2017',
  })

  assert.equal(parsed.raw.dob, '2008-01-02')
  assert.deepEqual(errors, [])
  assert.equal(student.gender, 'Female')
  assert.equal(student.age, new Date().getUTCFullYear() - 2008
    - (new Date().getUTCMonth() < 0 ? 1 : 0))
  assert.equal(student.birth_year, 2000)
})

test('rejects invalid phone formats and imports outside the active academic year', () => {
  const raw = {
    full_name: 'Student',
    dob: '2008-01-02',
    gender: 'Female',
    age: '',
    birth_year: '',
    grade: 'Grade 9',
    previous_school: 'Previous School',
    region: 'Amhara',
    zone: 'North Zone',
    woreda: 'Bahir Dar',
    kebele: '03',
    phone_number: '123',
    email: '',
    guardian_name: 'Guardian',
    guardian_relation: 'Parent',
    guardian_phone: '0911222333',
    guardian_email: '',
    emergency_contact_name: 'Emergency Person',
    emergency_contact_phone: '0911333444',
    academic_year: '2016',
  }
  const { errors } = validateStudentBulkRow(raw, {
    academicOptions: { years: ['2016', '2017'], sections: [] },
    activeAcademicYear: '2017',
  })

  assert.ok(errors.some((error) => error.includes('Phone Number')))
  assert.ok(errors.some((error) => error.includes('active academic year')))
})

test('derives bulk-import age from a birth year when date of birth is blank', () => {
  const { student, errors } = validateStudentBulkRow({
    full_name: 'Student',
    dob: '',
    birth_year: '2008',
    gender: 'Female',
    grade: 'Grade 9',
    previous_school: 'Previous School',
    region: 'Amhara',
    zone: 'North Zone',
    woreda: 'Bahir Dar',
    kebele: '03',
    phone_number: '0911222333',
    guardian_name: 'Guardian',
    guardian_relation: 'Parent',
    guardian_phone: '0911333444',
    emergency_contact_name: 'Emergency Person',
    emergency_contact_phone: '0911444555',
    academic_year: '2017',
  }, {
    academicOptions: { years: ['2017'], sections: [] },
    activeAcademicYear: '2017',
  })

  assert.deepEqual(errors, [])
  assert.equal(student.dob, null)
  assert.equal(student.birth_year, 2008)
  assert.equal(student.age, 11)
})

test('parses Ethiopian dates in bulk rows before deriving the imported age', () => {
  const { student, errors } = validateStudentBulkRow({
    full_name: 'Student',
    dob: '1/01/2016',
    birth_year: '',
    gender: 'Female',
    grade: 'Grade 9',
    previous_school: 'Previous School',
    region: 'Amhara',
    zone: 'North Zone',
    woreda: 'Bahir Dar',
    kebele: '03',
    phone_number: '0911222333',
    guardian_name: 'Guardian',
    guardian_relation: 'Parent',
    guardian_phone: '0911333444',
    emergency_contact_name: 'Emergency Person',
    emergency_contact_phone: '0911444555',
    academic_year: '2017',
  }, {
    academicOptions: { years: ['2017'], sections: [] },
    activeAcademicYear: '2017',
  })

  assert.deepEqual(errors, [])
  assert.equal(student.dob, '2023-09-12')
  assert.equal(student.birth_year, 2016)
})

test('downloads an XLSX template with Ethiopian registration fields', async () => {
  const response = {
    headers: {},
    set(headers) { this.headers = headers },
    send(body) { this.body = body; return this },
  }
  await downloadStudentImportTemplate({ query: {} }, response, (error) => { throw error })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.body)
  const headers = workbook.worksheets[0].getRow(1).values

  assert.match(response.headers['Content-Disposition'], /\.xlsx/)
  assert.ok(headers.includes('Guardian Occupation (optional)'))
  assert.ok(headers.includes('Emergency Contact Work Phone (optional)'))
  assert.ok(headers.includes('Previous Transcript Reference (optional)'))
})

test('downloads a UTF-8 CSV template with the same registration columns', async () => {
  const response = {
    headers: {},
    set(headers) { this.headers = headers },
    send(body) { this.body = body; return this },
  }
  await downloadStudentImportTemplate({ query: { format: 'csv' } }, response, (error) => { throw error })

  assert.match(response.headers['Content-Disposition'], /\.csv/)
  assert.ok(response.body.startsWith('\uFEFF'))
  assert.match(response.body, /"Guardian Occupation \(optional\)"/)
  assert.match(response.body, /"Emergency Contact Work Phone \(optional\)"/)
})

test('imports valid CSV rows in school-scoped transactions and reports invalid rows', async (t) => {
  const headers = [
    ...requiredHeaders,
    'Previous Grade (optional)',
    'Previous Transcript Reference (optional)',
    'Guardian Occupation (optional)',
    'Guardian Home Phone (optional)',
    'Guardian Kebele (optional)',
    'Emergency Contact Woreda (optional)',
    'Emergency Contact Kebele (optional)',
    'Emergency Contact Home Phone (optional)',
    'Emergency Contact Work Phone (optional)',
  ]
  const optionalValues = ['Grade 8', 'TR-17', 'Teacher', '0911555666', '05', 'Woreda 2', '06', '0911666777', '0911777888']
  const validRow = [...requiredRow, ...optionalValues]
  const invalidRow = [...validRow]
  invalidRow[requiredHeaders.indexOf('Academic Year')] = '2016'
  const quote = (value) => `"${String(value).replaceAll('"', '""')}"`
  const buffer = Buffer.from([
    headers.map(quote).join(','),
    validRow.map(quote).join(','),
    invalidRow.map(quote).join(','),
  ].join('\r\n'))
  const connectionStatements = []
  let committed = false
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true },
    rollback: async () => {},
    release: () => {},
    execute: async (sql, parameters) => {
      connectionStatements.push({ sql, parameters })
      if (sql.includes('FROM academic_years')) {
        return [[{ academicYearId: 5, academicYear: '2017' }]]
      }
      if (sql.includes('FROM academic_terms')) {
        return [[{ termId: 7, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
      }
      if (sql.includes('INSERT INTO users')) return [{ insertId: 501 }]
      if (sql.includes('INSERT INTO students')) return [{ affectedRows: 1 }]
      if (sql.includes('INSERT INTO student_records')) return [{ affectedRows: 1 }]
      if (sql.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      assert.fail(`Unexpected transaction query: ${sql}`)
    },
  }
  t.mock.method(pool, 'execute', async (sql, parameters) => {
    if (sql.includes('SELECT school_id, role FROM users')) {
      assert.deepEqual(parameters, [8])
      return [[{ school_id: 41, role: 'Registrar' }]]
    }
    if (sql.includes('SELECT name FROM academic_years')) return [[{ name: '2017' }]]
    if (sql.includes('FROM academic_years')) return [[{ academicYearId: 5, academicYear: '2017' }]]
    if (sql.includes('FROM academic_terms')) {
      return [[{ termId: 7, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (sql.includes('FROM school_sections')) return [[]]
    assert.fail(`Unexpected pool query: ${sql}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const req = {
    file: { originalname: 'students.csv', buffer },
    user: { id: 8, role: 'Registrar' },
    ip: '127.0.0.1',
  }
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }

  await bulkImportStudents(req, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.importedCount, 1)
  assert.deepEqual(response.body.failedRows, [{ row: 3, reason: 'Academic Year must be the active academic year for your school.' }])
  assert.equal(committed, true)
  const studentInsert = connectionStatements.find(({ sql }) => sql.includes('INSERT INTO students'))
  const columns = studentInsert.sql.match(/INSERT INTO students \(([^)]+)\)/)[1].split(', ')
  assert.equal(studentInsert.parameters[columns.indexOf('school_id')], 41)
  assert.equal(studentInsert.parameters[columns.indexOf('age')], new Date().getUTCFullYear() - 2008)
  assert.equal(studentInsert.parameters[columns.indexOf('birth_year')], 2000)
  assert.equal(studentInsert.parameters[columns.indexOf('previous_grade')], 'Grade 8')
  assert.equal(studentInsert.parameters[columns.indexOf('previous_transcript_ref')], 'TR-17')
  assert.equal(studentInsert.parameters[columns.indexOf('guardian_occupation')], 'Teacher')
  assert.equal(studentInsert.parameters[columns.indexOf('emergency_contact_work_phone')], '0911777888')
})
