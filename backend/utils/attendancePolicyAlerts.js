export const STUDENT_UNAUTHORIZED_ABSENCE_THRESHOLD = 11
export const TEACHER_CONSECUTIVE_ABSENCE_THRESHOLD = 3

function dateOnly(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10)
}

function dayDifference(previous, current) {
  return (Date.parse(`${current}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`)) / 86400000
}

export function buildStudentAbsenceAlerts(rows) {
  return rows
    .map((row) => ({
      category: 'student-unauthorized-absence',
      studentId: Number(row.studentId),
      name: row.fullName,
      unauthorizedAbsenceDays: Number(row.unauthorizedAbsenceDays),
      threshold: STUDENT_UNAUTHORIZED_ABSENCE_THRESHOLD,
    }))
    .filter((alert) => alert.unauthorizedAbsenceDays > STUDENT_UNAUTHORIZED_ABSENCE_THRESHOLD)
}

export function buildTeacherAbsenceAlerts(rows) {
  const grouped = new Map()
  for (const row of rows) {
    const staffId = Number(row.staffId)
    if (!grouped.has(staffId)) grouped.set(staffId, [])
    grouped.get(staffId).push(row)
  }

  const alerts = []
  for (const [staffId, records] of grouped) {
    const orderedRecords = [...records].sort((a, b) => dateOnly(a.attendanceDate).localeCompare(dateOnly(b.attendanceDate)))
    let streak = 0
    let longestStreak = 0
    let previousDate = ''
    for (const record of orderedRecords) {
      const currentDate = dateOnly(record.attendanceDate)
      const isConsecutiveSchoolAttendance = !previousDate || dayDifference(previousDate, currentDate) <= 3
      if (record.status === 'Absent') {
        streak = isConsecutiveSchoolAttendance ? streak + 1 : 1
        longestStreak = Math.max(longestStreak, streak)
      } else {
        streak = 0
      }
      previousDate = currentDate
    }

    if (longestStreak > TEACHER_CONSECUTIVE_ABSENCE_THRESHOLD) {
      alerts.push({
        category: 'teacher-consecutive-unauthorized-absence',
        staffId,
        name: records[0].fullName,
        consecutiveUnauthorizedAbsenceDays: longestStreak,
        threshold: TEACHER_CONSECUTIVE_ABSENCE_THRESHOLD,
      })
    }
  }
  return alerts
}
