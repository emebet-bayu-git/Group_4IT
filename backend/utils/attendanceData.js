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

export function buildAttendanceReportSummary(roster, dailyRows, manualRows, scope, reportType) {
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
  const manualByStudent = new Map()
  if (reportType === 'Semester') {
    for (const row of Array.isArray(manualRows) ? manualRows : []) {
      if (!samePeriod(row, scope)) continue
      const studentId = positiveId(row.studentId)
      if (studentId && row.absentDays !== null && row.absentDays !== undefined) {
        manualByStudent.set(studentId, Number(row.absentDays))
      }
    }
  }
  return (Array.isArray(roster) ? roster : []).map((student) => {
    const studentId = positiveId(student.id)
    const daily = dailyByStudent.get(studentId)
    const manualAbsentDays = manualByStudent.has(studentId)
      ? manualByStudent.get(studentId)
      : null
    const hasDailyRecords = Boolean(daily?.recordCount)
    return {
      studentId,
      studentCode: student.studentCode || null,
      fullName: student.fullName || '',
      presentDays: hasDailyRecords ? daily.presentDays : null,
      absentDays: manualAbsentDays !== null
        ? manualAbsentDays
        : hasDailyRecords ? daily.absentDays : null,
      lateDays: hasDailyRecords ? daily.lateDays : null,
      excusedDays: hasDailyRecords ? daily.excusedDays : null,
      attendanceSource: manualAbsentDays !== null
        ? 'manual'
        : hasDailyRecords ? 'daily' : 'unrecorded',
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

export function normalizeSemesterAbsenceEntries(roster, entries) {
  if (!Array.isArray(entries)) throw validationError('Semester absence totals must be an array.')
  const rosterIds = new Set((Array.isArray(roster) ? roster : [])
    .map((student) => positiveId(student.id))
    .filter((id) => id !== null))
  const seen = new Set()
  return entries.map((entry) => {
    const studentId = positiveId(entry?.studentId)
    if (!studentId || !rosterIds.has(studentId)) {
      throw validationError('Semester totals include a student outside the selected section.')
    }
    if (seen.has(studentId)) throw validationError('Semester totals contain a duplicate student.')
    seen.add(studentId)
    if (entry.absentDays === null || entry.absentDays === undefined || entry.absentDays === '') {
      return { studentId, absentDays: null }
    }
    const absentDays = Number(entry.absentDays)
    if (!Number.isSafeInteger(absentDays) || absentDays < 0 || absentDays > 366) {
      throw validationError('Absent days must be a whole number between 0 and 366, or blank to use daily records.')
    }
    return { studentId, absentDays }
  })
}

function samePeriod(row, scope) {
  return ['schoolId', 'academicYearId', 'termId', 'semester', 'sectionId']
    .every((field) => Number(row[field]) === Number(scope[field]))
}

export function buildEffectiveAttendanceTotals(roster, dailyRows, manualRows, scope) {
  const dailyByStudent = new Map()
  for (const row of Array.isArray(dailyRows) ? dailyRows : []) {
    if (!samePeriod(row, scope)) continue
    const studentId = positiveId(row.studentId)
    if (!studentId) continue
    dailyByStudent.set(studentId, {
      absentDays: Number(row.dailyAbsentCount) || 0,
      recordCount: Number(row.dailyRecordCount) || 0,
    })
  }
  const manualByStudent = new Map()
  for (const row of Array.isArray(manualRows) ? manualRows : []) {
    if (!samePeriod(row, scope)) continue
    const studentId = positiveId(row.studentId)
    if (studentId && row.absentDays !== null && row.absentDays !== undefined) {
      manualByStudent.set(studentId, Number(row.absentDays))
    }
  }

  return (Array.isArray(roster) ? roster : []).map((student) => {
    const studentId = positiveId(student.id)
    const daily = dailyByStudent.get(studentId) || { absentDays: 0, recordCount: 0 }
    const manualAbsentDays = manualByStudent.has(studentId) ? manualByStudent.get(studentId) : null
    const attendanceSource = manualAbsentDays !== null
      ? 'manual'
      : daily.recordCount > 0 ? 'daily' : 'unrecorded'
    return {
      studentId,
      dailyAbsentCount: daily.absentDays,
      dailyRecordCount: daily.recordCount,
      manualAbsentDays,
      absentDays: manualAbsentDays !== null
        ? manualAbsentDays
        : daily.recordCount > 0 ? daily.absentDays : null,
      attendanceSource,
    }
  })
}
