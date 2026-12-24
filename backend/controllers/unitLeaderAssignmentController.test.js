import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  createUnitLeaderAssignment,
  deleteUnitLeaderAssignment,
  listUnitLeaderAssignments,
  updateUnitLeaderAssignment,
} from './unitLeaderAssignmentController.js'

const year = {
  academicYearId: 17,
  academicYear: '2020 E.C',
  yearStartDate: '2027-09-01',
  yearEndDate: '2028-06-30',
}
const term = {
  termId: 31,
  semester: 'Semester 1',
  startDate: '2027-09-15',
  isActive: 1,
  isCurrent: 1,
}
const section = {
  id: 73,
  gradeLevel: 'Grade 9',
  sectionName: 'A',
  academicYearId: 17,
  academicYearLabel: '2020 E.C',
  academicTermId: 31,
  termStartDate: '2027-09-15',
  isActive: 1,
}

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
}

function createConnection(execute) {
  return {
    execute,
    committed: false,
    rolledBack: false,
    released: false,
    async beginTransaction() {},
    async commit() { this.committed = true },
    async rollback() { this.rolledBack = true },
    release() { this.released = true },
  }
}

function contextQueryResult(query, activeSections = [section]) {
  if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 4 }]]
  if (query.includes('SELECT id AS academicYearId, name AS academicYear')) return [[year]]
  if (query.includes('SELECT id AS termId, name AS semester')) return [[term]]
  if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) return [activeSections]
  return null
}

const vicePrincipal = { id: 42, role: 'Vice Principal' }

test('lists only the active academic year assignments', async (t) => {
  let assignmentQuery
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    const context = contextQueryResult(query)
    if (context) return context
    if (query.includes('SELECT id, full_name AS name, role')) return [[{ id: 9, name: 'Leader', role: 'Unit Leader' }]]
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      assignmentQuery = { query, parameters }
      assert.match(query, /assignment\.academic_year_id = \?/)
      assert.match(query, /section\.academic_year_id = assignmentYear\.id/)
      assert.match(query, /assignmentYear\.school_id = assignment\.school_id/)
      assert.deepEqual(parameters, [4, 17, 'Grade 9'])
      return [[{
        id: 6,
        assignmentAcademicYearId: 17,
        assignmentAcademicYear: '2020 E.C',
        sectionId: 73,
        sectionAcademicYearId: 17,
        sectionAcademicYearLabel: '2019/2020',
      }]]
    }
    assert.fail(`Unexpected Unit Leader assignment list query: ${query}; ${parameters}`)
  })

  const response = createResponse()
  await listUnitLeaderAssignments({
    user: vicePrincipal,
    query: { gradeLevel: 'Grade 9' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.period.academicYearId, 17)
  assert.deepEqual(response.body.assignments, [])
  assert.deepEqual(response.body.sections.map((item) => item.id), [73])
  assert.ok(assignmentQuery)
})

test('does not expose sections whose legacy year label conflicts with the active year ID', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    const context = contextQueryResult(query, [{
      ...section,
      academicYearLabel: '2019/2020',
    }])
    if (context) return context
    if (query.includes('FROM students student')) return [[]]
    if (query.includes('SELECT id, full_name AS name, role')) return [[]]
    if (query.includes('FROM unit_leader_section_assignments assignment')) return [[]]
    assert.fail(`Unexpected mismatched-year assignment query: ${query}; ${parameters}`)
  })

  const response = createResponse()
  await listUnitLeaderAssignments({
    user: vicePrincipal,
    query: { gradeLevel: 'Grade 9' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.sections, [])
  assert.deepEqual(response.body.assignments, [])
})

test('returns only the requested grade and no rows for unconfigured grades', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 4 }]]
    if (query.includes('SELECT id AS academicYearId, name AS academicYear')) return [[year]]
    if (query.includes('SELECT id AS termId, name AS semester')) return [[term]]
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      assert.match(query, /section\.grade_level/)
      assert.ok(parameters.some((value) => ['11', '12'].includes(String(value))))
      return [[]]
    }
    if (query.includes('SELECT DISTINCT section.id, section.grade_level AS gradeLevel')) return [[]]
    if (query.includes('SELECT id, full_name AS name, role')) return [[]]
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      assert.match(query, /assignment\.school_id = \? AND assignment\.academic_year_id = \?/)
      assert.match(query, /section\.grade_level = \?/)
      assert.ok(['Grade 11', 'Grade 12'].includes(parameters[2]))
      return [[{
        id: 6,
        assignmentAcademicYearId: 17,
        assignmentAcademicYear: '2020 E.C',
        sectionId: 73,
        gradeLevel: 'Grade 10',
        sectionAcademicYearId: 17,
        sectionAcademicYearLabel: '2020 E.C',
      }]]
    }
    assert.fail(`Unexpected selected-grade assignment query: ${query}; ${parameters}`)
  })

  for (const gradeLevel of ['Grade 11', 'Grade 12']) {
    const response = createResponse()
    await listUnitLeaderAssignments({
      user: vicePrincipal,
      query: { gradeLevel },
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body.sections, [])
    assert.deepEqual(response.body.assignments, [])
  }
})

