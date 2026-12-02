import assert from 'node:assert/strict'
import test from 'node:test'
import { getEffectiveRoles, normalizeRole } from './effectiveRoles.js'

test('normalizes role names and adds Teacher for the selected period assignment', async () => {
  const executor = {
    execute: async (_query, parameters) => {
      assert.deepEqual(parameters, [10, 16, 16, 12])
      return [[
        {
          primaryRole: 'vice_principal',
          previousRole: 'Teacher',
          assignedRole: 'vice principal',
          assignedBy: 3,
          hasActiveTeacherAssignment: 1,
        },
        {
          primaryRole: 'vice_principal',
          previousRole: 'Teacher',
          assignedRole: 'Teacher',
          assignedBy: null,
          hasActiveTeacherAssignment: 1,
        },
      ]]
    },
  }

  assert.equal(normalizeRole('VICE_PRINCIPAL'), 'Vice Principal')
  assert.equal(normalizeRole('system_admin'), 'Super Admin')
  assert.deepEqual(
    await getEffectiveRoles({ id: 12 }, executor, { academicYearId: 16, termId: 10 }),
    ['Vice Principal', 'Teacher']
  )
})

test('does not expose a historical Teacher role without a selected-period assignment', async () => {
  let query
  const executor = {
    execute: async (statement, parameters) => {
      query = statement
      assert.deepEqual(parameters, [11, 42, 42, 12])
      return [[{
        primaryRole: 'Vice Principal',
        previousRole: 'Teacher',
        assignedRole: 'teacher',
        assignedBy: null,
        hasActiveTeacherAssignment: 0,
      }]]
    },
  }

  assert.deepEqual(
    await getEffectiveRoles({ id: 12 }, executor, { academicYearId: 42, termId: 11 }),
    ['Vice Principal']
  )
  assert.match(query, /assignedSection\.academic_year_label/)
  assert.match(query, /assignedSection\.academic_term_id = selectedTerm\.id/)
})
