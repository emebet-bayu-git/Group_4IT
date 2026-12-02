import assert from 'node:assert/strict'
import test from 'node:test'
import {
  copySemesterOneScheduleIfMissing,
  loadStudentSectionForAcademicYear,
} from './classScheduleController.js'

function createScheduleDatabase({ weeklyPeriods = 3, conflicts = [] } = {}) {
  const state = {
    schedules: [{ id: 501, schoolId: 4, yearId: 8, termId: 1, sectionId: 31, status: 'Published' }],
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
            ))
            return [[record ? { id: record.id } : undefined].filter(Boolean)]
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
              status: 'Draft',
              createdBy: parameters[4],
              updatedBy: parameters[5],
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
              subjectId: parameters[7],
              teacherId: parameters[8],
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

test('student section assignment is resolved for the academic year without a semester restriction', async () => {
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
  }, 18, 4, { id: 8, name: '2030/2031' })

  assert.match(query, /section\.academic_year_id = \?/)
  assert.doesNotMatch(query, /section\.academic_term_id/)
  assert.deepEqual(parameters, [18, 4, 8, '2030/2031'])
  assert.deepEqual(result, section)
})
