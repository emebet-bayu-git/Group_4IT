const attendanceStatuses = new Set(['Present', 'Absent', 'Late', 'Excused'])
const attendanceReportReaderRoles = new Set([
  'Admin',
  'Principal',
  'Registrar',
  'School Admin',
  'Unit Leader',
  'Vice Principal',
])

function validationError(message) {
  const error = new Error(message)
  error.status = 400
  return error
}

function positiveId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function attendanceSemesterNumber(name) {
  const normalized = String(name || '').trim().toLowerCase()
  const reversed = normalized.match(/\b(first|second)\s+(?:semester|semister|term|sem)\b/)
  if (reversed) return reversed[1] === 'first' ? 1 : 2
  const match = normalized.match(/(?:semester|semister|term|sem)\s*(1|2|i{1,2}|first|second)\b/)
  if (!match) return null
  return ['1', 'i', 'first'].includes(match[1]) ? 1 : 2
}

export function canRecordAttendance(user, section) {
  return user?.role === 'Teacher'
    && positiveId(user.id) !== null
    && Number(section?.homeroomTeacherId) === Number(user.id)
}

export function canReadAttendanceReports(role) {
  return attendanceReportReaderRoles.has(role)
}

function dateOnly(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return typeof value === 'string' ? value.slice(0, 10) : ''
}

export function attendanceReportRange(reportType, month, term) {
  const termStart = dateOnly(term?.startDate)
  const termEnd = dateOnly(term?.endDate)
  if (reportType === 'Semester') {
    if (!termStart || !termEnd || termStart > termEnd) {
      throw validationError('The selected semester has an invalid date range.')
    }
    return { from: termStart, to: termEnd, month: '' }
  }
  if (reportType !== 'Monthly') {
    throw validationError('Choose a Monthly or Semester attendance report.')
  }
  const monthMatch = typeof month === 'string' && month.match(/^(\d{4})-(\d{2})$/)
  if (!monthMatch) throw validationError('Choose a valid month for the monthly attendance report.')
  const year = Number(monthMatch[1])
  const monthNumber = Number(monthMatch[2])
  if (monthNumber < 1 || monthNumber > 12) {
    throw validationError('Choose a valid month for the monthly attendance report.')
  }
  const monthStart = `${month}-01`
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  const from = monthStart < termStart ? termStart : monthStart
  const to = monthEnd > termEnd ? termEnd : monthEnd
  if (!termStart || !termEnd || from > to) {
    throw validationError('The selected month does not overlap this semester.')
  }
  return { from, to, month }
}

export function buildAttendanceReportSummary(roster, dailyRows, scope) {
  const dailyByStudent = new Map()
  for (const row of Array.isArray(dailyRows) ? dailyRows : []) {
    if (!samePeriod(row, scope)) continue
    const studentId = positiveId(row.studentId)
    if (!studentId) continue
    dailyByStudent.set(studentId, {
      recordCount: Number(row.dailyRecordCount) || 0,
      presentDays: Number(row.presentDays) || 0,
      absentDays: Number(row.absentDays) || 0,
      lateDays: Number(row.lateDays) || 0,
      excusedDays: Number(row.excusedDays) || 0,
    })
  }
  return (Array.isArray(roster) ? roster : []).map((student) => {
    const studentId = positiveId(student.id)
    const daily = dailyByStudent.get(studentId)
    const hasDailyRecords = Boolean(daily?.recordCount)
    return {
      studentId,
      studentCode: student.studentCode || null,
      fullName: student.fullName || '',
      presentDays: hasDailyRecords ? daily.presentDays : null,
      absentDays: hasDailyRecords ? daily.absentDays : null,
      lateDays: hasDailyRecords ? daily.lateDays : null,
      excusedDays: hasDailyRecords ? daily.excusedDays : null,
      attendanceSource: hasDailyRecords ? 'daily' : 'unrecorded',
    }
  })
}

export function normalizeDailyAttendanceEntries(roster, entries) {
  if (!Array.isArray(entries)) throw validationError('Attendance entries must be an array.')
  const rosterById = new Map((Array.isArray(roster) ? roster : [])
    .map((student) => [positiveId(student.id), student])
    .filter(([id]) => id !== null))
  const submittedById = new Map()
  for (const entry of entries) {
    const studentId = positiveId(entry?.studentId)
    if (!studentId || !rosterById.has(studentId)) {
      throw validationError('Attendance includes a student outside the selected section.')
    }
    if (submittedById.has(studentId)) {
      throw validationError('Attendance contains a duplicate student.')
    }
    const status = entry.status || 'Present'
    if (!attendanceStatuses.has(status)) {
      throw validationError('Choose Present, Absent, Late, or Excused for each student.')
    }
    if (entry.remarks != null && typeof entry.remarks !== 'string') {
      throw validationError('Attendance remarks must be text.')
    }
    const remarks = entry.remarks == null ? '' : entry.remarks.trim()
    if (remarks.length > 500) {
      throw validationError('Attendance remarks must be 500 characters or fewer.')
    }
    submittedById.set(studentId, { status, remarks: remarks || null })
  }

  return [...rosterById.entries()].map(([studentId]) => ({
    studentId,
    ...(submittedById.get(studentId) || { status: 'Present', remarks: null }),
  }))
}

function samePeriod(row, scope) {
  return ['schoolId', 'academicYearId', 'termId', 'semester', 'sectionId']
    .every((field) => Number(row[field]) === Number(scope[field]))
}
