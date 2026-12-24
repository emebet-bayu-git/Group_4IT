import assert from 'node:assert/strict'
import test from 'node:test'
import { getAssignedRoles, getAssignedRolesFromRows, normalizeRole } from './effectiveRoles.js'

test('normalizes and returns explicit assigned roles', async () => {
  const executor = {
    execute: async (query, parameters) => {
      assert.deepEqual(parameters, [12])
      assert.match(query, /assignedRole\.is_active = TRUE/)
      return [[
        { primaryRole: 'vice_principal', previousRole: null, role: 'vice principal' },
        { primaryRole: 'vice_principal', previousRole: null, role: 'Teacher' },
      ]]
    },
  }

  assert.equal(normalizeRole('VICE_PRINCIPAL'), 'Vice Principal')
  assert.equal(normalizeRole('system_admin'), 'Super Admin')
  assert.deepEqual(await getAssignedRoles({ id: 12 }, executor), ['Vice Principal', 'Teacher'])
})

test('returns only the assigned leadership role for a Teacher account with no classes', async () => {
  const executor = {
    execute: async (query, parameters) => {
      assert.deepEqual(parameters, [12])
      assert.doesNotMatch(query, /teacher_class_assignments|section_subject_teachers|teacher_subject_assignments/)
      return [[
        { primaryRole: 'Teacher', previousRole: null, role: 'Teacher' },
        { primaryRole: 'Teacher', previousRole: null, role: 'Vice Principal' },
      ]]
    },
  }

  assert.deepEqual(await getAssignedRoles({ id: 12 }, executor), ['Vice Principal'])
})

test('does not expose a previous role left active in user_roles', () => {
  assert.deepEqual(
    getAssignedRolesFromRows('Vice Principal', 'Teacher', [
      { role: 'Vice Principal', assignedBy: 3 },
      { role: 'Teacher', assignedBy: 9 },
    ]),
    ['Vice Principal']
  )
})

test('keeps the primary role when no separate leadership role is assigned', () => {
  assert.deepEqual(getAssignedRolesFromRows('Teacher', null, [{ role: 'Teacher' }]), ['Teacher'])
})

test('preserves the Teacher role for a Unit Leader promoted from Teacher', () => {
  assert.deepEqual(
    getAssignedRolesFromRows('Unit Leader', 'Teacher', [{ role: 'Unit Leader' }]),
    ['Unit Leader', 'Teacher']
  )
})

test('preserves both assigned roles when a Teacher also has a Unit Leader assignment', () => {
  assert.deepEqual(
    getAssignedRolesFromRows('Teacher', null, [{ role: 'Teacher' }, { role: 'Unit Leader' }]),
    ['Unit Leader', 'Teacher']
  )
})
