function parseAcademicYearStart(value) {
  const match = String(value ?? '').match(/(\d{4})\s*(?:\/|[-\u2010-\u2015])\s*\d{4}/)
  return match ? Number(match[1]) : null
}

function getDateValue(value) {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''))
  return Number.isFinite(time) ? time : null
}

function normalizeAcademicYearName(value) {
  const text = String(value ?? '').trim()
  const year = /^(\d{4})/.exec(text)
  return year ? year[1] : text.toLowerCase().replace(/\s+/g, '')
}

export function getAcademicYearStart(value) {
  return parseAcademicYearStart(value)
}

export function mergeAcademicYearOptions(...groups) {
  const optionsByName = new Map()
  for (const year of groups.flat()) {
    const name = String(year?.name ?? year?.academicYear ?? '').trim()
    const key = normalizeAcademicYearName(name)
    if (!key) continue
    const existing = optionsByName.get(key)
    optionsByName.set(key, {
      id: existing?.id || name,
      name: existing?.name || name,
      startDate: year?.startDate ?? existing?.startDate ?? null,
    })
  }

  return [...optionsByName.values()]
    .sort((left, right) => (
      (getAcademicYearStart(right.name) ?? 0) - (getAcademicYearStart(left.name) ?? 0)
      || (getDateValue(right.startDate) ?? 0) - (getDateValue(left.startDate) ?? 0)
      || right.name.localeCompare(left.name)
    ))
    .map(({ id, name }) => ({ id, name }))
}
