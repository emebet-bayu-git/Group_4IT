import assert from 'node:assert/strict'
import test from 'node:test'
import {
  copySemesterOneScheduleIfMissing,
  getClassScheduleOptions,
  getManagedClassSchedule,
  getMyClassSchedule,
  loadStudentSectionForAcademicYear,
  saveManagedClassSchedule,
  updateClassScheduleStatus,
} from './classScheduleController.js'
import { pool } from '../config/db.js'

function createScheduleDatabase({ weeklyPeriods = 3, conflicts = [], shift = 'Morning' } = {}) {
  const state = {
    schedules: [{ id: 501, schoolId: 4, yearId: 8, termId: 1, sectionId: 31, shift, status: 'Published' }],
    entries: [{
      scheduleId: 501,
      schoolId: 4,
      yearId: 8,
      termId: 1,
      sectionId: 31,
      dayOfWeek: 'Monday',
      periodNumber: 1,
      subjectId: 12,
      teacherId: 90,
    }],
    nextScheduleId: 502,
    conflicts,
  }
  const database = {
    state,
    async getConnection() {
      return {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async execute(query, parameters) {
          if (query.includes('SELECT id') && query.includes('FROM class_schedules')) {
            const record = state.schedules.find((schedule) => (
              schedule.schoolId === parameters[0]
              && schedule.yearId === parameters[1]
              && schedule.termId === parameters[2]
              && schedule.sectionId === parameters[3]
              && (!query.includes('shift = ?') || schedule.shift === parameters[4])
            ))
            return [[record ? { id: record.id, shift: record.shift } : undefined].filter(Boolean)]
          }
          if (query.includes('SELECT id, name') && query.includes('FROM academic_terms')) {
            return [[
              { id: 1, name: 'Semester 1' },
              { id: 2, name: 'Semester 2' },
            ]]
          }
          if (query.includes('SELECT day_of_week AS dayOfWeek')) {
            return [state.entries
              .filter((entry) => entry.scheduleId === parameters[0])
              .map((entry) => ({
                dayOfWeek: entry.dayOfWeek,
                periodNumber: entry.periodNumber,
                subjectId: entry.subjectId,
                teacherId: entry.teacherId,
              }))]
          }
          if (query.includes('FROM section_subject_teachers assignment')) {
            return [[{
              subjectId: 12,
              subjectName: 'Mathematics',
              teacherId: 90,
              teacherName: 'Teacher',
              weeklyPeriods,
            }]]
          }
          if (query.includes('SELECT entry.school_id AS schoolId')) return [state.conflicts]
          if (query.includes('INSERT INTO class_schedules')) {
            state.schedules.push({
              id: state.nextScheduleId,
              schoolId: parameters[0],
              yearId: parameters[1],
              termId: parameters[2],
              sectionId: parameters[3],
              shift: parameters[4],
              status: 'Draft',
              createdBy: parameters[5],
              updatedBy: parameters[6],
              publishedBy: null,
              publishedAt: null,
            })
            return [{ insertId: state.nextScheduleId++ }]
          }
          if (query.includes('INSERT INTO class_schedule_entries')) {
            state.entries.push({
              scheduleId: parameters[0],
              schoolId: parameters[1],
              yearId: parameters[2],
              termId: parameters[3],
              sectionId: parameters[4],
              dayOfWeek: parameters[5],
              periodNumber: parameters[6],
              shift: parameters[7],
              subjectId: parameters[8],
              teacherId: parameters[9],
            })
            return [{ affectedRows: 1 }]
          }
          assert.fail(`Unexpected SQL in schedule-copy test: ${query}`)
        },
      }
    },
  }
  return database
}

