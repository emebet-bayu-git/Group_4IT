import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isValidEthiopianMobilePhone,
  normalizeEthiopianMobilePhone,
} from './ethiopianMobilePhone.js'

test('normalizes Ethiopian country-code and formatted mobile numbers', () => {
  assert.equal(normalizeEthiopianMobilePhone('+2519 1234-5678'), '0912345678')
  assert.equal(normalizeEthiopianMobilePhone('+251 (7) 123-45678'), '0712345678')
  assert.equal(normalizeEthiopianMobilePhone('09 (123) 45-678'), '0912345678')
  assert.equal(normalizeEthiopianMobilePhone('07-1234-5678'), '0712345678')
})

test('accepts only ten-digit Ethiopian mobile numbers after normalization', () => {
  assert.equal(isValidEthiopianMobilePhone('+2519 1234-5678'), true)
  assert.equal(isValidEthiopianMobilePhone('+2517 1234-5678'), true)
  assert.equal(isValidEthiopianMobilePhone('0912345678'), true)
  assert.equal(isValidEthiopianMobilePhone('0712345678'), true)
  assert.equal(isValidEthiopianMobilePhone('09123456789'), false)
  assert.equal(isValidEthiopianMobilePhone('123456789012345678901234'), false)
  assert.equal(isValidEthiopianMobilePhone('09123abc78'), false)
})
