export const CLASS_SCHEDULE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const CLASS_SCHEDULE_PERIODS = Array.from({ length: 8 }, (_, index) => index + 1)

const isPositiveId = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0

export function validateClassScheduleEntries(entries, assignments) {
  if (!Array.isArray(entries)) {
    return { valid: false, message: 'Schedule entries must be provided as a list.' }
  }

  const allowedAssignments = new Map(
    assignments.map((assignment) => [
      `${Number(assignment.subjectId)}:${Number(assignment.teacherId)}`,
      Number(assignment.weeklyPeriods),
    ])
  )
  const slots = new Set()
  const subjectCounts = new Map()
  const normalizedEntries = []

  for (const entry of entries) {
    const dayOfWeek = String(entry?.dayOfWeek ?? '')
    const periodNumber = Number(entry?.periodNumber)
    const subjectId = Number(entry?.subjectId)
    const teacherId = Number(entry?.teacherId)
    if (!CLASS_SCHEDULE_DAYS.includes(dayOfWeek)
      || !CLASS_SCHEDULE_PERIODS.includes(periodNumber)
      || !isPositiveId(subjectId)
      || !isPositiveId(teacherId)) {
      return { valid: false, message: 'Each schedule slot needs a valid day, period, subject, and teacher.' }
    }

    const slotKey = `${dayOfWeek}:${periodNumber}`
    if (slots.has(slotKey)) {
      return { valid: false, message: `${dayOfWeek}, period ${periodNumber} is already occupied by another subject.` }
    }
    slots.add(slotKey)

    const assignmentKey = `${subjectId}:${teacherId}`
    const weeklyLimit = allowedAssignments.get(assignmentKey)
    if (!weeklyLimit) {
      return { valid: false, message: 'The selected teacher is not assigned to teach this subject in the selected section.' }
    }

    const subjectCount = (subjectCounts.get(subjectId) ?? 0) + 1
    if (subjectCount > weeklyLimit) {
      return { valid: false, message: 'This subject is scheduled more times than its assigned weekly periods.' }
    }
    subjectCounts.set(subjectId, subjectCount)
    normalizedEntries.push({ dayOfWeek, periodNumber, subjectId, teacherId })
  }

  return { valid: true, entries: normalizedEntries }
}

export function findClassScheduleTeacherConflict(candidateEntries, existingEntries) {
  for (const candidate of candidateEntries) {
    const conflict = existingEntries.find((existing) => (
      Number(existing.schoolId) === Number(candidate.schoolId)
      && Number(existing.academicYearId) === Number(candidate.academicYearId)
      && Number(existing.termId) === Number(candidate.termId)
      && Number(existing.sectionId) !== Number(candidate.sectionId)
      && Number(existing.teacherId) === Number(candidate.teacherId)
      && (existing.shift ?? 'Morning') === (candidate.shift ?? 'Morning')
      && existing.dayOfWeek === candidate.dayOfWeek
      && Number(existing.periodNumber) === Number(candidate.periodNumber)
    ))
    if (conflict) return { candidate, conflict }
  }
  return null
}

export function validateClassScheduleStatusChange({ role, status, entryCount }) {
  if (!['Vice Principal', 'Principal'].includes(role)) {
    return { valid: false, message: 'Your role cannot update class schedule status.' }
  }
  if (!['Draft', 'Published'].includes(status)) {
    return { valid: false, message: 'Choose a valid schedule status.' }
  }
  if (status === 'Published' && Number(entryCount) < 1) {
    return { valid: false, message: 'Add at least one class period before publishing this schedule.' }
  }
  return { valid: true }
}

export function selectClassScheduleSectionsForTerm(sections, termId) {
  const normalize = (value) => String(value ?? '').trim().toLowerCase()
  const selectedSections = new Map()
  const priority = (section) => (
    Number(section.academicTermId) === Number(termId) ? 2
      : section.academicTermId === null || section.academicTermId === undefined ? 1
        : 0
  )

  for (const section of sections) {
    const grade = normalize(section.gradeLevel).replace(/^grade\s*/, '')
    const sectionName = normalize(section.sectionName).replace(/^section\s*/, '')
    const stream = ['11', '12'].includes(grade) ? normalize(section.stream) : ''
    const key = [grade, sectionName, stream].join('\u0000')
    const current = selectedSections.get(key)
    const sectionPriority = priority(section)
    const currentPriority = current ? priority(current) : -1
    const sectionTermStart = String(section.termStartDate ?? '')
    const currentTermStart = String(current?.termStartDate ?? '')
    if (!current
      || sectionPriority > currentPriority
      || (sectionPriority === currentPriority
        && (sectionTermStart.localeCompare(currentTermStart) > 0
          || (sectionTermStart === currentTermStart && Number(section.id) > Number(current.id))))) {
      selectedSections.set(key, section)
    }
  }

  return [...selectedSections.values()]
    .sort((left, right) => (
      String(left.gradeLevel).localeCompare(String(right.gradeLevel))
      || String(left.sectionName).localeCompare(String(right.sectionName))
      || String(left.stream ?? '').localeCompare(String(right.stream ?? ''))
      || Number(left.id) - Number(right.id)
    ))
    .map(({ academicTermId, termStartDate, ...section }) => section)
}

export function isActiveClassSchedulePeriod(context) {
  return Number(context?.year?.id) > 0
    && Number(context.year.id) === Number(context.activeAcademicYearId)
    && Number(context?.term?.id) > 0
    && Number(context.term.id) === Number(context.activeTermId)
}

export function buildClassScheduleViewerScope(role, { sectionId, userId }) {
  if (role === 'Student') {
    return {
      sql: "AND schedule.status = 'Published' AND entry.section_id = ?",
      parameters: [sectionId],
    }
  }
  if (role === 'Teacher') {
    return {
      sql: "AND schedule.status = 'Published' AND (entry.teacher_id = ? OR section.homeroom_teacher_id = ?)",
      parameters: [userId, userId],
    }
  }
  throw new Error('Only students and teachers can view class schedules.')
}

export function selectPublishedScheduleEntriesForPeriod(entries, selectedTermId) {
  const sections = new Map()
  for (const entry of entries) {
    const sectionId = String(entry.sectionId)
    if (!sections.has(sectionId)) sections.set(sectionId, [])
    sections.get(sectionId).push(entry)
  }

  const visibleEntries = []
  const termStart = (value) => {
    const timestamp = new Date(value).getTime()
    return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp
  }
  for (const sectionEntries of sections.values()) {
    const selectedScheduleExists = sectionEntries.some((entry) => (
      entry.hasSelectedSemesterSchedule === true
      || Number(entry.hasSelectedSemesterSchedule) === 1
    ))
    const latestEntry = sectionEntries.reduce((latest, entry) => {
      const latestDate = termStart(latest?.termStartDate)
      const entryDate = termStart(entry.termStartDate)
      return !latest
        || entryDate > latestDate
        || (entryDate === latestDate && Number(entry.scheduleId) > Number(latest.scheduleId))
        ? entry
        : latest
    }, null)
    const termId = selectedScheduleExists ? Number(selectedTermId) : Number(latestEntry.termId)
    visibleEntries.push(...sectionEntries.filter((entry) => Number(entry.termId) === termId))
  }
  return visibleEntries
}
