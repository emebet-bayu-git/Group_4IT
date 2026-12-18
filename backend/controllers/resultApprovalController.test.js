import assert from 'node:assert/strict'
import test from 'node:test'
import { hasActingPrincipalAuthority } from './resultApprovalController.js'

function createExecutor(delegationRow) {
  let delegationQuery = ''
  const executor = {
    execute: async (query, parameters) => {
      if (query.includes('FROM principal_result_approval_delegations delegation')) {
        delegationQuery = query
        assert.deepEqual(parameters, [8, 21])
        return [[delegationRow].filter(Boolean)]
      }
      assert.deepEqual(parameters, [21, 8])
      return [[{ id: 21, name: 'Selam Bayu', role: 'Vice Principal' }]]
    },
  }
  return { executor, getDelegationQuery: () => delegationQuery }
}

test('reports Acting Principal authority only for an active delegation', async () => {
  const { executor, getDelegationQuery } = createExecutor({ id: 5 })

  assert.equal(await hasActingPrincipalAuthority(executor, 8, 21), true)
  assert.match(getDelegationQuery(), /delegation\.revoked_at IS NULL/)
  assert.match(getDelegationQuery(), /delegation\.starts_at <= UTC_TIMESTAMP\(\)/)
  assert.match(getDelegationQuery(), /delegation\.ends_at > UTC_TIMESTAMP\(\)/)
})

test('reports no Acting Principal authority when the active delegation is absent', async () => {
  const { executor } = createExecutor(null)

  assert.equal(await hasActingPrincipalAuthority(executor, 8, 21), false)
  assert.equal(await hasActingPrincipalAuthority(executor, null, 21), false)
})
