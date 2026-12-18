import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidMarkPair, parseMark } from './markValidation.js'

test('accepts marks at each inclusive maximum', () => {
  assert.equal(parseMark(0, 40), 0)
  assert.equal(parseMark(40, 40), 40)
  assert.equal(parseMark('60', 60), 60)
  assert.equal(isValidMarkPair(40, 60), true)
})

test('rejects marks outside their allowed range and malformed values', () => {
  assert.equal(parseMark(-0.5, 40), null)
  assert.equal(parseMark(40.5, 40), null)
  assert.equal(parseMark(60.5, 60), null)
  assert.equal(parseMark(true, 40), null)
  assert.equal(parseMark(' ', 40), null)
  assert.equal(parseMark('0x10', 40), null)
  assert.equal(parseMark(1.001, 40), null)
})

test('rejects a pair whose combined total exceeds 100', () => {
  assert.equal(isValidMarkPair(40, 60.5), false)
  assert.equal(isValidMarkPair(40, 60), true)
})