test('requires a grade filter instead of returning assignments from every grade', async () => {
  const response = createResponse()
  await listUnitLeaderAssignments({ user: vicePrincipal, query: {} }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.body, { message: 'Choose a grade level.' })
})

test('creates a Unit Leader assignment with the current academic year', async (t) => {
  const statements = []
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    const context = contextQueryResult(query)
    if (context) return context
    assert.fail(`Unexpected pool query during assignment creation: ${query}; ${parameters}`)
  })
  const connection = createConnection(async (query, parameters = []) => {
    statements.push({ query, parameters })
    const context = contextQueryResult(query)
    if (context) return context
    if (query.includes('SELECT id, role') && query.includes('FROM users')) {
      return [[{ id: 9, role: 'Unit Leader' }]]
    }
    if (query.includes('INSERT INTO unit_leader_section_assignments')) {
      assert.match(query, /\(school_id, academic_year_id, unit_leader_id, section_id, assigned_by\)/)
      assert.deepEqual(parameters, [4, 17, 9, 73, 42])
      return [{ affectedRows: 1 }]
    }
    assert.fail(`Unexpected assignment creation query: ${query}; ${parameters}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await createUnitLeaderAssignment({
    user: vicePrincipal,
    body: { unitLeaderId: 9, sectionId: 73, gradeLevel: 'Grade 9' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.equal(connection.committed, true)
  assert.equal(connection.rolledBack, false)
  assert.ok(statements.some(({ query }) => query.includes('INSERT INTO unit_leader_section_assignments')))
})

test('rejects assignment writes for a section with a conflicting academic-year label', async (t) => {
  const staleSection = { ...section, academicYearLabel: '2019/2020' }
  const connection = createConnection(async (query, parameters = []) => {
    const context = contextQueryResult(query, [staleSection])
    if (context) return context
    if (query.includes('FROM students student')) return [[]]
    assert.fail(`Unexpected stale-section assignment query: ${query}; ${parameters}`)
  })
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    const context = contextQueryResult(query, [staleSection])
    if (context) return context
    if (query.includes('FROM students student')) return [[]]
    assert.fail(`Unexpected stale-section context query: ${query}; ${parameters}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await createUnitLeaderAssignment({
    user: vicePrincipal,
    body: { unitLeaderId: 9, sectionId: 73, gradeLevel: 'Grade 9' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(connection.rolledBack, true)
  assert.equal(connection.committed, false)
})

test('cannot update or delete assignments from another academic year', async (t) => {
  const connection = createConnection(async (query, parameters = []) => {
    const context = contextQueryResult(query)
    if (context) return context
    if (query.includes('SELECT id, unit_leader_id AS unitLeaderId')) {
      assert.match(query, /WHERE id = \? AND school_id = \? AND academic_year_id = \?/)
      assert.deepEqual(parameters, ['6', 4, 17])
      return [[]]
    }
    if (query.includes('SELECT unit_leader_id AS unitLeaderId')) {
      assert.match(query, /WHERE id = \? AND school_id = \? AND academic_year_id = \?/)
      assert.deepEqual(parameters, ['6', 4, 17])
      return [[]]
    }
    assert.fail(`Unexpected cross-year assignment query: ${query}; ${parameters}`)
  })
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    const context = contextQueryResult(query)
    if (context) return context
    assert.fail(`Unexpected pool query during cross-year assignment check: ${query}; ${parameters}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const updateResponse = createResponse()
  await updateUnitLeaderAssignment({
    params: { id: '6' },
    user: vicePrincipal,
    body: { unitLeaderId: 9, sectionId: 73, gradeLevel: 'Grade 9' },
  }, updateResponse, (error) => { throw error })
  const deleteResponse = createResponse()
  await deleteUnitLeaderAssignment({
    params: { id: '6' },
    user: vicePrincipal,
  }, deleteResponse, (error) => { throw error })

  assert.equal(updateResponse.statusCode, 404)
  assert.equal(deleteResponse.statusCode, 404)
  assert.equal(connection.committed, false)
  assert.equal(connection.rolledBack, true)
})
