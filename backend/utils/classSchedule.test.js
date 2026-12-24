import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildClassScheduleViewerScope,
  findClassScheduleTeacherConflict,
  isActiveClassSchedulePeriod,
  selectPublishedScheduleEntriesForPeriod,
  selectClassScheduleSectionsForTerm,
  validateClassScheduleEntries,
  validateClassScheduleStatusChange,
} from './classSchedule.js'

const assignments = [
  { subjectId: 3, teacherId: 20, weeklyPeriods: 2 },
  { subjectId: 4, teacherId: 21, weeklyPeriods: 1 },
]

test('accepts assigned subjects within their weekly period limits', () => {
  const result = validateClassScheduleEntries([
    { dayOfWeek: 'Monday', periodNumber: 1, subjectId: 3, teacherId: 20 },
    { dayOfWeek: 'Tuesday', periodNumber: 2, subjectId: 3, teacherId: 20 },
    { dayOfWeek: 'Monday', periodNumber: 2, subjectId: 4, teacherId: 21 },
  ], assignments)

  assert.equal(result.valid, true)
  assert.equal(result.entries.length, 3)
})

test('rejects duplicate section periods and unassigned subject-teacher pairs', () => {
  const duplicateSlot = validateClassScheduleEntries([
    { dayOfWeek: 'Monday', periodNumber: 1, subjectId: 3, teacherId: 20 },
    { dayOfWeek: 'Monday', periodNumber: 1, subjectId: 4, teacherId: 21 },
  ], assignments)
  const unassignedPair = validateClassScheduleEntries([
    { dayOfWeek: 'Monday', periodNumber: 1, subjectId: 3, teacherId: 21 },
  ], assignments)

  assert.equal(duplicateSlot.valid, false)
  assert.match(duplicateSlot.message, /already occupied/)
  assert.equal(unassignedPair.valid, false)
  assert.match(unassignedPair.message, /not assigned/)
})

test('rejects periods outside the grid and excess weekly subject periods', () => {
  const invalidPeriod = validateClassScheduleEntries([
    { dayOfWeek: 'Sunday', periodNumber: 9, subjectId: 3, teacherId: 20 },
  ], assignments)
  const excessSubject = validateClassScheduleEntries([
    { dayOfWeek: 'Monday', periodNumber: 1, subjectId: 3, teacherId: 20 },
    { dayOfWeek: 'Tuesday', periodNumber: 1, subjectId: 3, teacherId: 20 },
    { dayOfWeek: 'Wednesday', periodNumber: 1, subjectId: 3, teacherId: 20 },
  ], assignments)

  assert.equal(invalidPeriod.valid, false)
  assert.equal(excessSubject.valid, false)
  assert.match(excessSubject.message, /weekly periods/)
})

test('teacher slot conflicts are isolated by school, academic year, and semester', () => {
  const candidate = {
    schoolId: 2,
    academicYearId: 12,
    termId: 5,
    sectionId: 31,
    shift: 'Morning',
    dayOfWeek: 'Wednesday',
    periodNumber: 3,
    teacherId: 20,
  }
  const sameSlotOtherSection = { ...candidate, sectionId: 32 }
  const otherSemester = { ...sameSlotOtherSection, termId: 6 }
  const otherYear = { ...sameSlotOtherSection, academicYearId: 13 }
  const otherSchool = { ...sameSlotOtherSection, schoolId: 3 }
  const otherShift = { ...sameSlotOtherSection, shift: 'Afternoon' }

  assert.equal(findClassScheduleTeacherConflict([candidate], [sameSlotOtherSection])?.conflict.sectionId, 32)
  assert.equal(findClassScheduleTeacherConflict([candidate], [otherShift]), null)
  assert.equal(findClassScheduleTeacherConflict([candidate], [otherSemester, otherYear, otherSchool, otherShift]), null)
})

test('publishing requires an authorized role and at least one schedule period', () => {
  assert.equal(validateClassScheduleStatusChange({
    role: 'Vice Principal',
    status: 'Published',
    entryCount: 1,
  }).valid, true)
  assert.equal(validateClassScheduleStatusChange({
    role: 'Principal',
    status: 'Published',
    entryCount: 0,
  }).valid, false)
  assert.equal(validateClassScheduleStatusChange({
    role: 'Teacher',
    status: 'Published',
    entryCount: 2,
  }).valid, false)
})

test('student schedule scope excludes drafts and is limited to the assigned section', () => {
  const scope = buildClassScheduleViewerScope('Student', { sectionId: 31, userId: 20 })

  assert.match(scope.sql, /schedule\.status = 'Published'/)
  assert.match(scope.sql, /entry\.section_id = \?/)
  assert.deepEqual(scope.parameters, [31])
})