test('copies Semester 1 slots into an independent Semester 2 draft once', async () => {
  const database = createScheduleDatabase()
  const input = {
    schoolId: 4,
    year: { id: 8, name: '2030/2031' },
    term: { id: 2, name: 'Term 2' },
    section: { id: 31 },
    userId: 7,
  }

  await copySemesterOneScheduleIfMissing(database, input)
  await copySemesterOneScheduleIfMissing(database, input)

  const secondSemesterSchedules = database.state.schedules.filter((schedule) => schedule.termId === 2)
  const secondSemesterEntries = database.state.entries.filter((entry) => entry.termId === 2)
  assert.equal(secondSemesterSchedules.length, 1)
  assert.equal(secondSemesterSchedules[0].status, 'Draft')
  assert.equal(secondSemesterSchedules[0].publishedBy, null)
  assert.equal(secondSemesterSchedules[0].publishedAt, null)
  assert.equal(secondSemesterEntries.length, 1)
  assert.equal(secondSemesterEntries[0].scheduleId, secondSemesterSchedules[0].id)
  assert.equal(secondSemesterEntries[0].termId, 2)
  assert.equal(database.state.schedules[0].status, 'Published')
  assert.equal(database.state.entries.filter((entry) => entry.termId === 1).length, 1)
})

test('preserves the source shift when copying a schedule to Semester 2', async () => {
  const database = createScheduleDatabase({ shift: 'Afternoon' })

  await copySemesterOneScheduleIfMissing(database, {
    schoolId: 4,
    year: { id: 8, name: '2030/2031' },
    term: { id: 2, name: 'Term 2' },
    section: { id: 31 },
    userId: 7,
    shift: 'Afternoon',
  })

  const semesterTwoSchedule = database.state.schedules.find((schedule) => schedule.termId === 2)
  assert.equal(semesterTwoSchedule.shift, 'Afternoon')
})

test('does not copy Morning assignments into an Afternoon semester schedule', async () => {
  const database = createScheduleDatabase({ shift: 'Morning' })

  await copySemesterOneScheduleIfMissing(database, {
    schoolId: 4,
    year: { id: 8, name: '2030/2031' },
    term: { id: 2, name: 'Semester 2' },
    section: { id: 31 },
    userId: 7,
    shift: 'Afternoon',
  })

  assert.equal(database.state.schedules.some((schedule) => schedule.termId === 2), false)
  assert.equal(database.state.entries.some((entry) => entry.termId === 2), false)
})

