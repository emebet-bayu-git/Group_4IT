import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getTeacherClassGrades,
  getUnitLeaderSectionResults,
  listUnitLeaderSections,
  listRegistrarSectionSubmissions,
  listTeacherClasses,
  returnUnitLeaderSubject,
  saveTeacherClassGrades,
  submitTeacherClassGrades,
  submitUnitLeaderSectionResults,
} from './teacherController.js'
import { pool } from '../config/db.js'

function teacherSectionQueryResult(query, academicYearId, academicTermId) {
  if (!query.includes('SELECT section.id, section.grade_level AS gradeLevel')) return null
  return [[{
    id: 53,
    gradeLevel: 'Grade 9',
    sectionName: 'Section A',
    academicYearId,
    academicYearLabel: '2019 E.C',
    academicTermId,
    stream: null,
    homeroomTeacherId: null,
    homeroomTeacherName: null,
    termStartDate: '2026-09-01',
  }]]
}

test('keeps a year-scoped teacher subject assignment visible in the active semester', async () => {
  const originalExecute = pool.execute
  const section = {
    id: 53,
    gradeLevel: 'Grade 9',
    sectionName: 'Section A',
    academicYearId: 16,
    academicYearLabel: '2019/2020',
    academicTermId: 10,
    stream: 'General',
    homeroomTeacherId: null,
    homeroomTeacherName: null,
    termStartDate: '2026-09-01',
  }
  pool.execute = async (query, parameters = []) => {
    if (query.includes('FROM users account')) {
      assert.match(query, /LEFT JOIN teachers profile/)
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM school_sections section')) {
      assert.deepEqual(parameters, [11, 4, 16])
      return [[section]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 11, semester: 'Semester 2', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM teacher_class_assignments assignment')) {
      assert.doesNotMatch(query, /assignmentTerm|assignedSection\.academic_term_id = \?/)
      assert.match(query, /section\.academic_year_label = \?/)
      assert.match(query, /section\.academic_year_id = \?/)
      assert.match(query, /section\.id IN \(\?\)/)
      assert.match(query, /assignedSection\.id = assignment\.section_id/)
      assert.match(query, /activeAssignment\.section_id = assignedSection\.id/)
      assert.match(query, /submission\.academic_year_id = \? AND submission\.term_id = \?/)
      assert.match(query, /subjectSubmission\.academic_year_id = \? AND subjectSubmission\.term_id = \?/)
      assert.doesNotMatch(query, /assignedSection\.academic_term_id = \?/)
      assert.equal(parameters[0], 16)
      assert.equal(parameters[1], '2019/2020')
      assert.equal(parameters[2], 53)
      assert.equal(parameters[3], 16)
      assert.equal(parameters[4], 16)
      assert.equal(parameters[5], 11)
      assert.equal(parameters[6], 16)
      assert.equal(parameters[7], 11)
      assert.equal(parameters[8], 91)
      assert.equal(parameters[9], 4)
      return [[
        { id: 810, sectionId: 53, subjectId: 12, gradeLevel: '9', sectionName: 'Section A',
          stream: 'General', subject: 'Mathematics', submissionStatus: null, subjectSubmissionStatus: null },
        { id: 811, sectionId: 54, subjectId: 12, gradeLevel: '10', sectionName: 'Section A',
          stream: 'General', subject: 'Mathematics', submissionStatus: null, subjectSubmissionStatus: null },
        { id: 812, sectionId: 55, subjectId: 12, gradeLevel: '11', sectionName: 'Section A',
          stream: 'General', subject: 'Mathematics', submissionStatus: null, subjectSubmissionStatus: null },
        { id: 813, sectionId: 56, subjectId: 12, gradeLevel: '12', sectionName: 'Section A',
          stream: 'General', subject: 'Mathematics', submissionStatus: null, subjectSubmissionStatus: null },
      ]]
    }
    if (query.includes('SELECT student.id AS studentId')) {
      return [[{
        studentId: 700,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
      }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')
      && query.includes('FROM school_sections section')) {
      return [[]]
    }
    if (query.includes('FROM students student')
      && query.includes('JOIN school_sections section')) {
      return [[]]
    }
    if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
      assert.match(query, /student\.enrollment_year_id = \?/)
      assert.match(query, /section\.id IN \(\?\)/)
      assert.equal(parameters.at(-1), 53)
      return [[{ sectionId: 53, studentCount: 1 }]]
    }
    if (query.includes('assignedSection.homeroom_teacher_id = ?')) return [[]]
    assert.fail(`Unexpected teacher-class query: ${query}`)
  }

  const response = {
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

  try {
    await listTeacherClasses({
      user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher'] },
      headers: {},
      query: {},
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.equal(response.body.classes.length, 1)
    assert.deepEqual({
      gradeLevel: response.body.classes[0].gradeLevel,
      sectionName: response.body.classes[0].sectionName,
      subject: response.body.classes[0].subject,
      studentCount: response.body.classes[0].studentCount,
    }, {
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Mathematics',
      studentCount: 1,
    })
  } finally {
    pool.execute = originalExecute
  }
})

test('lists only active-period sections with enrolled students for Section Results Review', async (t) => {
  const sections = [
    { id: 53, gradeLevel: 'Grade 9', sectionName: 'Section A', academicYearId: 16, academicYearLabel: '2027/2028', academicTermId: 10, stream: 'General', homeroomTeacherId: 91 },
    { id: 56, gradeLevel: 'Grade 10', sectionName: 'Section B', academicYearId: 16, academicYearLabel: '2028/2029', academicTermId: 10, stream: 'General', homeroomTeacherId: 91 },
    { id: 59, gradeLevel: 'Grade 12', sectionName: 'Section A', academicYearId: 16, academicYearLabel: '2030/2031', academicTermId: 10, stream: 'Natural Science', homeroomTeacherId: 91 },
    { id: 60, gradeLevel: 'Grade 11', sectionName: 'Section A', academicYearId: 17, academicYearLabel: '2020/2021', academicTermId: 10, stream: 'Natural Science', homeroomTeacherId: 91 },
    { id: 61, gradeLevel: 'Grade 9', sectionName: 'Section B', academicYearId: 16, academicYearLabel: '2027/2028', academicTermId: null, stream: 'General', homeroomTeacherId: 91 },
  ]
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM school_sections section')) return [[]]
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')
      && query.includes('FROM school_sections section')) {
      return [sections]
    }
    if (query.includes('SELECT id, academic_year_id AS academicYearId')) {
      assert.match(query, /academic_year_id = \? OR academic_year_id IS NULL/)
      assert.match(query, /academic_term_id = \?/)
      return [[
        { id: 53, academicYearId: 16, academicTermId: 10 },
        { id: 56, academicYearId: 16, academicTermId: 10 },
        { id: 59, academicYearId: 16, academicTermId: 10 },
      ]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')
      && query.includes('section.academic_year_label AS academicYearLabel')) {
      assert.deepEqual(parameters, [4, 91, 16, 16, '2019/2020'])
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        academicYearId: null,
        academicYearLabel: '2019 E.C',
        academicTermId: 10,
      }]]
    }
    if (query.includes('FROM school_sections assignedSection')
      && query.includes('assignedSection.homeroom_teacher_id = ?')) {
      assert.deepEqual(parameters, [4, 91, 16, '2019/2020'])
      return [[{
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        academicYearId: null,
        academicYearLabel: '2019 E.C',
        academicTermId: 10,
      }]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      assert.match(query, /assignedSection\.academic_year_id = \?/)
      assert.match(query, /assignedSection\.academic_year_label = \?/)
      assert.doesNotMatch(query, /assignedSection\.academic_term_id = \?/)
      assert.deepEqual(parameters, [4, 91, 16, 16, '2019/2020'])
      return [[...sections.map((section) => ({
        gradeLevel: section.gradeLevel,
        sectionName: section.sectionName,
        stream: section.stream,
      }))]]
    }
    if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
      assert.match(query, /section\.school_id = \? AND section\.is_active = TRUE/)
      assert.match(query, /section\.academic_year_id = \?/)
      assert.match(query, /section\.id IN \(\?, \?, \?, \?\)/)
      assert.deepEqual(parameters, [16, '2019/2020', 4, 16, '2019/2020', 53, 56, 59, 61])
      return [[
        { sectionId: 53, studentCount: 2 },
        { sectionId: 56, studentCount: 0 },
        { sectionId: 59, studentCount: 0 },
        { sectionId: 60, studentCount: 3 },
        { sectionId: 61, studentCount: 2 },
      ]]
    }
    assert.fail(`Unexpected Section Results Review query: ${query}`)
  })

  const response = {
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
  await listUnitLeaderSections({
    user: { id: 91, role: 'Unit Leader', assignedRoles: ['Unit Leader'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.hasActiveUnitLeaderAssignment, true)
  assert.equal(response.body.isHomeroomTeacher, true)
  assert.deepEqual(response.body.unitLeaderSections.map(({ id, gradeLevel, sectionName }) => ({
    id, gradeLevel, sectionName,
  })), [{ id: 53, gradeLevel: 'Grade 9', sectionName: 'Section A' }])
  assert.deepEqual(response.body.sections.map((section) => ({
    id: section.id,
    gradeLevel: section.gradeLevel,
    sectionName: section.sectionName,
    studentCount: section.studentCount,
  })), [{
    id: 53,
    gradeLevel: 'Grade 9',
    sectionName: 'Section A',
    studentCount: 2,
  }])
})

test('carries Unit Leader and homeroom assignments into Semester 2 in the same year', async (t) => {
  const section = {
    id: 63,
    gradeLevel: 'Grade 9',
    sectionName: 'Section A',
    academicYearId: 16,
    academicYearLabel: '2019/2020',
    academicTermId: 10,
    stream: 'General',
    homeroomTeacherId: 91,
    homeroomTeacherName: 'Unit Leader',
    termStartDate: '2026-09-01',
  }
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: '4' }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: '16', academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: '11', semester: 'Semester 2', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM school_sections section')) {
      assert.match(query, /term\.start_date < activeTerm\.start_date/)
      assert.deepEqual(parameters.map(Number), [11, 4, 16])
      return [[section]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')
      && query.includes('FROM school_sections section')) return [[]]
    if (query.includes('FROM students student')
      && query.includes('JOIN school_sections section')) return [[]]
    if (query.includes('SELECT assignedSection.grade_level AS gradeLevel')
      && query.includes('FROM unit_leader_section_assignments assignment')) {
      assert.match(query, /assignedSection\.academic_year_label = \?/)
      assert.doesNotMatch(query, /assignedSection\.academic_term_id = \? OR assignedSection\.academic_term_id IS NULL/)
      assert.deepEqual(parameters.map((value) => /^\d+$/.test(String(value)) ? Number(value) : value),
        [4, 91, 16, 16, '2019/2020'])
      return [[{
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
      }]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')
      && query.includes('section.academic_year_label AS academicYearLabel')) {
      assert.match(query, /section\.academic_year_label = \?/)
      assert.doesNotMatch(query, /section\.academic_term_id = \? OR section\.academic_term_id IS NULL/)
      assert.deepEqual(parameters.map((value) => /^\d+$/.test(String(value)) ? Number(value) : value),
        [4, 91, 16, 16, '2019/2020'])
      return [[{
        id: 63,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        academicYearId: 16,
        academicYearLabel: '2019/2020',
        academicTermId: 10,
      }]]
    }
    if (query.includes('assignedSection.homeroom_teacher_id = ?')) {
      assert.deepEqual(parameters.slice(0, 2).map(Number), [4, 91])
      assert.equal(Number(parameters[2]), 16)
      assert.equal(parameters[3], '2019/2020')
      return [[{
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        academicYearId: 16,
        academicTermId: 10,
      }]]
    }
    if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
      assert.match(query, /section\.id IN \(\?\)/)
      assert.equal(parameters[parameters.length - 1], 63)
      return [[{ sectionId: 63, studentCount: 2 }]]
    }
    assert.fail(`Unexpected Teacher Unit Leader section query: ${query}`)
  })

  const response = {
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
  await listUnitLeaderSections({
    user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher', 'Unit Leader'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.hasActiveUnitLeaderAssignment, true)
  assert.equal(response.body.isHomeroomTeacher, true)
  assert.deepEqual(response.body.unitLeaderSections.map(({ id, gradeLevel, sectionName }) => ({
    id, gradeLevel, sectionName,
  })), [{ id: 63, gradeLevel: 'Grade 9', sectionName: 'Section A' }])
  assert.deepEqual(response.body.sections.map(({ id, gradeLevel, sectionName }) => ({
    id, gradeLevel, sectionName,
  })), [{ id: 63, gradeLevel: 'Grade 9', sectionName: 'Section A' }])
})

test('rejects Teacher role attempts to forward directly to the Registrar', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('FROM users account')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    assert.fail(`Unexpected teacher authorization query: ${query}`)
  })

  const response = {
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
  await submitUnitLeaderSectionResults({
    params: { id: '53' },
    user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 403)
  assert.equal(response.body.message, 'Only a Unit Leader can submit section results to the Registrar.')
})

test('blocks Unit Leader results review, returns, and Registrar submission outside owned sections', async (t) => {
  let connectionRollbacks = 0
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() { connectionRollbacks += 1 },
    release() {},
    async execute(query, parameters = []) {
      if (query.includes('SELECT id FROM school_sections')) return [[{ id: 53 }]]
      if (query.includes('FROM unit_leader_section_assignments assignment')) {
        assert.match(query, /requestedSection\.id = \?/)
        assert.match(query, /requestedTerm\.start_date </)
        assert.match(query, /NOT EXISTS/)
        assert.deepEqual(parameters, [
          10, 53, 4, 91, 16, 16, '2019/2020', 16, '2019/2020',
          16, '2019/2020',
        ])
        return [[]]
      }
      assert.fail(`Unexpected ownership transaction query: ${query}; ${parameters}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')) return [[]]
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    assert.fail(`Unexpected Unit Leader ownership query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const request = (handler, params) => {
    const response = {
      statusCode: 200,
      body: null,
      status(statusCode) { this.statusCode = statusCode; return this },
      json(body) { this.body = body; return this },
    }
    return handler({
      params,
      user: { id: 91, role: 'Unit Leader', assignedRoles: ['Teacher', 'Unit Leader'] },
      headers: {},
      query: {},
    }, response, (error) => { throw error }).then(() => response)
  }

  const review = await request(getUnitLeaderSectionResults, { id: '53' })
  const returned = await request(returnUnitLeaderSubject, { id: '53', assignmentId: '810' })
  const submitted = await request(submitUnitLeaderSectionResults, { id: '53' })

  assert.equal(review.statusCode, 403)
  assert.equal(returned.statusCode, 403)
  assert.equal(submitted.statusCode, 403)
  assert.equal(connectionRollbacks, 1)
})

test('preserves Unit Leader submission state after a valid Registrar handoff', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      assert.deepEqual(parameters, [
        10, 53, 4, 91, 16, 16, '2019/2020', 16, '2019/2020',
        16, '2019/2020',
      ])
      return [[{ academicYearId: 16, academicYearLabel: '2019/2020', academicTermId: 10 }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        homeroomTeacherId: 91,
        homeroomTeacherName: 'Unit Leader',
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('SELECT student.id, student.user_id AS userId')) {
      return [[
        { id: 700, userId: 700, name: 'Student One', studentNumber: 'S700' },
        { id: 701, userId: 701, name: 'Student Two', studentNumber: 'S701' },
      ]]
    }
    if (query.includes('SELECT assignment.id AS assignmentId')) {
      return [[{
        assignmentId: 800,
        subjectId: 12,
        subject: 'Mathematics',
        teacherId: 92,
        teacherName: 'Subject Teacher',
        submissionStatus: 'SUBMITTED_TO_REGISTRAR',
        studentCount: 2,
        gradedCount: 2,
      }]]
    }
    if (query.includes('SELECT assignment_id AS assignmentId')) {
      return [[
        { assignmentId: 800, studentId: 700, assessment40: 35, final60: 55, total100: '90.00' },
        { assignmentId: 800, studentId: 701, assessment40: 32, final60: 54, total100: 86 },
      ]]
    }
    if (query.includes('SELECT status, submitted_at AS submittedAt')) {
      return [[{ status: 'submitted_to_registrar', submittedAt: '2026-12-19 10:00:00' }]]
    }
    assert.fail(`Unexpected section result query: ${query}; ${parameters}`)
  })

  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  await getUnitLeaderSectionResults({
    params: { id: '53' },
    user: { id: 91, role: 'Unit Leader', assignedRoles: ['Teacher', 'Unit Leader'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.workflowStage, 2)
  assert.equal(response.body.subjects[0].submittedToUnitLeader, true)
  assert.equal(response.body.readyToForward, true)
  assert.equal(response.body.canForwardToRegistrar, false)
  assert.equal(response.body.students[0].results[0].sem1Total, 90)
  assert.equal(response.body.students[0].sem1Average, 90)
  assert.equal(response.body.students[0].sem2Average, null)
  assert.equal(response.body.students[0].rank, 1)
})

test('returns pending Semester 2 results when no term grades or submissions exist', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('SELECT id, name FROM academic_terms')) {
      assert.deepEqual(parameters, [4, 19])
      return [[{ id: 29, name: 'Semester 1' }, { id: 30, name: 'Semester 2' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 30, semester: 'Semester 2', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM unit_leader_section_assignments assignment')) {
      assert.deepEqual(parameters, [
        30, 53, 4, 91, 19, 19, '2019 E.C', 19, '2019 E.C',
        19, '2019 E.C',
      ])
      return [[{ academicYearId: 19, academicYearLabel: '2019 E.C' }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
        homeroomTeacherId: 91,
        homeroomTeacherName: 'Unit Leader',
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('SELECT student.id, student.user_id AS userId')) {
      return [[{ id: 700, userId: 700, name: 'Student One', studentNumber: 'S700' }]]
    }
    if (query.includes('SELECT assignment.id AS assignmentId')) {
      assert.match(query, /grade\.academic_year_id = \?\s+AND\s+grade\.term_id = \?/)
      assert.match(query, /subjectSubmission\.academic_year_id = \?\s+AND\s+subjectSubmission\.term_id = \?/)
      assert.match(query, /assignmentSection\.grade_level[\s\S]*?CONVERT\(\? USING utf8mb4\)/)
      assert.match(query, /assignmentSection\.stream[\s\S]*?<=> CONVERT\(\? USING utf8mb4\)/)
      assert.deepEqual(parameters.slice(-3), ['Grade 9', 'Section A', null])
      return [[{
        assignmentId: 800,
        subjectId: 12,
        subject: 'Mathematics',
        teacherId: 92,
        teacherName: 'Subject Teacher',
        submissionStatus: null,
        studentCount: 1,
        gradedCount: 0,
      }]]
    }
    if (query.includes('SELECT assignment_id AS assignmentId')) {
      assert.match(query, /academic_year_id = \?\s+AND\s+term_id = \?/)
      assert.deepEqual(parameters, [4, 19, 30, 800])
      return [[]]
    }
    if (query.includes('FROM student_grades grade')) return [[]]
    if (query.includes('FROM permanent_academic_records record')) return [[]]
    if (query.includes('FROM approved_student_term_summaries summary')) return [[]]
    if (query.includes('SELECT status, submitted_at AS submittedAt, registrar_user_id')) {
      assert.match(query, /academic_year_id = \?\s+AND\s+term_id = \?/)
      assert.deepEqual(parameters, ['53', 4, 19, 30])
      return [[]]
    }
    assert.fail(`Unexpected empty-semester result query: ${query}; ${parameters}`)
  })

  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  await getUnitLeaderSectionResults({
    params: { id: '53' },
    user: { id: 91, role: 'Unit Leader', assignedRoles: ['Teacher', 'Unit Leader'] },
    headers: {},
    query: {},
    originalUrl: '/api/unit-leader/sections/53/results',
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.period.semester, 'Semester 2')
  assert.equal(response.body.submission, null)
  assert.equal(response.body.workflowStage, 0)
  assert.equal(response.body.canForwardToRegistrar, false)
  assert.equal(response.body.subjects[0].submissionStatus, 'DRAFT')
  assert.equal(response.body.subjects[0].submittedToUnitLeader, false)
  assert.equal(response.body.subjects[0].complete, false)
  assert.equal(response.body.students[0].results[0].total100, null)
  assert.equal(response.body.students[0].results[0].sem1Total, null)
  assert.equal(response.body.students[0].results[0].sem2Total, null)
  assert.equal(response.body.students[0].results[0].subjectAverage, null)
  assert.equal(response.body.students[0].sem1Average, null)
  assert.equal(response.body.students[0].sem2Average, null)
  assert.equal(response.body.students[0].yearlyAverage, null)
  assert.equal(response.body.students[0].rank, null)
})

test('returns Semester 1 and Semester 2 scores, yearly averages, and ranks together', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('SELECT id, name FROM academic_terms')) {
      assert.deepEqual(parameters, [4, 19])
      return [[{ id: 29, name: 'Semester 1' }, { id: 30, name: 'Semester 2' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 30, semester: 'Semester 2', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM unit_leader_section_assignments assignment')) {
      return [[{ academicYearId: 19, academicYearLabel: '2019 E.C' }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: 'General',
        homeroomTeacherId: 91,
        homeroomTeacherName: 'Unit Leader',
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('SELECT student.id, student.user_id AS userId')) {
      return [[
        { id: 700, userId: 700, name: 'Student One', studentNumber: 'S700' },
        { id: 701, userId: 701, name: 'Student Two', studentNumber: 'S701' },
      ]]
    }
    if (query.includes('SELECT assignment.id AS assignmentId')) {
      return [[{
        assignmentId: 800,
        subjectId: 12,
        subject: 'Mathematics',
        teacherId: 92,
        teacherName: 'Subject Teacher',
        submissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
        studentCount: 2,
        gradedCount: 2,
      }]]
    }
    if (query.includes('FROM student_grades grade')) {
      assert.match(query, /grade\.school_id = \? AND grade\.academic_year_id = \? AND grade\.term_id = \?/)
      assert.deepEqual(parameters.slice(0, 3), [4, 19, 29])
      assert.match(query, /assignmentSection\.stream[\s\S]*?<=>/)
      return [[{
        subjectId: 12,
        studentId: 700,
        assessment40: 32,
        final60: 48,
        total100: 80,
      }]]
    }
    if (query.includes('FROM permanent_academic_records record')) {
      assert.match(query, /record\.school_id = \? AND record\.academic_year_id = \? AND record\.term_id = \?/)
      assert.deepEqual(parameters.slice(0, 3), [4, 19, 29])
      return [[{
        subjectId: 12,
        studentId: 701,
        assessment40: 25,
        final60: 35,
        total100: 60,
      }]]
    }
    if (query.includes('FROM approved_student_term_summaries summary')) {
      assert.match(query, /summary\.school_id = \? AND summary\.academic_year_id = \?/)
      assert.match(query, /summary\.term_id = \?/)
      assert.deepEqual(parameters.slice(0, 3), [4, 19, 29])
      return [[{ studentId: 700, average: 80 }, { studentId: 701, average: 60 }]]
    }
    if (query.includes('SELECT assignment_id AS assignmentId')) {
      assert.match(query, /academic_year_id = \?\s+AND\s+term_id = \?/)
      assert.deepEqual(parameters, [4, 19, 30, 800])
      return [[
        { assignmentId: 800, studentId: 700, assessment40: 36, final60: 54, total100: 90 },
        { assignmentId: 800, studentId: 701, assessment40: 28, final60: 42, total100: 70 },
      ]]
    }
    if (query.includes('SELECT status, submitted_at AS submittedAt, registrar_user_id')) return [[]]
    assert.fail(`Unexpected combined-period result query: ${query}; ${parameters}`)
  })

  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  await getUnitLeaderSectionResults({
    params: { id: '53' },
    user: { id: 91, role: 'Unit Leader', assignedRoles: ['Teacher', 'Unit Leader'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  const [first, second] = response.body.students
  assert.deepEqual(
    [first.results[0].sem1Total, first.results[0].sem2Assessment,
      first.results[0].sem2Final, first.results[0].sem2Total,
      first.results[0].subjectAverage],
    [80, 36, 54, 90, 85]
  )
  assert.deepEqual(
    [second.results[0].sem1Total, second.results[0].sem2Total,
      second.results[0].subjectAverage],
    [60, 70, 65]
  )
  assert.deepEqual(
    [first.sem1Average, first.sem2Average, first.yearlyAverage, first.yearlyTotal,
      first.failedSubjects, first.rank],
    [80, 90, 85, 85, 0, 1]
  )
  assert.deepEqual(
    [second.sem1Average, second.sem2Average, second.yearlyAverage, second.yearlyTotal,
      second.failedSubjects, second.rank],
    [60, 70, 65, 65, 0, 2]
  )
})

test('attaches school and period context when the selected-section query fails', async (t) => {
  const failure = Object.assign(new Error('Unknown column in results query'), {
    code: 'ER_BAD_FIELD_ERROR',
    sqlMessage: 'Unknown column in results query',
  })
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 30, semester: 'Semester 2', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('JOIN academic_terms activeTerm')
      && query.includes('FROM unit_leader_section_assignments assignment')) {
      throw failure
    }
    assert.fail(`Unexpected selected-section error query: ${query}`)
  })

  const request = {
    params: { id: '53' },
    user: { id: 91, role: 'Unit Leader', assignedRoles: ['Teacher', 'Unit Leader'] },
    headers: {},
    query: {},
    originalUrl: '/api/unit-leader/sections/53/results',
  }
  let forwardedError
  await getUnitLeaderSectionResults(request, {
    status() { return this },
    json() { return this },
  }, (error) => { forwardedError = error })

  assert.equal(forwardedError, failure)
  assert.deepEqual(request.sectionResultErrorContext, {
    school_id: 4,
    academic_year_id: 19,
    term_id: 30,
    section_id: 53,
    route: '/api/unit-leader/sections/53/results',
  })
})

test('excludes incomplete section submissions from the Registrar queue', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) {
      return [[{ schoolId: 4 }]]
    }
    if (query.includes('FROM section_result_submissions submission')) {
      return [[
        { id: 900, sectionId: 64, academicYearId: 16, termId: 10, gradeLevel: 'Grade 9', sectionName: 'Section B', academicYear: '2019/2020', semester: 'Semester 1', status: 'submitted_to_registrar', submittedAt: '2026-12-19 10:00:00' },
        { id: 901, sectionId: 63, academicYearId: 16, termId: 10, gradeLevel: 'Grade 9', sectionName: 'Section A', academicYear: '2019/2020', semester: 'Semester 1', status: 'submitted_to_registrar', submittedAt: '2026-12-19 10:00:00' },
      ]]
    }
    if (query.includes('SELECT year.name, year.start_date')) {
      return [[{ name: '2019/2020', startDate: '2026-09-01' }]]
    }
    if (query.includes('FROM permanent_academic_records archived')) return [[]]
    if (query.includes('SELECT id AS academicYearId')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
      const sectionId = Number(parameters[0])
      return [[{
        id: sectionId,
        gradeLevel: 'Grade 9',
        sectionName: sectionId === 64 ? 'Section B' : 'Section A',
        stream: 'General',
        homeroomTeacherId: 91,
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('SELECT student.id, student.user_id AS userId')) {
      return [[
        { id: 700, userId: 700, name: 'Student One', studentNumber: 'S700' },
        { id: 701, userId: 701, name: 'Student Two', studentNumber: 'S701' },
      ]]
    }
    if (query.includes('SELECT assignment.id AS assignmentId')) {
      const sectionId = Number(parameters[parameters.length - 5])
      return [[{
        assignmentId: sectionId,
        subjectId: 12,
        subject: 'Mathematics',
        teacherId: 91,
        teacherName: 'Teacher A',
        submissionStatus: 'SUBMITTED_TO_REGISTRAR',
        studentCount: 2,
        gradedCount: sectionId === 64 ? 1 : 2,
      }]]
    }
    if (query.includes('SELECT assignment_id AS assignmentId, student_id AS studentId')) return [[]]
    assert.fail(`Unexpected Registrar queue query: ${query}; ${parameters}`)
  })

  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  await listRegistrarSectionSubmissions({
    user: { id: 56 },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.submissions.map(({ id, sectionId }) => ({ id, sectionId })), [
    { id: 901, sectionId: 63 },
  ])
})

for (const scenario of [
  {
    name: 'allows returning a Unit Leader-submitted subject despite an unverified section Registrar status',
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    expectedStatus: 200,
  },
  {
    name: 'blocks returning a subject after its verified Registrar forward',
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    expectedStatus: 423,
  },
]) {
  test(scenario.name, async (t) => {
    const section = {
      id: 53,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      academicYearId: 16,
      academicYearLabel: '2019/2020',
      academicTermId: 10,
      stream: 'General',
      homeroomTeacherId: 91,
      homeroomTeacherName: 'Unit Leader',
      termStartDate: '2026-09-01',
    }
    let updated = false
    let committed = false
    let rolledBack = false
    const connection = {
      async beginTransaction() {},
      async commit() {
        committed = true
      },
      async rollback() {
        rolledBack = true
      },
      release() {},
      async execute(query, parameters = []) {
        if (query.includes('SELECT id FROM school_sections')) {
          assert.deepEqual(parameters, ['53', 4])
          return [[{ id: 53 }]]
        }
        if (query.includes('FROM teacher_subject_result_submissions subjectSubmission')) {
          assert.match(query, /subjectSubmission\.assignment_id = \?/)
          assert.match(query, /subjectSubmission\.school_id = \?/)
          assert.match(query, /subjectSubmission\.academic_year_id = \?/)
          assert.match(query, /subjectSubmission\.term_id = \?/)
          assert.deepEqual(parameters, ['53', '810', 4, 16, 10, 91, 91])
          return [[{
            id: 900,
            status: scenario.subjectStatus,
            submittedAt: '2026-12-01 10:00:00',
          }]]
        }
        if (query.includes('FROM section_result_submissions')) {
          assert.match(query, /section_id = \? AND school_id = \? AND academic_year_id = \? AND term_id = \?/)
          assert.deepEqual(parameters, ['53', 4, 16, 10])
          return [[{
            status: 'submitted_to_registrar',
            submittedAt: '2026-12-02 10:00:00',
          }]]
        }
        if (query.includes('UPDATE teacher_subject_result_submissions')) {
          updated = true
          assert.deepEqual(parameters, [900, '810', '53', 4, 16, 10])
          return [{ affectedRows: 1 }]
        }
        assert.fail(`Unexpected transaction query in Unit Leader return test: ${query}`)
      },
    }
    t.mock.method(pool, 'execute', async (query, parameters = []) => {
      if (query.includes('SELECT account.id AS userId')) {
        return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
      }
      if (query.includes('FROM academic_years')) {
        return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
      }
      if (query.includes('FROM unit_leader_section_assignments assignment')) {
        assert.match(query, /requestedSection\.id = \?/)
        assert.match(query, /requestedTerm\.start_date </)
        assert.match(query, /NOT EXISTS/)
        assert.deepEqual(parameters, [
          10, 53, 4, 91, 16, 16, '2019/2020', 16, '2019/2020',
          16, '2019/2020',
        ])
        return [[{
          academicYearId: 16,
          academicYearLabel: '2019/2020',
          academicTermId: 10,
        }]]
      }
      if (query.includes('FROM academic_terms')) {
        return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
      }
      if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) {
        return [[section]]
      }
      if (query.includes('SELECT id, academic_year_id AS academicYearId')) {
        return [[{ id: 53, academicYearId: 16, academicTermId: 10 }]]
      }
      if (query.includes('FROM unit_leader_section_assignments assignment')) {
        return [[{ gradeLevel: 'Grade 9', sectionName: 'Section A', stream: 'General' }]]
      }
      if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
        return [[{ sectionId: 53, studentCount: 2 }]]
      }
      assert.fail(`Unexpected Unit Leader return context query: ${query}; ${parameters}`)
    })
    t.mock.method(pool, 'getConnection', async () => connection)

    const response = {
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

    await returnUnitLeaderSubject({
      params: { id: '53', assignmentId: '810' },
      user: { id: 91, role: 'Unit Leader', assignedRoles: ['Unit Leader'] },
      headers: {},
      query: {},
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, scenario.expectedStatus)
    if (scenario.expectedStatus === 200) {
      assert.equal(response.body.status, 'RETURNED_TO_TEACHER')
      assert.equal(updated, true)
      assert.equal(committed, true)
      assert.equal(rolledBack, false)
    } else {
      assert.equal(response.body.message, 'Subject marks cannot be returned after the section is submitted to the Registrar.')
      assert.equal(updated, false)
      assert.equal(committed, false)
      assert.equal(rolledBack, true)
    }
  })
}

test('rejects teacher mark edits after submission to Unit Leader', async (t) => {
  let insertedGrade = false
  let committed = false
  let rolledBack = false
  const connection = {
    async beginTransaction() {},
    async commit() {
      committed = true
    },
    async rollback() {
      rolledBack = true
    },
    release() {},
    async execute(query, parameters = []) {
      if (query.includes('FROM section_subject_teachers')) return [[{ id: 1 }]]
      if (query.includes('FROM teacher_class_assignments teacherAssignment')) {
        return [[{
          subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
          submittedAt: '2026-12-01 10:00:00',
          sectionSubmissionStatus: null,
          sectionSubmittedAt: null,
          hasMarks: 1,
        }]]
      }
      if (query.includes('FROM school_sections')) return [[{ id: 53 }]]
      assert.fail(`Unexpected transaction query in teacher marks save test: ${query}`)
    },
  }

  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    const sectionQueryResult = teacherSectionQueryResult(query, 19, 29)
    if (sectionQueryResult) return sectionQueryResult
    if (query.includes('SELECT id AS academicYearId')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('SELECT id AS termId')) {
      return [[{ termId: 29, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('FROM teacher_class_assignments assignment')) {
      return [[{
        id: 810,
        sectionId: 53,
        subjectId: 12,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
      }]]
    }
    assert.fail(`Unexpected pool query in teacher marks save test: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = {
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

  await saveTeacherClassGrades({
    params: { id: '810' },
    body: { grades: [{ studentId: 700, assessment40: 25, final60: 42 }] },
    user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 423)
  assert.equal(response.body.workflowStatus, 'Pending Unit Leader Review')
  assert.equal(insertedGrade, false)
  assert.equal(committed, false)
  assert.equal(rolledBack, true)
})

test('allows submitting a single student mark to the Unit Leader before full roster completion', async (t) => {
  let submittedRows = 0
  let committed = false
  let rolledBack = false
  const connection = {
    async beginTransaction() {},
    async commit() {
      committed = true
    },
    async rollback() {
      rolledBack = true
    },
    release() {},
    async execute(query) {
      if (query.includes('FROM school_sections WHERE id')) return [[{ id: 53 }]]
      if (query.includes('FROM section_subject_teachers')) return [[{ id: 1 }]]
      if (query.includes('FROM teacher_class_assignments teacherAssignment')) {
        return [[{
          subjectStatus: 'DRAFT',
          submittedAt: null,
          sectionSubmissionStatus: null,
          sectionSubmittedAt: null,
        }]]
      }
      if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
        return [[{ studentCount: 2, gradedCount: 1, invalidMarkCount: 0 }]]
      }
      if (query.includes('INSERT INTO teacher_subject_result_submissions')) {
        submittedRows += 1
        return [{ affectedRows: 1 }]
      }
      if (query.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      assert.fail(`Unexpected transaction query in partial marks submission test: ${query}`)
    },
  }

  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    const sectionQueryResult = teacherSectionQueryResult(query, 19, 29)
    if (sectionQueryResult) return sectionQueryResult
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 29, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM teacher_class_assignments assignment')) {
      return [[{
        id: 810,
        sectionId: 53,
        subjectId: 12,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('FROM school_sections candidate')) return [[]]
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      return [[{ id: 92, name: 'Unit Leader', sectionId: 53 }]]
    }
    assert.fail(`Unexpected pool query in partial marks submission test: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = {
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

  await submitTeacherClassGrades({
    params: { id: '810' },
    user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.status, 'SUBMITTED_TO_UNIT_LEADER')
  assert.equal(submittedRows, 1)
  assert.equal(committed, true)
  assert.equal(rolledBack, false)
})

test('marks-entry GET ignores stale Approved status without a verified Registrar submission', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 91, teacherId: 91, schoolId: 4 }]]
    }
    const sectionQueryResult = teacherSectionQueryResult(query, 19, 29)
    if (sectionQueryResult) return sectionQueryResult
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ termId: 29, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM teacher_class_assignments assignment')) {
      return [[{
        id: 810,
        sectionId: 53,
        subjectId: 12,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
        subject: 'Chemistry',
      }]]
    }
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('FROM school_sections candidate')) return [[]]
    if (query.includes('FROM unit_leader_section_assignments assignment')) {
      return [[{ id: 92, name: 'Unit Leader', sectionId: 53 }]]
    }
    if (query.includes('FROM teacher_class_assignments teacherAssignment')) {
      return [[{
        subjectStatus: 'APPROVED',
        submittedAt: '2026-12-01 10:00:00',
        sectionSubmissionStatus: 'published',
        sectionSubmittedAt: '2026-12-02 10:00:00',
        hasCompleteMarks: 0,
      }]]
    }
    if (query.includes('SELECT student.id AS id, student.full_name AS name')) {
      return [[{
        id: 700,
        name: 'Student A',
        gradeLevel: 'Grade 9',
        section: 'Section A',
        assessment40: 25,
        final60: 42,
        total100: 67,
      }]]
    }
    assert.fail(`Unexpected SQL in teacher marks GET test: ${query}`)
  })

  const response = {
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
  await getTeacherClassGrades({
    params: { id: '810' },
    user: { id: 91, role: 'Teacher', assignedRoles: ['Teacher'] },
    headers: {},
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.class.workflowStatus, 'Draft')
  assert.equal(response.body.class.isLockedForRegistrar, false)
  assert.equal(response.body.class.locked, false)
  assert.equal(response.body.class.hasCompleteMarks, false)
  assert.equal(response.body.class.subject, 'Chemistry')
})
