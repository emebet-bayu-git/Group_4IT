export const TRANSCRIPT_GRADES = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']

export const TRANSCRIPT_SUBJECTS = [
  'Amharic',
  'English',
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Geography',
  'History',
  'Civics & Ethical',
  'Information Technology',
  'H.P.E / Sport',
  'Economics',
  'Agriculture',
]

export const normalizeTranscriptSemester = (semester) => String(semester || '')
  .trim()
  .replace(/^(?:term|semister)\s*/i, 'Semester ')
  .toLowerCase()

export const transcriptNumber = (value) => {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function normalizeTranscriptRecords(records) {
  if (!Array.isArray(records)) return []
  return records.filter((record) => record && typeof record === 'object' && !Array.isArray(record))
    .map((record) => ({
      ...record,
      gradeLevel: typeof record.gradeLevel === 'string' ? record.gradeLevel : '',
      academicYear: typeof record.academicYear === 'string' ? record.academicYear : '',
      semester: typeof record.semester === 'string' ? record.semester : '',
      sectionName: typeof record.sectionName === 'string' ? record.sectionName : '',
      stream: typeof record.stream === 'string' ? record.stream : '',
      subjects: Array.isArray(record.subjects)
        ? record.subjects
          .filter((subject) => subject && typeof subject === 'object' && !Array.isArray(subject))
          .map((subject) => ({
            ...subject,
            name: typeof subject.name === 'string' ? subject.name.trim() : '',
            total100: transcriptNumber(subject.total100),
          }))
          .filter((subject) => subject.name)
        : [],
    }))
}

function academicYearStart(value) {
  const match = String(value || '').match(/^\s*(\d{4})\s*[/-]\s*\d{4}\s*$/)
  return match ? Number(match[1]) : -1
}

function getSubjectMark(period, subject) {
  const matchingSubject = period?.subjects?.find(
    (item) => String(item.name || '').trim().toLowerCase() === String(subject || '').trim().toLowerCase()
  )
  return transcriptNumber(matchingSubject?.total100)
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

export function buildTranscriptData(records = [], priorRecords = []) {
  const allRecords = [
    ...normalizeTranscriptRecords(records),
    ...normalizeTranscriptRecords(priorRecords),
  ]
  const subjectNames = [...TRANSCRIPT_SUBJECTS]
  for (const record of allRecords) {
    for (const subject of record.subjects || []) {
      if (!subjectNames.some((name) => name.toLowerCase() === String(subject.name || '').toLowerCase())) {
        subjectNames.push(subject.name)
      }
    }
  }

  const grades = TRANSCRIPT_GRADES.map((gradeLevel) => {
    const gradeRecords = allRecords.filter((record) => record.gradeLevel === gradeLevel)
    const availableYears = [...new Set(gradeRecords.map((record) => record.academicYear).filter(Boolean))]
      .sort((left, right) => academicYearStart(right) - academicYearStart(left))
    const academicYear = availableYears[0] || ''
    const yearRecords = gradeRecords.filter((record) => record.academicYear === academicYear)
    const periodForSemester = (semester) => {
      const candidates = yearRecords.filter(
        (record) => normalizeTranscriptSemester(record.semester) === `semester ${semester}`
      )
      return candidates.find((record) => !record.isPriorSchoolRecord) || candidates[0] || null
    }
    const semester1 = periodForSemester(1)
    const semester2 = periodForSemester(2)
    const sourceSchoolNames = [...new Set([semester1, semester2].map((record) => {
      const name = String(record?.sourceSchoolName || '').trim()
      if (!name) return ''
      const identifier = String(record?.sourceSchoolIdentifier || '').trim()
      return identifier ? `${name} (${identifier})` : name
    }).filter(Boolean))]
    const recordedStreams = [semester1?.stream, semester2?.stream].filter(Boolean)
    const annualStreamConsistent = !['Grade 11', 'Grade 12'].includes(gradeLevel)
      || new Set(recordedStreams).size <= 1
    const annualMarks = (annualStreamConsistent ? subjectNames : [])
      .map((subject) => average([getSubjectMark(semester1, subject), getSubjectMark(semester2, subject)]
        .filter((mark) => mark !== null)))
      .filter((mark) => mark !== null)
    const semesterAverage = (period) => average((period?.subjects || [])
      .map((subject) => transcriptNumber(subject.total100))
      .filter((mark) => mark !== null))
    const semesterTotal = (period) => {
      const marks = (period?.subjects || [])
        .map((subject) => transcriptNumber(subject.total100))
        .filter((mark) => mark !== null)
      return marks.length ? marks.reduce((sum, mark) => sum + mark, 0) : null
    }
    const annualTotal = annualMarks.length
      ? annualMarks.reduce((sum, mark) => sum + mark, 0)
      : null

    return {
      gradeLevel,
      academicYear,
      sourceSchoolNames,
      sectionName: yearRecords.find((record) => record.sectionName)?.sectionName || '',
      stream: [...new Set(yearRecords.map((record) => record.stream).filter(Boolean))].join(' / '),
      semester1,
      semester2,
      semester1Total: semesterTotal(semester1),
      semester2Total: semesterTotal(semester2),
      annualTotal,
      semester1Average: semesterAverage(semester1),
      semester2Average: semesterAverage(semester2),
      annualAverage: average(annualMarks),
      semester1Rank: semester1?.sectionRank ?? null,
      semester2Rank: semester2?.sectionRank ?? null,
      annualRank: semester2?.annualRank ?? semester2?.sectionRank
        ?? semester1?.annualRank ?? semester1?.sectionRank ?? null,
      findMark: getSubjectMark,
    }
  })

  return { grades, subjectNames }
}