test('saves and publishes Afternoon independently from Morning assignments', async (t) => {
  const state = {
    schedules: [{
      id: 501,
      scheduleId: 501,
      status: 'Published',
      shift: 'Morning',
      schoolId: 4,
      yearId: 8,
      termId: 4,
      sectionId: 31,
    }],
    entries: [{
      id: 700,
      scheduleId: 501,
      shift: 'Morning',
      dayOfWeek: 'Monday',
      periodNumber: 1,
      subjectId: 12,
      subjectName: 'Mathematics',
      teacherId: 90,
      teacherName: 'Teacher',
    }],
    nextScheduleId: 502,
    conflictQuery: null,
  }
  const selectedSection = {
    id: 31,
    gradeLevel: 'Grade 9',
    sectionName: 'Section A',
    stream: null,
    academicYearLabel: '2019',
    academicTermId: 4,
    termStartDate: '2026-09-01',
  }
  const yearRows = [{
    id: 8,
    name: '2019',
    isActive: 1,
  }]
  const termRows = [{
    id: 4,
    academicYearId: 8,
    name: 'Semester 1',
    isActive: 1,
    isCurrent: 1,
  }]
  const executePoolQuery = async (query, parameters = []) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 4 }]]
    if (query.includes('SELECT id, name, is_active AS isActive') && query.includes('FROM academic_years')) {
      return [yearRows]
    }
    if (query.includes('SELECT id AS academicYearId') && query.includes('FROM academic_years')) {
      return [[{ academicYearId: 8, academicYear: '2019', yearStartDate: '2026-09-01', yearEndDate: '2027-08-31' }]]
    }
    if (query.includes('academic_year_id AS academicYearId') && query.includes('FROM academic_terms')) {
      return [termRows]
    }
    if (query.includes('SELECT id AS termId') && query.includes('FROM academic_terms')) {
      return [[{ termId: 4, semester: 'Semester 1', startDate: '2026-09-01', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('SELECT section.id, section.grade_level')) return [[selectedSection]]
    if (query.includes('SELECT id AS scheduleId, shift')) {
      const selected = state.schedules.find((schedule) => schedule.shift === parameters[4])
      return [[selected ? { ...selected } : undefined].filter(Boolean)]
    }
    if (query.includes('SELECT entry.id, entry.day_of_week AS dayOfWeek')) {
      return [state.entries
        .filter((entry) => entry.scheduleId === parameters[0])
        .map((entry) => ({ ...entry }))]
    }
    assert.fail(`Unexpected pool query in independent shift test: ${query}`)
  }
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes('SELECT id, status, shift')) {
        const selected = state.schedules.find((schedule) => schedule.shift === parameters[4])
        return [[selected ? { id: selected.id, status: selected.status, shift: selected.shift } : undefined].filter(Boolean)]
      }
      if (query.includes('FROM section_subject_teachers assignment')) {
        return [[{
          subjectId: 12,
          subjectName: 'Mathematics',
          teacherId: 90,
          teacherName: 'Teacher',
          weeklyPeriods: 4,
        }]]
      }
      if (query.includes('SELECT entry.school_id AS schoolId')) {
        state.conflictQuery = { query, parameters }
        return [[]]
      }
      if (query.includes('INSERT INTO class_schedules')) {
        const schedule = {
          id: state.nextScheduleId,
          scheduleId: state.nextScheduleId,
          schoolId: parameters[0],
          yearId: parameters[1],
          termId: parameters[2],
          sectionId: parameters[3],
          shift: parameters[4],
          status: 'Draft',
        }
        state.schedules.push(schedule)
        return [{ insertId: state.nextScheduleId++ }]
      }
      if (query.includes('DELETE FROM class_schedule_entries')) {
        state.entries = state.entries.filter((entry) => entry.scheduleId !== parameters[0])
        return [{ affectedRows: 1 }]
      }
      if (query.includes('INSERT INTO class_schedule_entries')) {
        state.entries.push({
          scheduleId: parameters[0],
          schoolId: parameters[1],
          yearId: parameters[2],
          termId: parameters[3],
          sectionId: parameters[4],
          dayOfWeek: parameters[5],
          periodNumber: parameters[6],
          shift: parameters[7],
          subjectId: parameters[8],
          teacherId: parameters[9],
        })
        return [{ affectedRows: 1 }]
      }
      if (query.includes('SELECT id, status, academic_year_id AS academicYearId')) {
        const schedule = state.schedules.find((item) => item.id === parameters[0])
        return [[{
          id: schedule.id,
          status: schedule.status,
          academicYearId: schedule.yearId,
          termId: schedule.termId,
        }]]
      }
      if (query.includes('SELECT id AS academicYearId') && query.includes('FROM academic_years')) {
        return [[{ academicYearId: 8, academicYear: '2019', yearStartDate: '2026-09-01', yearEndDate: '2027-08-31' }]]
      }
      if (query.includes('SELECT id AS termId') && query.includes('FROM academic_terms')) {
        return [[{ termId: 4, semester: 'Semester 1', startDate: '2026-09-01', isActive: 1, isCurrent: 1 }]]
      }
      if (query.includes('SELECT COUNT(*) AS entryCount')) {
        return [[{ entryCount: state.entries.filter((entry) => entry.scheduleId === parameters[0]).length }]]
      }
      if (query.includes('UPDATE class_schedules') && query.includes('published_by')) {
        const schedule = state.schedules.find((item) => item.id === parameters[5])
        schedule.status = parameters[3]
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected SQL in independent shift test: ${query}`)
    },
  }

  t.mock.method(pool, 'execute', executePoolQuery)
  t.mock.method(pool, 'getConnection', async () => connection)
  const makeResponse = () => ({
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  })
  const response = makeResponse()

  const initialAfternoonResponse = makeResponse()
  await getManagedClassSchedule({
    user: { id: 7, role: 'Vice Principal' },
    query: { academicYearId: '8', termId: '4', sectionId: '31', shift: 'Afternoon' },
  }, initialAfternoonResponse, (error) => { throw error })
  assert.equal(initialAfternoonResponse.body.schedule, null)
  assert.deepEqual(initialAfternoonResponse.body.entries, [])

  await saveManagedClassSchedule({
    user: { id: 7, role: 'Vice Principal' },
    params: { sectionId: '31' },
    body: {
      academicYearId: 8,
      termId: 4,
      shift: 'Afternoon',
      entries: [{
        dayOfWeek: 'Tuesday',
        periodNumber: 1,
        subjectId: 12,
        teacherId: 90,
      }],
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200, response.body?.message)
  assert.equal(response.body.schedule.shift, 'Afternoon')
  assert.equal(response.body.schedule.status, 'Draft')
  assert.equal(state.schedules.length, 2)
  assert.equal(state.schedules[0].status, 'Published')
  assert.equal(state.schedules[0].shift, 'Morning')
  assert.deepEqual(state.entries.map(({ shift, dayOfWeek }) => [shift, dayOfWeek]), [
    ['Morning', 'Monday'],
    ['Afternoon', 'Tuesday'],
  ])
  assert.equal(response.body.entries[0].dayOfWeek, 'Tuesday')
  assert.match(state.conflictQuery.query, /schedule\.shift = \?/)

  const publishResponse = makeResponse()
  await updateClassScheduleStatus({
    user: { id: 7, role: 'Vice Principal' },
    params: { scheduleId: '502' },
    body: { status: 'Published' },
  }, publishResponse, (error) => { throw error })

  assert.equal(publishResponse.statusCode, 200)
  assert.equal(publishResponse.body.status, 'Published')
  assert.equal(state.schedules[0].status, 'Published')
  assert.equal(state.schedules[1].status, 'Published')

  const reloadResponse = makeResponse()
  await getManagedClassSchedule({
    user: { id: 7, role: 'Vice Principal' },
    query: { academicYearId: '8', termId: '4', sectionId: '31', shift: 'Afternoon' },
  }, reloadResponse, (error) => { throw error })
  assert.equal(reloadResponse.body.schedule.shift, 'Afternoon')
  assert.equal(reloadResponse.body.schedule.status, 'Published')
  assert.deepEqual(reloadResponse.body.entries.map((entry) => entry.dayOfWeek), ['Tuesday'])
})

test('does not prepare a Semester 1 schedule by copying its own slots', async () => {
  let connectionRequested = false
  const database = {
    async getConnection() {
      connectionRequested = true
      assert.fail('Semester 1 must not trigger a Semester 1-to-2 copy.')
    },
  }

  await copySemesterOneScheduleIfMissing(database, {
    schoolId: 4,
    year: { id: 8, name: '2030/2031' },
    term: { id: 1, name: 'Semester 1' },
    section: { id: 31 },
    userId: 7,
  })

  assert.equal(connectionRequested, false)
})

test('does not copy Semester 1 slots that violate current weekly assignments', async () => {
  const database = createScheduleDatabase({ weeklyPeriods: 0 })

  await assert.rejects(
    copySemesterOneScheduleIfMissing(database, {
      schoolId: 4,
      year: { id: 8, name: '2030/2031' },
      term: { id: 2, name: 'Semester 2' },
      section: { id: 31 },
      userId: 7,
    }),
    /Semester 1 slots cannot be copied/
  )

  assert.equal(database.state.schedules.some((schedule) => schedule.termId === 2), false)
})

test('does not copy slots that conflict with another Semester 2 section', async () => {
  const database = createScheduleDatabase({
    conflicts: [{
      schoolId: 4,
      academicYearId: 8,
      termId: 2,
      sectionId: 32,
      teacherId: 90,
      dayOfWeek: 'Monday',
      periodNumber: 1,
      teacherName: 'Teacher',
      gradeLevel: 'Grade 10',
      sectionName: 'Section B',
      stream: null,
    }],
  })

  await assert.rejects(
    copySemesterOneScheduleIfMissing(database, {
      schoolId: 4,
      year: { id: 8, name: '2030/2031' },
      term: { id: 2, name: 'Semester 2' },
      section: { id: 31 },
      userId: 7,
    }),
    /already scheduled/
  )

  assert.equal(database.state.schedules.some((schedule) => schedule.termId === 2), false)
})

test('student section assignment persists across semesters within the active academic year', async () => {
  let query
  let parameters
  const section = {
    id: 31,
    gradeLevel: 'Grade 10',
    sectionName: 'Section A',
    stream: null,
  }
  const result = await loadStudentSectionForAcademicYear({
    async execute(statement, values) {
      query = statement
      parameters = values
      return [[section]]
    },
  }, 18, 4, { id: 8, name: '2030/2031', termId: 2 })

  assert.match(query, /section\.academic_year_id = \?/)
  assert.doesNotMatch(query, /section\.academic_term_id/)
  assert.deepEqual(parameters, [18, 4, 8, '2030/2031'])
  assert.deepEqual(result, section)
})

test('schedule viewer options honor the selected school year and semester', async (t) => {
  const activeYear = { academicYearId: 19, academicYear: '2019 E.C' }
  const yearRows = [
    { id: 19, name: '2019 E.C', isActive: 1 },
    { id: 18, name: '2018 E.C', isActive: 0 },
  ]
  const terms = [
    { id: 29, academicYearId: 19, name: 'Semester 1', isCurrent: 1, isActive: 1 },
    { id: 30, academicYearId: 19, name: 'Semester 2', isCurrent: 0, isActive: 0 },
    { id: 28, academicYearId: 18, name: 'Semester 2', isCurrent: 0, isActive: 0 },
  ]
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('FROM users')) return [[{ schoolId: 4 }]]
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ ...activeYear, yearStartDate: null, yearEndDate: null }]]
    }
    if (query.includes('FROM academic_years')) return [yearRows]
    if (query.includes('FROM academic_terms') && query.includes('academic_year_id = ?')) {
      return [[{ termId: 29, semester: 'Semester 1', isCurrent: 1, isActive: 1 }]]
    }
    if (query.includes('FROM academic_terms')) return [terms]
    assert.fail(`Unexpected SQL in schedule options test: ${query}`)
  })

  const response = {
    body: null,
    json(body) {
      this.body = body
      return this
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
  }
  await getClassScheduleOptions({
    query: { academicYearId: '18', termId: '28' },
    user: { id: 71, role: 'Teacher' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, undefined)
  assert.equal(response.body.selectedAcademicYearId, 18)
  assert.equal(response.body.selectedTermId, 28)
  assert.deepEqual(response.body.academicYears.map((year) => year.id), [19, 18])
  assert.deepEqual(response.body.terms.map((term) => term.id), [28])
})

test('Vice Principal schedule options return every assigned subject for the selected section', async (t) => {
  const assignments = [
    { subjectId: 11, subjectName: 'Civics', teacherId: 101, teacherName: 'Getu Yibel', weeklyPeriods: 3 },
    { subjectId: 12, subjectName: 'Chemistry', teacherId: 102, teacherName: 'Teacher Kebete', weeklyPeriods: 4 },
    { subjectId: 13, subjectName: 'Biology', teacherId: 102, teacherName: 'Teacher Kebete', weeklyPeriods: 4 },
  ]
  let assignmentQuery = ''
  let assignmentParameters = []
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM users') && query.includes('school_id AS schoolId')) {
      return [[{ schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C', yearStartDate: null, yearEndDate: null }]]
    }
    if (query.includes('SELECT id, name, is_active AS isActive') && query.includes('FROM academic_years')) {
      return [[{ id: 19, name: '2019 E.C', isActive: 1 }]]
    }
    if (query.includes('SELECT id AS termId') && query.includes('FROM academic_terms')) {
      return [[{ termId: 29, semester: 'Semester 1', startDate: null, isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('academic_year_id AS academicYearId') && query.includes('FROM academic_terms')) {
      return [[{ id: 29, academicYearId: 19, name: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM academic_terms')) return [[{ id: 29, academicYearId: 19, name: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    if (query.includes('SELECT section.id, section.grade_level')) {
      return [[{
        id: 31,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
        academicYearLabel: '2019 E.C',
        academicTermId: 29,
        termStartDate: '2026-09-01',
      }]]
    }
    if (query.includes('FROM section_subject_teachers assignment')) {
      assignmentQuery = query
      assignmentParameters = parameters
      return [assignments]
    }
    assert.fail(`Unexpected SQL in Vice Principal schedule options test: ${query}`)
  })

  const response = {
    json(body) {
      this.body = body
      return this
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
  }
  await getClassScheduleOptions({
    query: { sectionId: '31' },
    user: { id: 71, role: 'Vice Principal' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, undefined)
  assert.equal(response.body.selectedSectionId, 31)
  assert.equal(response.body.assignments.length, 3)
  assert.deepEqual(response.body.assignments.map(({ subjectName }) => subjectName), [
    'Civics', 'Chemistry', 'Biology',
  ])
  assert.deepEqual(assignmentParameters, [4, 19, 31])
  assert.match(assignmentQuery, /assignment\.school_id = \? AND assignment\.academic_year_id = \?/)
  assert.match(assignmentQuery, /assignment\.section_id = \?/)
  assert.match(assignmentQuery, /user_roles assignedRole/)
})

test('student schedule query loads a selected-year schedule across semester rows', async (t) => {
  let scheduleQuery = ''
  let scheduleParameters = []
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('FROM users')) return [[{ schoolId: 4 }]]
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{
        academicYearId: 19,
        academicYear: '2019 E.C',
        yearStartDate: null,
        yearEndDate: null,
      }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ id: 19, name: '2019 E.C', isActive: 1 }]]
    }
    if (query.includes('FROM academic_terms') && query.includes('academic_year_id = ?')) {
      return [[{
        termId: 29,
        semester: 'Semester 1',
        startDate: null,
        isActive: 1,
        isCurrent: 1,
      }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{ id: 29, academicYearId: 19, name: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM students student')) {
      assert.match(query, /section\.academic_year_id = \?/)
      assert.doesNotMatch(query, /section\.academic_term_id/)
      assert.deepEqual(parameters, [studentId, 4, 19, '2019 E.C'])
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
      }]]
    }
    if (query.includes('FROM class_schedule_entries entry')) {
      scheduleQuery = query
      scheduleParameters = parameters
      return [[]]
    }
    assert.fail(`Unexpected SQL in student schedule test: ${query}`)
  })
  const studentId = 92
  const response = {
    body: null,
    json(body) {
      this.body = body
      return this
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
  }

  await getMyClassSchedule({
    query: {},
    user: { id: studentId, role: 'Student' },
  }, response, (error) => { throw error })

  assert.match(scheduleQuery, /entry\.academic_term_id = schedule\.academic_term_id/)
  assert.match(scheduleQuery, /selectedSchedule\.academic_term_id = \?/)
  assert.doesNotMatch(scheduleQuery, /schedule\.academic_term_id = \? AND entry\.academic_year_id/)
  assert.match(scheduleQuery, /section\.academic_year_id = \?/)
  assert.doesNotMatch(scheduleQuery, /section\.academic_term_id = \? OR section\.academic_term_id IS NULL/)
  assert.deepEqual(scheduleParameters, [29, 4, 19, 19, 19, '2019 E.C', 53])
  assert.equal(response.body.academicYear, '2019 E.C')
  assert.equal(response.body.semester, 'Semester 1')
  assert.deepEqual(response.body.entries, [])
})

test('student schedule carries forward the latest published same-year schedule when Semester 2 has no published rows', async (t) => {
  let scheduleQuery = ''
  const yearRows = [{ id: 19, name: '2019 E.C', isActive: 1 }]
  const termRows = [
    { id: 29, academicYearId: 19, name: 'Semester 1', startDate: '2026-09-01', endDate: '2027-01-31', isActive: 0, isCurrent: 0 },
    { id: 30, academicYearId: 19, name: 'Semester 2', startDate: '2027-02-01', endDate: '2027-06-30', isActive: 1, isCurrent: 1 },
  ]
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM users')) return [[{ schoolId: 4 }]]
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('FROM academic_years')) return [yearRows]
    if (query.includes('FROM academic_terms') && query.includes('academic_year_id = ?')) {
      return [[{
        termId: 30,
        semester: 'Semester 2',
        startDate: '2027-02-01',
        isActive: 1,
        isCurrent: 1,
      }]]
    }
    if (query.includes('FROM academic_terms')) return [termRows]
    if (query.includes('FROM students student')) {
      assert.doesNotMatch(query, /section\.academic_term_id/)
      return [[{
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
      }]]
    }
    if (query.includes('FROM class_schedule_entries entry')) {
      scheduleQuery = query
      assert.equal(parameters[0], 30)
      return [[{
        id: 700,
        scheduleId: 501,
        shift: 'Morning',
        termId: 29,
        termStartDate: '2026-09-01',
        hasSelectedSemesterSchedule: 0,
        dayOfWeek: 'Monday',
        periodNumber: 1,
        subjectId: 12,
        subjectName: 'Mathematics',
        teacherId: 90,
        teacherName: 'Teacher',
        sectionId: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        stream: null,
        status: 'Published',
      }]]
    }
    assert.fail(`Unexpected carried schedule query: ${query}`)
  })

  const response = {
    body: null,
    json(body) {
      this.body = body
      return this
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
  }
  await getMyClassSchedule({
    query: { academicYearId: '19', termId: '30' },
    user: { id: 92, role: 'Student' },
  }, response, (error) => { throw error })

  assert.equal(response.body.semester, 'Semester 2')
  assert.deepEqual(response.body.entries.map((entry) => entry.id), [700])
  assert.match(scheduleQuery, /selectedSchedule\.academic_term_id = \?/)
  assert.doesNotMatch(scheduleQuery, /WHERE schedule\.school_id = \? AND schedule\.academic_year_id = \?\s+AND schedule\.academic_term_id = \?/)
  assert.doesNotMatch(scheduleQuery, /section\.academic_term_id = \?/)
})

test('Kebede Alemu gets the teacher-scoped schedule with a Unit Leader session role', async (t) => {
  let scheduleQuery = ''
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) {
      return [[{ schoolId: 4 }]]
    }
    if (query.includes('SELECT account.id AS userId')) {
      return [[{ userId: 71, teacherId: 71, schoolId: 4 }]]
    }
    if (query.includes('FROM academic_years') && query.includes('is_active = TRUE')) {
      return [[{ academicYearId: 19, academicYear: '2019 E.C' }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{ id: 19, name: '2019 E.C', isActive: 1 }]]
    }
    if (query.includes('FROM academic_terms') && query.includes('academic_year_id = ?')) {
      return [[{ termId: 29, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[
        { id: 29, academicYearId: 19, name: 'Semester 1', startDate: '2026-09-01', isActive: 1, isCurrent: 0 },
        { id: 30, academicYearId: 19, name: 'Semester 2', startDate: '2027-02-01', isActive: 1, isCurrent: 1 },
      ]]
    }
    if (query.includes('FROM class_schedule_entries entry')) {
      scheduleQuery = query
      return [[
        { id: 1, termId: 29, termStartDate: '2026-09-01', hasSelectedSemesterSchedule: 0,
          sectionId: 53, shift: 'Morning', gradeLevel: 'Grade 9', sectionName: 'Section A' },
        { id: 2, termId: 29, termStartDate: '2026-09-01', hasSelectedSemesterSchedule: 0,
          sectionId: 54, shift: 'Morning', gradeLevel: 'Grade 10', sectionName: 'Section A' },
      ]]
    }
    if (query.includes('COUNT(DISTINCT student.id) AS studentCount')) {
      assert.match(query, /section\.id IN \(\?, \?\)/)
      return [[{ sectionId: 53, studentCount: 1 }]]
    }
    assert.fail(`Unexpected SQL in teacher schedule test: ${query}`)
  })

  for (const roleCase of [
    { role: 'Teacher', assignedRoles: ['Teacher'] },
    { role: 'Unit Leader', assignedRoles: ['Unit Leader', 'Teacher'] },
  ]) {
    const response = {
      statusCode: 200,
      body: null,
      json(body) {
        this.body = body
        return this
      },
      status(statusCode) {
        this.statusCode = statusCode
        return this
      },
    }
    await getMyClassSchedule({
      query: { academicYearId: '19', termId: '30' },
      user: { id: 71, name: 'Kebede Alemu', ...roleCase },
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.equal(response.body.semester, 'Semester 2')
    assert.deepEqual(response.body.entries.map((entry) => entry.sectionId), [53])
  }

  assert.match(scheduleQuery, /section_subject_teachers activeAssignment/)
  assert.match(scheduleQuery, /activeAssignment\.academic_year_id = schedule\.academic_year_id/)
})
