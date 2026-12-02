import assert from 'node:assert/strict'
import test from 'node:test'
import { getActiveSections } from './academicVicePrincipalController.js'

test('gets sections using the active academic-year label when year IDs are reused', async () => {
  let query
  let parameters
  const rows = [{
    id: 58,
    gradeLevel: 'Grade 11',
    sectionName: 'Section B',
    academicYearId: 16,
    academicYearLabel: '2029/2030',
    academicTermId: 10,
    stream: 'Natural Science',
    homeroomTeacherId: 64,
    homeroomTeacherName: 'getu yibel',
    termStartDate: '2029-09-12',
  }]

  const sections = await getActiveSections({
    async execute(statement, values) {
      query = statement
      parameters = values
      return [rows]
    },
  }, 4, { academicYearId: 16, academicYear: '2029/2030', termId: 10 })

  assert.match(query, /section\.academic_year_label = \?/)
  assert.deepEqual(parameters, [4, '2029/2030', 10])
  assert.equal(sections.length, 1)
  assert.equal(sections[0].id, 58)
  assert.equal(sections[0].academicYearLabel, '2029/2030')
  assert.equal('academicTermId' in sections[0], false)
})

test('returns no sections when no active academic year is configured', async () => {
  const sections = await getActiveSections({
    execute() {
      assert.fail('The database should not be queried without an academic-year label.')
    },
  }, 4, null)

  assert.deepEqual(sections, [])
})