test('teacher schedule scope includes published teaching slots and homeroom sections only', () => {
  const scope = buildClassScheduleViewerScope('Teacher', { sectionId: 31, userId: 20 })

  assert.match(scope.sql, /schedule\.status = 'Published'/)
  assert.match(scope.sql, /entry\.teacher_id = \? OR section\.homeroom_teacher_id = \?/)
  assert.deepEqual(scope.parameters, [20, 20])
})

test('teacher schedule scope resolves teaching assignments by teacher ID and homeroom by user ID', () => {
  const scope = buildClassScheduleViewerScope('Teacher', {
    sectionId: 31,
    userId: 20,
    teacherId: 30,
  })

  assert.deepEqual(scope.parameters, [30, 20])
})

test('Unit Leader schedule reads are limited to homeroom and assigned sections', () => {
  const scope = buildClassScheduleViewerScope('Unit Leader', { userId: 20 })

  assert.match(scope.sql, /schedule\.status = 'Published'/)
  assert.match(scope.sql, /section\.homeroom_teacher_id = \?/)
  assert.match(scope.sql, /unit_leader_section_assignments/)
  assert.match(scope.sql, /assignment\.academic_year_id = schedule\.academic_year_id/)
  assert.deepEqual(scope.parameters, [20, 20])
})

test('published viewer schedules use the selected semester or latest earlier schedule per section', () => {
  const visibleEntries = selectPublishedScheduleEntriesForPeriod([
    { id: 11, scheduleId: 101, sectionId: 31, shift: 'Morning', termId: 1, termStartDate: '2030-09-01', hasSelectedSemesterSchedule: false },
    { id: 12, scheduleId: 102, sectionId: 31, shift: 'Morning', termId: 2, termStartDate: '2031-02-01', hasSelectedSemesterSchedule: false },
    { id: 21, scheduleId: 201, sectionId: 32, shift: 'Morning', termId: 2, termStartDate: '2031-02-01', hasSelectedSemesterSchedule: true },
    { id: 22, scheduleId: 202, sectionId: 32, shift: 'Morning', termId: 3, termStartDate: '2031-06-01', hasSelectedSemesterSchedule: true },
  ], 3, '2031-06-01')

  assert.deepEqual(visibleEntries.map((entry) => entry.id), [12, 22])
})

test('section options exclude sections configured only for another semester', () => {
  const sections = selectClassScheduleSectionsForTerm([
    { id: 21, gradeLevel: 'Grade 10', sectionName: 'Section A', academicTermId: 1, termStartDate: '2030-09-01' },
    { id: 22, gradeLevel: 'Grade 11', sectionName: 'Section A', academicTermId: 1, stream: 'Natural Science', termStartDate: '2030-09-01' },
  ], 2)

  assert.deepEqual(sections, [])
})

test('section options prefer selected-semester sections while retaining year-wide sections', () => {
  const sections = selectClassScheduleSectionsForTerm([
    { id: 11, gradeLevel: 'Grade 10', sectionName: 'A', academicTermId: 1, termStartDate: '2030-09-01' },
    { id: 12, gradeLevel: 'Grade 10', sectionName: 'Section A', academicTermId: null },
    { id: 13, gradeLevel: 'Grade 10', sectionName: 'section a', academicTermId: 2, termStartDate: '2031-02-01' },
    { id: 14, gradeLevel: 'Grade 9', sectionName: 'Section B', academicTermId: null },
  ], 2, '2031-02-01')

  assert.deepEqual(sections.map((section) => section.id), [13, 14])
  assert.equal('academicTermId' in sections[1], false)
})

test('section options carry forward prior-semester sections when the active semester has none', () => {
  const sections = selectClassScheduleSectionsForTerm([
    { id: 11, gradeLevel: 'Grade 10', sectionName: 'A', academicTermId: 1, termStartDate: '2030-09-01' },
    { id: 12, gradeLevel: 'Grade 9', sectionName: 'B', academicTermId: 1, termStartDate: '2030-09-01' },
    { id: 13, gradeLevel: 'Grade 11', sectionName: 'C', academicTermId: 3, termStartDate: '2031-06-01' },
  ], 2, '2031-02-01')

  assert.deepEqual(sections.map((section) => section.id), [11, 12])
})

test('schedule builder accepts only the active academic year and semester', () => {
  const activePeriod = {
    year: { id: 8 },
    term: { id: 21 },
    activeAcademicYearId: 8,
    activeTermId: 21,
  }

  assert.equal(isActiveClassSchedulePeriod(activePeriod), true)
  assert.equal(isActiveClassSchedulePeriod({
    ...activePeriod,
    year: { id: 7 },
  }), false)
  assert.equal(isActiveClassSchedulePeriod({
    ...activePeriod,
    term: { id: 20 },
  }), false)
  assert.equal(isActiveClassSchedulePeriod({
    ...activePeriod,
    activeTermId: 0,
  }), false)
})
