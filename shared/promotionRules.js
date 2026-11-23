function toMark(value) {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null
  const mark = Number(value)
  return Number.isFinite(mark) ? mark : null
}

export function isFailingMark(value) {
  const mark = toMark(value)
  return mark !== null && mark < 50
}

export function evaluatePromotion(values) {
  const marks = (Array.isArray(values) ? values : [])
    .map(toMark)
    .filter((mark) => mark !== null)
  if (!marks.length) return { average: null, failedSubjectCount: 0, promotionStatus: null }

  const rawAverage = marks.reduce((sum, mark) => sum + mark, 0) / marks.length
  const average = Math.round(rawAverage * 100) / 100
  const failedSubjectCount = marks.filter((mark) => mark < 50).length
  const requiredAverage = [50, 51, 53, 55][failedSubjectCount]
  const promotionStatus = failedSubjectCount >= 4 || rawAverage < requiredAverage
    ? 'Detained'
    : 'Promoted'

  return { average, failedSubjectCount, promotionStatus }
}
