function toScore(value) {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null
  const score = Number(value)
  return Number.isFinite(score) ? score : null
}

function round(value) {
  return Math.round(value * 100) / 100
}

export function rankSectionStudents(students) {
  const ranked = (Array.isArray(students) ? students : [])
    .map((student) => {
      const totals = (Array.isArray(student.results) ? student.results : [])
        .map((result) => toScore(result.total100))
      const complete = totals.length > 0 && totals.every((total) => total !== null)
      const total = complete ? totals.reduce((sum, score) => sum + score, 0) : null
      const averagePercent = total === null ? null : round(total / totals.length)
      const failedCount = Number.isInteger(student.failedCount)
        ? student.failedCount
        : totals.filter((score) => score !== null && score < 50).length

      return {
        ...student,
        overallTotal: total === null ? null : round(total),
        averagePercent,
        failedCount,
      }
    })
    .sort((left, right) => {
      if (left.averagePercent === null) return right.averagePercent === null
        ? String(left.name || '').localeCompare(String(right.name || ''))
        : 1
      if (right.averagePercent === null) return -1
      return right.averagePercent - left.averagePercent
        || right.overallTotal - left.overallTotal
        || String(left.name || '').localeCompare(String(right.name || ''))
    })

  let rank = 0
  let rankedCount = 0
  let previousAverage = null
  let previousTotal = null

  return ranked.map((student) => {
    if (student.averagePercent === null) return { ...student, sectionRank: null }

    rankedCount += 1
    if (student.averagePercent !== previousAverage || student.overallTotal !== previousTotal) {
      rank = rankedCount
    }
    previousAverage = student.averagePercent
    previousTotal = student.overallTotal
    return { ...student, sectionRank: rank }
  })
}
