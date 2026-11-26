import assert from 'node:assert/strict'
import test from 'node:test'
import { rankSectionStudents } from './sectionRanking.js'

const student = (name, totals) => ({
  name,
  results: totals.map((total100) => ({ total100 })),
})

test('sorts by average, then total, and assigns standard competition ranks', () => {
  const ranked = rankSectionStudents([
    student('D', [65, 65, 65]),
    student('A', [66.67, 66.67, 66.67]),
    student('C', [66.67, 66.67, 66.67]),
    student('B', [66.67, 66.67, 66.68]),
  ])

  assert.deepEqual(ranked.map(({ name, sectionRank }) => [name, sectionRank]), [
    ['B', 1],
    ['A', 2],
    ['C', 2],
    ['D', 4],
  ])
})

test('leaves students with incomplete marks unranked after complete students', () => {
  const ranked = rankSectionStudents([
    student('Incomplete', [90, null]),
    student('Complete', [70, 80]),
  ])

  assert.deepEqual(ranked.map(({ name, sectionRank, averagePercent, overallTotal }) => (
    [name, sectionRank, averagePercent, overallTotal]
  )), [
    ['Complete', 1, 75, 150],
    ['Incomplete', null, null, null],
  ])
})
