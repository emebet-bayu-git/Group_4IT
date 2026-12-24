export const STAFF_ATTENDANCE_ROLES = ['Teacher']
const attendanceWriterRoles = new Set(['Unit Leader'])
const attendanceReportReaderRoles = new Set(['Unit Leader'])

export function getStaffAttendanceLocalClock(now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}:${values.second}`,
  }
}

export function canRecordStaffAttendance(user) {
  return attendanceWriterRoles.has(user?.role)
}

export function canViewStaffAttendanceReports(user) {
  return attendanceReportReaderRoles.has(user?.role)
}
