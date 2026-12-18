export function formatAbsentDays(value) {
  if (value === null || value === undefined || value === '') return '—'
  const absentDays = Number(value)
  return Number.isSafeInteger(absentDays) && absentDays >= 0 ? String(absentDays) : '—'
}
