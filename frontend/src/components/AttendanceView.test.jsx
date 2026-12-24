// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AttendanceView from './AttendanceView.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  translate: (key, values = {}) => Object.entries(values)
    .reduce((text, [name, value]) => text.replace(`{${name}}`, value), key),
}))

vi.mock('axios', () => ({
  default: { get: mocks.get, put: mocks.put, post: mocks.post },
}))

vi.mock('react-hot-toast', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'teacher-session',
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}))

const attendanceSummary = {
  totalStudents: 4,
  recordedDays: 2,
  studentDayRecords: 8,
  studentsWithRecords: 4,
  presentDays: 4,
  absentDays: 1,
  lateDays: 2,
  excusedDays: 1,
  students: [],
}

const students = [
  { id: 1, fullName: 'Ada Student', studentCode: 'S-1' },
  { id: 2, fullName: 'Ben Student', studentCode: 'S-2' },
  { id: 3, fullName: 'Cal Student', studentCode: 'S-3' },
  { id: 4, fullName: 'Dee Student', studentCode: 'S-4' },
]

let savedAttendanceRecord

describe('AttendanceView homeroom attendance workflow', () => {
  beforeEach(() => {
    savedAttendanceRecord = {
      id: 55,
      studentId: 1,
      studentName: 'Ada Student',
      studentCode: 'S-1',
      attendanceDate: '2026-09-17',
      month: '2026-09',
      status: 'Present',
      remarks: 'On time',
    }
    mocks.get.mockReset().mockImplementation(async (url) => {
      if (url.includes('/api/attendance/options')) {
        return {
          data: {
            academicYears: [{ id: 10, name: '2019', isActive: true }],
            selectedAcademicYearId: 10,
            terms: [{
              id: 21,
              name: 'Semester 1',
              startDate: '2026-09-15',
              endDate: '2026-12-31',
              isActive: true,
            }],
            selectedTermId: 21,
            sections: [{ id: 7, gradeLevel: 'Grade 9', sectionName: 'A' }],
          },
        }
      }
      if (url.includes('/api/attendance/roster')) return { data: { students } }
      if (url.includes('/api/attendance/reports/summary')) {
        return { data: { summary: {
          ...attendanceSummary,
          presentDays: savedAttendanceRecord.status === 'Present' ? 4 : 3,
          absentDays: savedAttendanceRecord.status === 'Absent' ? 2 : 1,
        } } }
      }
      if (url.includes('/api/attendance/records')) {
        return {
          data: {
            records: [{ ...savedAttendanceRecord }],
            dates: Array.from({ length: 16 }, (_, index) => `2026-09-${String(index + 15).padStart(2, '0')}`),
            range: { from: '2026-09-15', to: '2026-09-30', month: '2026-09' },
            schoolName: 'Gimba',
            summary: {
              ...attendanceSummary,
              students: [{
                studentId: 1,
                fullName: 'Ada Student',
                studentCode: 'S-1',
                presentDays: savedAttendanceRecord.status === 'Present' ? 1 : 0,
                absentDays: savedAttendanceRecord.status === 'Absent' ? 1 : 0,
                lateDays: 0,
                excusedDays: 0,
              }],
            },
          },
        }
      }
      throw new Error(`Unexpected attendance request: ${url}`)
    })
    mocks.put.mockReset().mockImplementation(async (url, body) => {
      if (url === '/api/attendance/records') {
        savedAttendanceRecord = { ...savedAttendanceRecord, status: body.status, remarks: body.remarks }
      }
      return { data: { savedCount: students.length } }
    })
    mocks.post.mockReset().mockImplementation(async (_url, body) => ({
      data: { summary: attendanceSummary, reportType: body.reportType },
    }))
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  afterEach(() => cleanup())

  async function renderAttendance() {
    const user = userEvent.setup()
    render(<AttendanceView />)
    await screen.findByText('Ada Student')
    return user
  }

  it('scopes the Unit Leader workflow and saves daily statuses and notes on-system', async () => {
    const user = await renderAttendance()

    expect(screen.getByText('Unit Leader Workspace')).toBeTruthy()
    expect(screen.getByText(/2019 E\.C · Semester 1/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Daily attendance' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Save attendance' })).toBeTruthy()
    expect(screen.queryByText('Monthly report summary')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Attendance Report Table' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Attendance Sheet' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Optional printable backup sheet' }))
    expect(await screen.findByRole('heading', { name: 'Attendance Report' })).toBeTruthy()
    expect(screen.getByText(/Monthly · Gimba · 2019 E\.C · Semester 1/)).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: '2026-09-17' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Per-student attendance totals' })).toBeTruthy()
    expect(screen.getByText('P')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Print / Save PDF' }).disabled).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Full semester view' }))
    await waitFor(() => expect(mocks.get.mock.calls.some(([url]) => (
      url.includes('/api/attendance/records') && url.includes('reportType=Semester')
    ))).toBe(true))
    const printDescriptor = Object.getOwnPropertyDescriptor(window, 'print')
    const print = vi.fn()
    Object.defineProperty(window, 'print', { configurable: true, value: print })
    try {
      await user.click(screen.getByRole('button', { name: 'Print / Save PDF' }))
      expect(print).toHaveBeenCalledOnce()
    } finally {
      if (printDescriptor) Object.defineProperty(window, 'print', printDescriptor)
      else delete window.print
    }
    expect(screen.queryByRole('heading', { name: 'Daily attendance' })).toBeNull()
    expect(screen.queryByText('Monthly report summary')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Daily attendance' }))
    await screen.findByLabelText('Attendance status for Ada Student')
    const sectionSelect = screen.getByLabelText('Class / Section')
    expect([...sectionSelect.options].map((option) => option.textContent))
      .toEqual(['Select class / section', 'Grade 9 · A'])

    await user.selectOptions(screen.getByLabelText('Attendance status for Ada Student'), 'Absent')
    await user.type(screen.getByLabelText('Attendance note for Ada Student'), 'Ill')
    await user.selectOptions(screen.getByLabelText('Attendance status for Ben Student'), 'Late')
    await user.type(screen.getByLabelText('Attendance note for Ben Student'), 'Bus delay')
    await user.selectOptions(screen.getByLabelText('Attendance status for Cal Student'), 'Excused')
    await user.type(screen.getByLabelText('Attendance note for Cal Student'), 'Medical appointment')
    await user.click(screen.getByRole('button', { name: 'Save attendance' }))

    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
      '/api/attendance/daily',
      expect.objectContaining({
        academicYearId: '10',
        termId: '21',
        sectionId: '7',
        entries: [
          { studentId: 1, status: 'Absent', remarks: 'Ill' },
          { studentId: 2, status: 'Late', remarks: 'Bus delay' },
          { studentId: 3, status: 'Excused', remarks: 'Medical appointment' },
          { studentId: 4, status: 'Present', remarks: '' },
        ],
      }),
      expect.any(Object),
    ))
  })

  it('limits homeroom attendance to daily entry and the assigned homeroom', async () => {
    render(<AttendanceView homeroomOnly />)

    await screen.findByText('Ada Student')
    expect(screen.getByText('Teacher workspace')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save attendance' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Attendance reports' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Optional printable backup sheet' })).toBeNull()
    expect(mocks.get.mock.calls.some(([url]) => url.includes('/api/attendance/reports/summary'))).toBe(false)
    expect(mocks.get.mock.calls.some(([url]) => url.includes('/api/attendance/records'))).toBe(false)
  })

  it('shows saved-record monthly and semester totals before report submission', async () => {
    const user = await renderAttendance()
    expect(screen.queryByText('Monthly report summary')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Attendance reports' }))
    await screen.findByRole('button', { name: 'Submit Monthly Report' })

    expect(screen.getByRole('button', { name: 'Attendance reports' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('heading', { name: 'Daily attendance' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Attendance Report Table' })).toBeTruthy()
    const monthlyCard = screen.getByText('Monthly report summary').closest('article')
    const semesterCard = screen.getByText('Semester report summary').closest('article')
    expect(within(monthlyCard).getByText('Recorded days').parentElement.querySelector('dd').textContent).toBe('2')
    expect(within(monthlyCard).getByText('Absent').parentElement.querySelector('dd').textContent).toBe('1')
    expect(within(monthlyCard).getByText('Late').parentElement.querySelector('dd').textContent).toBe('2')
    expect(within(monthlyCard).getByText('Excused').parentElement.querySelector('dd').textContent).toBe('1')
    expect(within(semesterCard).getByText('Student-day records').parentElement.querySelector('dd').textContent).toBe('8')

    await user.click(within(monthlyCard).getByRole('button', { name: 'Submit Monthly Report' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(within(semesterCard).getByRole('button', { name: 'Submit Semester Report' }).disabled).toBe(false))
    await user.click(within(semesterCard).getByRole('button', { name: 'Submit Semester Report' }))

    expect(mocks.post).toHaveBeenNthCalledWith(
      1,
      '/api/attendance/reports',
      expect.objectContaining({ reportType: 'Monthly', month: '2026-09' }),
      expect.any(Object),
    )
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      '/api/attendance/reports',
      expect.objectContaining({ reportType: 'Semester' }),
      expect.any(Object),
    )
    expect(mocks.get.mock.calls.some(([url]) => url.includes('reportType=Monthly'))).toBe(true)
    expect(mocks.get.mock.calls.some(([url]) => url.includes('reportType=Semester'))).toBe(true)
  })

  it('renders searchable detailed attendance and saves inline corrections with refreshed summaries', async () => {
    const user = await renderAttendance()
    await user.click(screen.getByRole('button', { name: 'Attendance reports' }))
    const tableHeading = await screen.findByRole('heading', { name: 'Attendance Report Table' })
    const table = tableHeading.closest('article')

    expect(within(table).getByRole('columnheader', { name: 'Student name' })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: 'Student ID' })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: '2026-09-17' })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: '2026-09' })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: 'Per-student attendance totals' })).toBeTruthy()
    expect(within(table).getByText('P')).toBeTruthy()

    await user.type(screen.getByRole('searchbox', { name: 'Search attendance records' }), 'Ada')
    await user.click(screen.getByRole('button', { name: 'Edit Ada Student on 2026-09-17' }))
    await user.selectOptions(screen.getByLabelText('Status for Ada Student on 2026-09-17'), 'Absent')
    const note = screen.getByLabelText('Note for Ada Student on 2026-09-17')
    await user.clear(note)
    await user.type(note, 'Verified absence')
    await user.click(screen.getByRole('button', { name: 'Save', exact: true }))

    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
      '/api/attendance/records',
      expect.objectContaining({
        academicYearId: '10',
        termId: '21',
        sectionId: '7',
        studentId: 1,
        date: '2026-09-17',
        status: 'Absent',
        remarks: 'Verified absence',
      }),
      expect.any(Object),
    ))
    const editedCell = within(table).getByRole('button', { name: 'Edit Ada Student on 2026-09-17' })
    await waitFor(() => expect(editedCell.getAttribute('title')).toContain('Absent · Verified absence'))
    const monthlyCard = screen.getByText('Monthly report summary').closest('article')
    await waitFor(() => expect(within(monthlyCard).getByText('Absent').parentElement.querySelector('dd').textContent).toBe('2'))
    const semesterCard = screen.getByText('Semester report summary').closest('article')
    await waitFor(() => expect(within(semesterCard).getByText('Absent').parentElement.querySelector('dd').textContent).toBe('2'))

    await user.click(screen.getByRole('button', { name: 'Edit Ada Student on 2026-09-17' }))
    await user.selectOptions(screen.getByLabelText('Status for Ada Student on 2026-09-17'), 'Present')
    await user.click(screen.getByRole('button', { name: 'Save', exact: true }))
    await waitFor(() => expect(mocks.put).toHaveBeenLastCalledWith(
      '/api/attendance/records',
      expect.objectContaining({ status: 'Present', studentId: 1 }),
      expect.any(Object),
    ))
    await waitFor(() => expect(editedCell.textContent).toBe('P'))
    await waitFor(() => expect(within(monthlyCard).getByText('Absent').parentElement.querySelector('dd').textContent).toBe('1'))
    await waitFor(() => expect(within(semesterCard).getByText('Absent').parentElement.querySelector('dd').textContent).toBe('1'))

    await user.click(screen.getByRole('button', { name: 'Full semester view' }))
    await waitFor(() => expect(mocks.get.mock.calls.some(([url]) => (
      url.includes('/api/attendance/records') && url.includes('reportType=Semester')
    ))).toBe(true))
  })
})
