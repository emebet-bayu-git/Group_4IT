import assert from 'node:assert/strict'
import test from 'node:test'
import { hasMultipleAssignedRoles, normalizeRole } from './roles.js'

test('normalizes Super Admin and System Admin aliases case-insensitively', () => {
  for (const role of ['Super Admin', 'super_admin', 'SUPER ADMIN', 'system_admin', 'System Admin']) {
    assert.equal(normalizeRole(role), 'Super Admin')
  }
})

test('normalizes other supported roles and rejects unknown roles', () => {
  assert.equal(normalizeRole('vice_principal'), 'Vice Principal')
  assert.equal(normalizeRole('unrecognized role'), null)
  assert.equal(normalizeRole(null), null)
})

test('enables role switching only when multiple roles are assigned', () => {
  assert.equal(hasMultipleAssignedRoles(['Vice Principal']), false)
  assert.equal(hasMultipleAssignedRoles(['Vice Principal', 'Teacher']), true)
  assert.equal(hasMultipleAssignedRoles([]), false)
})
