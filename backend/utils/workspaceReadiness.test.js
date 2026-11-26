import assert from 'node:assert/strict'
import test from 'node:test'
import { isSystemAdminReadRouteAvailableDuringStartup } from './workspaceReadiness.js'

test('allows only protected read-only System Admin routes while workspace setup is degraded', () => {
  for (const path of [
    '/admin/access',
    '/admin/school-admins',
    '/admin/system-overview',
    '/system-admin/status',
  ]) {
    assert.equal(isSystemAdminReadRouteAvailableDuringStartup('GET', path), true)
  }

  assert.equal(isSystemAdminReadRouteAvailableDuringStartup('POST', '/admin/schools'), false)
  assert.equal(isSystemAdminReadRouteAvailableDuringStartup('DELETE', '/admin/school-admins'), false)
  assert.equal(isSystemAdminReadRouteAvailableDuringStartup('GET', '/admin/users'), false)
})
