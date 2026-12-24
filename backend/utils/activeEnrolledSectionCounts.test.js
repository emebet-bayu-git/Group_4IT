import assert from 'node:assert/strict'
import test from 'node:test'
import { getActiveEnrolledSectionCounts } from './activeEnrolledSectionCounts.js'

test('counts only active enrolled students in active school sections and term', async () => {
  let observedQuery = ''
  let observedParameters
  const counts = await getActiveEnrolledSectionCounts({
    async execute(query, parameters) {
      observedQuery = query
      observedParameters = parameters
      return [[
        { sectionId: 53, studentCount: 2 },
      ]]
    },
  }, 4, {
    academicYearId: 19,
    academicYear: '2019 E.C',
    termId: 29,
  })

  assert.match(observedQuery, /section\.school_id = \? AND section\.is_active = TRUE/)
  assert.match(observedQuery, /section\.academic_year_id = \?/)
  assert.match(observedQuery, /section\.academic_term_id = \?/)
  assert.match(observedQuery, /student\.enrollment_year_id = \?/)
  assert.match(observedQuery, /student\.section_status/)
  assert.match(observedQuery, /student\.academic_status/)
  assert.deepEqual(observedParameters, [19, '2019 E.C', 4, 19, '2019 E.C', 29])
  assert.deepEqual([...counts], [[53, 2]])
})

test('returns no enrolled-section counts without an active term', async () => {
  const counts = await getActiveEnrolledSectionCounts({
    execute() {
      assert.fail('A period without an active term must not query section enrollments.')
    },
  }, 4, { academicYearId: 19, academicYear: '2019 E.C', termId: null })

  assert.deepEqual([...counts], [])
})

test('counts enrollment for teacher-selected carried-over sections by identity', async () => {
  let observedQuery = ''
  let observedParameters
  const counts = await getActiveEnrolledSectionCounts({
    async execute(query, parameters) {
      observedQuery = query
      observedParameters = parameters
      return [[{ sectionId: 53, studentCount: 2 }]]
    },
  }, 4, {
    academicYearId: 19,
    academicYear: '2019 E.C',
    termId: 29,
  }, [53])

  assert.match(observedQuery, /section\.id IN \(\?\)/)
  assert.doesNotMatch(observedQuery, /section\.academic_term_id = \? OR section\.academic_term_id IS NULL/)
  assert.deepEqual(observedParameters, [19, '2019 E.C', 4, 19, '2019 E.C', 53])
  assert.deepEqual([...counts], [[53, 2]])
})
