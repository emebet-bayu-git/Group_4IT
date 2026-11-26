export function parseMark(value, maximum) {
  if (value === '' || value === null || value === undefined) return null
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !value.trim()) return null
  if (typeof value === 'string' && !/^-?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) return null
  const mark = Number(value)
  if (!Number.isFinite(mark) || mark < 0 || mark > maximum
    || Math.abs(mark * 100 - Math.round(mark * 100)) > 1e-8) return null
  return mark
}

export function isValidMarkPair(assessmentValue, finalValue) {
  const assessment = parseMark(assessmentValue, 40)
  const final = parseMark(finalValue, 60)
  return assessment !== null && final !== null && assessment + final <= 100
}
