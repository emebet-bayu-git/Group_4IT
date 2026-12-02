import path from 'node:path'

const allowedAttachmentTypes = new Map([
  ['.pdf', { mimeType: 'application/pdf', signature: (buffer) => buffer.subarray(0, 5).toString() === '%PDF-' }],
  ['.jpg', { mimeType: 'image/jpeg', signature: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff }],
  ['.jpeg', { mimeType: 'image/jpeg', signature: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff }],
  ['.png', { mimeType: 'image/png', signature: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
])

export function validatePriorSchoolTranscriptPayload(input) {
  const value = typeof input === 'string' ? JSON.parse(input) : input
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'Provide a valid prior-school transcript record.' }
  }

  const sourceSchoolName = String(value.sourceSchoolName || '').trim()
  const sourceSchoolLocation = String(value.sourceSchoolLocation || '').trim()
  const gradeLevel = String(value.gradeLevel || '').trim()
  const academicYearMatch = String(value.academicYear || '').trim().match(/^(\d{4})\s*[/-]\s*(\d{4})$/)
  const semesterInput = String(value.semester || '').trim().toLowerCase().replace(/^(?:term|semister)\s*/, '')
  const semesterNumber = semesterInput.match(/^(?:semester\s*)?([12])$/)?.[1]
  const sectionName = String(value.sectionName || '').trim()
  const conduct = String(value.conduct || '').trim()
  const rankInput = String(value.rank ?? '').trim()

  if (!sourceSchoolName || sourceSchoolName.length > 150) {
    return { error: 'Enter the prior school name (150 characters or fewer).' }
  }
  if (sourceSchoolLocation.length > 200) {
    return { error: 'Prior school location must be 200 characters or fewer.' }
  }
  if (!['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].includes(gradeLevel)) {
    return { error: 'Prior-school records can only be entered for Grades 9 through 12.' }
  }
  if (!academicYearMatch || Number(academicYearMatch[2]) !== Number(academicYearMatch[1]) + 1) {
    return { error: 'Enter the academic year as consecutive years, for example 2028/2029.' }
  }
  if (!semesterNumber) return { error: 'Choose Semester 1 or Semester 2.' }
  if (sectionName.length > 30) return { error: 'Section must be 30 characters or fewer.' }
  if (conduct.length > 100) return { error: 'Conduct must be 100 characters or fewer.' }
  if (rankInput && (!/^\d+$/.test(rankInput) || Number(rankInput) < 1 || Number(rankInput) > 5000)) {
    return { error: 'Rank must be a whole number between 1 and 5000.' }
  }
  if (!Array.isArray(value.subjects) || value.subjects.length > 40) {
    return { error: 'Provide no more than 40 subject rows.' }
  }

  const subjects = []
  const seenSubjects = new Set()
  for (const item of value.subjects) {
    const name = String(item?.name || '').trim()
    const rawMark = item?.total100
    if (!name && (rawMark === '' || rawMark === null || rawMark === undefined)) continue
    if (!name || name.length > 100) return { error: 'Each entered mark needs a subject name (100 characters or fewer).' }
    const normalizedName = name.toLowerCase()
    if (seenSubjects.has(normalizedName)) return { error: `Subject "${name}" is listed more than once.` }
    seenSubjects.add(normalizedName)
    if (rawMark === '' || rawMark === null || rawMark === undefined) {
      subjects.push({ name, total100: null })
      continue
    }
    const mark = Number(rawMark)
    if (!Number.isFinite(mark) || mark < 0 || mark > 100) {
      return { error: `The mark for ${name} must be between 0 and 100.` }
    }
    subjects.push({ name, total100: Math.round(mark * 100) / 100 })
  }

  return {
    value: {
      sourceSchoolName,
      sourceSchoolLocation: sourceSchoolLocation || null,
      gradeLevel,
      academicYear: `${academicYearMatch[1]}/${academicYearMatch[2]}`,
      semester: `Semester ${semesterNumber}`,
      sectionName: sectionName || null,
      rank: rankInput ? Number(rankInput) : null,
      conduct: conduct || null,
      subjects,
    },
  }
}

export function validatePriorTranscriptAttachment(file) {
  if (!file) return { valid: true }
  const extension = path.extname(file.originalname || '').toLowerCase()
  const attachmentType = allowedAttachmentTypes.get(extension)
  if (!attachmentType || file.mimetype !== attachmentType.mimeType) {
    return { valid: false, error: 'Attach a PDF, JPEG, or PNG transcript file.' }
  }
  if (!Buffer.isBuffer(file.buffer) || !attachmentType.signature(file.buffer)) {
    return { valid: false, error: 'The attached transcript file does not match its file type.' }
  }
  return { valid: true, extension, mimeType: attachmentType.mimeType }
}
