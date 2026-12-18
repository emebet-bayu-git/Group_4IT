import assert from 'node:assert/strict'
import test from 'node:test'
import { getActiveSchoolSignatories } from './activeSchoolSignatories.js'

test('loads only active role holders from the requested school, ordered by most recently updated', async () => {
  const calls = []
  const executor = {
    async execute(query, parameters) {
      calls.push({ query, parameters })
      const role = parameters[1]
      return [[{
        id: role === 'Principal' ? 12 : 20,
        name: `${role} user`,
        role,
        signatureUrl: role === 'Principal' ? null : `/uploads/${role}.png`,
      }]]
    },
  }

  const signatories = await getActiveSchoolSignatories(executor, '7')

  assert.equal(calls.length, 4)
  for (const { query, parameters } of calls) {
    assert.deepEqual(parameters, [7, parameters[1], parameters[1]])
    assert.match(query, /candidate\.school_id = \? AND candidate\.is_active = TRUE/)
    assert.match(query, /candidate\.role = \?/)
    assert.match(query, /assignedRole\.role = \? AND assignedRole\.is_active = TRUE/)
    assert.match(query, /ORDER BY candidate\.updated_at DESC, candidate\.id DESC\s+LIMIT 1/)
  }
  assert.equal(signatories.principal.name, 'Principal user')
  assert.equal(signatories.principal.signatureUrl, null)
  assert.equal(signatories.registrar.signatureUrl, '/uploads/Registrar.png')
})

test('returns null when no active account currently holds a requested role', async () => {
  const signatories = await getActiveSchoolSignatories({
    execute: async () => [[]],
  }, 7)

  assert.deepEqual(signatories, {
    principal: null,
    vicePrincipal: null,
    registrar: null,
    teacher: null,
  })
})

test('rejects invalid school IDs rather than querying across schools', async () => {
  await assert.rejects(
    getActiveSchoolSignatories({ execute: async () => assert.fail('Unexpected query') }, 0),
    /valid school ID/,
  )
})
