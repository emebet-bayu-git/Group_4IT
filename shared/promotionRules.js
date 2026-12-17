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
  const subjectMarks = (Array.isArray(values) ? values : []).map(toMark)
  const marks = subjectMarks.filter((mark) => mark !== null)
  if (!marks.length) return { average: null, failedSubjectCount: 0, promotionStatus: null }

  const rawAverage = marks.reduce((sum, mark) => sum + mark, 0) / marks.length
  const complete = marks.length === subjectMarks.length
  const average = complete ? Math.round(rawAverage * 100) / 100 : null
  const failedSubjectCount = marks.filter((mark) => mark < 50).length
  const requiredAverage = [50, 51, 53, 55][failedSubjectCount]
  const promotionStatus = failedSubjectCount > 3
    ? 'Retained'
    : !complete
      ? null
      : rawAverage < requiredAverage
        ? 'Retained'
        : 'Promoted'

  return { average, failedSubjectCount, promotionStatus }
}

export function evaluateAnnualPromotion(subjects) {
  const rows = (Array.isArray(subjects) ? subjects : []).map((subject) => ({
    ...subject,
    semester1: toMark(subject?.semester1),
    semester2: toMark(subject?.semester2),
  }))
  const complete = rows.length > 0
    && rows.every((subject) => subject.semester1 !== null && subject.semester2 !== null)
  const annualMarks = rows.map((subject) => (
    subject.semester1 === null || subject.semester2 === null
      ? null
      : (subject.semester1 + subject.semester2) / 2
  ))
  const decision = complete ? evaluatePromotion(annualMarks) : null
  return {
    complete,
    average: decision?.average ?? null,
    failedSubjectCount: decision?.failedSubjectCount ?? null,
    promotionStatus: decision?.promotionStatus ?? null,
    subjects: rows.map((subject, index) => ({
      ...subject,
      annualMark: annualMarks[index] === null
        ? null
        : Math.round(annualMarks[index] * 100) / 100,
      isFailing: annualMarks[index] !== null && annualMarks[index] < 50,
    })),
  }
}
