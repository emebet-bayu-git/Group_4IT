import assert from 'node:assert/strict'
import test from 'node:test'
import { getEffectiveRoles, normalizeRole } from './effectiveRoles.js'

test('normalizes role names and adds Teacher for active-year teaching assignments', async () => {
  const executor = {
    execute: async () => [[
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
    ]],
  }

  assert.equal(normalizeRole('VICE_PRINCIPAL'), 'Vice Principal')
  assert.equal(normalizeRole('system_admin'), 'Super Admin')
  assert.deepEqual(await getEffectiveRoles({ id: 12 }, executor), ['Vice Principal', 'Teacher'])
})

test('does not expose a historical previous role without an active teaching assignment', async () => {
  const executor = {
    execute: async () => [[{
      primaryRole: 'Vice Principal',
      previousRole: 'Teacher',
      assignedRole: 'teacher',
      assignedBy: null,
      hasActiveTeacherAssignment: 0,
    }]],
  }

  assert.deepEqual(await getEffectiveRoles({ id: 12 }, executor), ['Vice Principal'])
})
