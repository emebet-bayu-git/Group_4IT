import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import {
  deleteSchoolAdmin,
  getDashboardStats,
  listUsers,
  resetSchoolAdminUserPassword,
} from './adminController.js'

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

function mockPasswordReset(t, target) {
  const statements = []
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, parameters) => {
      statements.push({ sql, parameters })
      if (sql.includes('SELECT full_name AS name, role, email FROM users')) return [[target].filter(Boolean)]
      if (sql.includes('FROM system_security_policy')) {
        return [[{
          min_password_length: 10,
          require_password_mixed_case: true,
          require_password_number: true,
        }]]
      }
      if (sql.includes('UPDATE users')) return [{ affectedRows: 1 }]
      if (sql.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      assert.fail(`Unexpected connection query: ${sql}`)
    },
  }

  t.mock.method(pool, 'execute', async (sql, parameters) => {
    assert.match(sql, /SELECT school_id FROM users WHERE id = \? AND role = \?/)
    assert.deepEqual(parameters, [8, 'School Admin'])
    return [[{ school_id: 41 }]]
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  return statements
}

test('School Admin user listing does not expose a base Teacher role without assigned classes', async (t) => {
  t.mock.method(pool, 'execute', async (sql) => {
    if (sql.includes('SELECT school_id FROM users WHERE id = ?')) return [[{ school_id: 41 }]]
    if (sql.includes('FROM users u WHERE u.school_id = ?')) {
      return [[{
        id: 64,
        name: 'Tiru Demeke',
        role: 'Teacher',
        previousRole: null,
        isActive: true,
        assignedClassCount: 0,
      }]]
    }
    if (sql.includes('FROM user_roles assignedRole')) {
      return [[
        { userId: 64, role: 'Teacher' },
        { userId: 64, role: 'Vice Principal' },
      ]]
    }
    assert.fail(`Unexpected user listing query: ${sql}`)
  })
  const res = createResponse()

  await listUsers({ user: { id: 8, role: 'School Admin' } }, res, (error) => { throw error })

  assert.deepEqual(res.body[0].assignedRoles, ['Vice Principal'])
  assert.equal(res.body[0].assignedClassCount, 0)
})

test('Super Admin can delete a School Admin without deleting school records', async (t) => {
  const statements = []
  const connection = {
    beginTransaction: async () => statements.push({ type: 'begin' }),
    commit: async () => statements.push({ type: 'commit' }),
    rollback: async () => statements.push({ type: 'rollback' }),
    release: () => {},
    execute: async (sql, parameters) => {
      statements.push({ sql, parameters })
      if (sql.includes('FROM users WHERE id = ? FOR UPDATE')) {
        return [[{ id: 64, name: 'School Admin', role: 'School Admin', schoolId: 41 }]]
      }
      if (sql.includes('information_schema.KEY_COLUMN_USAGE')) {
        return [[
          { tableName: 'school_admin_assignments', columnName: 'user_id', isNullable: 'NO', deleteRule: 'CASCADE' },
          { tableName: 'student_attendance', columnName: 'created_by', isNullable: 'NO', deleteRule: 'RESTRICT' },
          { tableName: 'schools', columnName: 'created_by', isNullable: 'YES', deleteRule: 'SET NULL' },
        ]]
      }
      if (sql.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      if (sql.includes('DELETE FROM users')) return [{ affectedRows: 1 }]
      if (sql.includes('DELETE FROM school_admin_assignments') || sql.includes('UPDATE ')) {
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected connection query: ${sql}`)
    },
  }
  t.mock.method(pool, 'getConnection', async () => connection)
  const req = {
    params: { id: '64' },
    user: { id: 1, role: 'Super Admin', name: 'System Admin' },
    ip: '127.0.0.1',
  }
  const res = createResponse()

  await deleteSchoolAdmin(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 200)
  assert.match(res.body.message, /deleted/)
  assert.ok(statements.some(({ sql }) => sql?.includes('DELETE FROM school_admin_assignments WHERE user_id = ?')))
  assert.ok(statements.some(({ sql, parameters }) => sql?.includes('UPDATE `student_attendance` SET `created_by` = ?')
    && parameters[0] === req.user.id && parameters[1] === 64))
  assert.ok(statements.some(({ sql, parameters }) => sql?.includes('UPDATE `schools` SET `created_by` = NULL')
    && parameters[0] === 64))
  assert.ok(statements.some(({ sql }) => sql?.includes('DELETE FROM users')))
  assert.equal(statements.some(({ sql }) => sql?.includes('DELETE FROM schools') || sql?.includes('DELETE FROM student_attendance')), false)
  assert.ok(statements.some(({ sql, parameters }) => sql?.includes('INSERT INTO activity_logs')
    && parameters[4] === 'user.deleted'))
  assert.ok(statements.some(({ type }) => type === 'commit'))
  assert.equal(statements.some(({ type }) => type === 'rollback'), false)
})

test('School Admin deletion rejects Super Admin accounts', async (t) => {
  const statements = []
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => statements.push('rollback'),
    release: () => {},
    execute: async (sql) => {
      statements.push(sql)
      if (sql.includes('FROM users WHERE id = ? FOR UPDATE')) {
        return [[{ id: 64, name: 'Root', role: 'Super Admin', schoolId: null }]]
      }
      assert.fail(`Unexpected connection query: ${sql}`)
    },
  }
  t.mock.method(pool, 'getConnection', async () => connection)
  const res = createResponse()

  await deleteSchoolAdmin({
    params: { id: '64' },
    user: { id: 1, role: 'Super Admin' },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /Super Admin accounts cannot be deleted/)
  assert.ok(statements.includes('rollback'))
  assert.equal(statements.some((sql) => sql.includes('DELETE FROM users')), false)
})

test('School Admin deletion rejects the current admin without opening a transaction', async (t) => {
  t.mock.method(pool, 'getConnection', async () => assert.fail('Should not open a database connection'))
  const res = createResponse()

  await deleteSchoolAdmin({
    params: { id: '1' },
    user: { id: 1, role: 'Super Admin' },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /cannot delete your own account/)
})

for (const target of [
  { id: 64, role: 'Vice Principal', email: 'vp@example.test' },
  { id: 97, role: 'Student', email: 'student@example.test' },
]) {
  test(`School Admin can reset a same-school ${target.role} password`, async (t) => {
    const statements = mockPasswordReset(t, target)
    const req = {
      params: { id: String(target.id) },
      body: { password: 'StrongPass123' },
      user: { id: 8, role: 'School Admin', name: 'School Admin' },
      ip: '127.0.0.1',
    }
    const res = createResponse()

    await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

    assert.equal(res.statusCode, 200)
    assert.match(res.body.message, /Password reset/)
    const update = statements.find(({ sql }) => sql.includes('UPDATE users'))
    assert.ok(update)
    assert.deepEqual(update.parameters.slice(1), [String(target.id), 41])
    assert.equal(await bcrypt.compare('StrongPass123', update.parameters[0]), true)
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO activity_logs')))
  })
}

test('School Admin cannot reset an account from another school', async (t) => {
  const statements = mockPasswordReset(t, null)
  const req = {
    params: { id: '88' },
    body: { password: 'StrongPass123' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 404)
  assert.match(res.body.message, /not found in your assigned school/)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})

test('School Admin cannot reset a Super Admin account', async (t) => {
  const statements = mockPasswordReset(t, { id: 99, role: 'Super Admin', email: 'root@example.test' })
  const req = {
    params: { id: '99' },
    body: { password: 'StrongPass123' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})

test('School Admin password reset enforces the configured password policy', async (t) => {
  const statements = mockPasswordReset(t, { id: 64, role: 'Teacher', email: 'teacher@example.test' })
  const req = {
    params: { id: '64' },
    body: { password: 'short' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /at least 10 characters/)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})

test('school overview counts only students, teachers, and sections in the active period', async (t) => {
  let enrollmentQuery = ''
  let teacherQuery = ''
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('FROM users WHERE id = ? AND role = ?')) {
      return [[{ school_id: 4 }]]
    }
    if (query.includes('FROM academic_years') && query.includes('academicYearId')) {
      return [[{
        academicYearId: 19,
        academicYear: '2019 E.C',
        yearStartDate: '2026-09-01',
        yearEndDate: '2027-08-31',
      }]]
    }
    if (query.includes('FROM academic_terms') && query.includes('academic_year_id = ?')) {
      return [[{
        termId: 29,
        semester: 'Semester 1',
        startDate: '2026-09-01',
        isActive: 1,
        isCurrent: 1,
      }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      assert.deepEqual(parameters, [4, 19, 29])
      assert.match(query, /section\.school_id = \?/)
      assert.match(query, /section\.academic_year_id = \? AND section\.academic_term_id = \?/)
      return [[
        { id: 51, gradeLevel: 'Grade 9', sectionName: 'Section A' },
        { id: 52, gradeLevel: '9', sectionName: 'Section B' },
      ]]
    }
    if (query.includes('COUNT(DISTINCT student.id)')) {
      enrollmentQuery = query
      assert.deepEqual(parameters, [19, '2019 E.C', 4, 19, 29])
      return [[
        { gradeLevel: 'Grade 9', gender: 'Female', total: 2 },
        { gradeLevel: '9', gender: 'Male', total: 1 },
      ]]
    }
    if (query.includes('COUNT(DISTINCT activeTeachers.teacherId)')) {
      teacherQuery = query
      assert.deepEqual(parameters, [4, 19, 19, 29, 4, 19, 29, 4])
      return [[{ total: 1 }]]
    }
    assert.fail(`Unexpected SQL in active-period overview test: ${query}`)
  })

  const response = createResponse()
  await getDashboardStats({ user: { id: 7 } }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.academicPeriod, {
    academicYear: '2019 E.C',
    semester: 'Semester 1',
  })
  assert.equal(response.body.totalRegisteredStudents, 3)
  assert.equal(response.body.totalActiveTeachers, 1)
  assert.equal(response.body.totalActiveSections, 2)
  assert.deepEqual(response.body.enrollmentByGrade, [{ grade: 'Grade 9', students: 3 }])
  assert.deepEqual(response.body.sectionsByGrade, [{
    gradeLevel: 'Grade 9',
    sections: [
      { id: 51, sectionName: 'Section A' },
      { id: 52, sectionName: 'Section B' },
    ],
  }])
  assert.match(enrollmentQuery, /student\.enrollment_year_id = \?/)
  assert.match(enrollmentQuery, /section\.academic_year_id = \? AND section\.academic_term_id = \?/)
  assert.match(teacherQuery, /assignment\.academic_year_id = \?/)
  assert.match(teacherQuery, /section\.academic_term_id = \?/)
})
