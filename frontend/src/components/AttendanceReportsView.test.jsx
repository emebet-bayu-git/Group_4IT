// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AttendanceReportsView from './AttendanceReportsView.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  translate: (key, values = {}) => Object.entries(values)
    .reduce((text, [name, value]) => text.replace(`{${name}}`, value), key),
}))

vi.mock('axios', () => ({
  default: { get: mocks.get, put: mocks.put },
}))

vi.mock('react-hot-toast', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'unit-leader-session',
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}))

let savedRecord

describe('AttendanceReportsView Unit Leader attendance detail scope', () => {
  beforeEach(() => {
    savedRecord = {
      id: 55,
      studentId: 1,
      studentName: 'Ada Student',
      studentCode: 'S-1',
      attendanceDate: '2026-09-17',
      month: '2026-09',
      status: 'Present',
      remarks: '',
    }
    mocks.get.mockReset().mockImplementation(async (url) => {
      if (url.includes('/api/attendance/reports/options')) {
        return { data: {
          academicYears: [{ id: 10, name: '2019', isActive: true }],
          selectedAcademicYearId: 10,
          terms: [{ id: 21, name: 'Semester 1', startDate: '2026-09-15', endDate: '2026-12-31', isActive: true }],
          selectedTermId: 21,
          sections: [
            { id: 7, gradeLevel: 'Grade 9', sectionName: 'A', canEditAttendance: true },
            { id: 8, gradeLevel: 'Grade 9', sectionName: 'B', canEditAttendance: false },
          ],
        } }
      }
      if (url.includes('/api/attendance/records')) {
        return { data: {
          records: [{ ...savedRecord }],
          dates: ['2026-09-17'],
          range: { from: '2026-09-15', to: '2026-09-30', month: '2026-09' },
          schoolName: 'Gimba',
          summary: { students: [{
            studentId: 1,
            fullName: 'Ada Student',
            studentCode: 'S-1',
            presentDays: savedRecord.status === 'Present' ? 1 : 0,
            absentDays: savedRecord.status === 'Absent' ? 1 : 0,
            lateDays: 0,
            excusedDays: savedRecord.status === 'Excused' ? 1 : 0,
          }] },
        } }
      }
      if (url.startsWith('/api/attendance/reports?')) return { data: { reports: [] } }
      throw new Error(`Unexpected attendance request: ${url}`)
    })
    mocks.put.mockReset().mockImplementation(async (_url, body) => {
      savedRecord = { ...savedRecord, status: body.status, remarks: body.remarks }
      return { data: { recordId: savedRecord.id } }
    })
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  afterEach(() => cleanup())

  it('lets a Unit Leader review and correct records only in assigned sections', async () => {
    const user = userEvent.setup()
    render(<AttendanceReportsView />)

    await screen.findByRole('heading', { name: 'Attendance Report Table' })
    expect(screen.getByRole('option', { name: /2019 E\.C/ })).toBeTruthy()
    expect(await screen.findByRole('columnheader', { name: 'Student name' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Student ID' })).toBeTruthy()
    expect(await screen.findByRole('columnheader', { name: '2026-09-17' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Per-student attendance totals' })).toBeTruthy()

    await user.click(await screen.findByRole('button', { name: 'Edit Ada Student on 2026-09-17' }))
    await user.selectOptions(screen.getByLabelText('Status for Ada Student on 2026-09-17'), 'Excused')
    await user.click(screen.getByRole('button', { name: 'Save', exact: true }))

    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
      '/api/attendance/records',
      expect.objectContaining({
        academicYearId: '10',
        termId: '21',
        sectionId: '7',
        studentId: 1,
        date: '2026-09-17',
        status: 'Excused',
      }),
      expect.any(Object),
    ))

    await user.selectOptions(screen.getByLabelText('Class / Section'), '8')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Attendance Report Table' })).toBeNull())
    expect(mocks.get.mock.calls.some(([url]) => (
      url.includes('/api/attendance/records') && url.includes('sectionId=8')
    ))).toBe(false)
  })

  it('renders submitted report snapshots as populated student-by-date grids', async () => {
    const originalGet = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/attendance/reports?')) return { data: { reports: [{
        id: 8,
        reportType: 'Monthly',
        reportMonth: '2026-09',
        academicYear: '2019 E.C',
        semesterName: 'Semester 1',
        schoolName: 'Gimba',
        gradeLevel: 'Grade 9',
        sectionName: 'A',
        status: 'Submitted',
        submittedByName: 'Teacher',
        submittedAt: '2026-09-30T00:00:00.000Z',
        summary: {
          recordedDays: 1,
          studentDayRecords: 1,
          presentDays: 1,
          absentDays: 0,
          lateDays: 0,
          excusedDays: 0,
          dates: ['2026-09-17'],
          records: [{ ...savedRecord }],
          students: [{
            studentId: 1,
            fullName: 'Ada Student',
            studentCode: 'S-1',
            presentDays: 1,
            absentDays: 0,
            lateDays: 0,
            excusedDays: 0,
          }],
        },
      }] } }
      return originalGet(url)
    })
    const user = userEvent.setup()
    render(<AttendanceReportsView />)

    const reportHeader = await screen.findByText('Gimba · 2019 E.C · Semester 1 · Grade 9 · A')
    const submittedReport = reportHeader.closest('article')
    expect(within(submittedReport).getByRole('columnheader', { name: '2026-09-17' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Full semester view' })).toBeTruthy()
    expect(within(submittedReport).getByText('P')).toBeTruthy()
    expect(within(submittedReport).getByText('Per-student attendance totals')).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: 'Edit Ada Student on 2026-09-17' }))
  })

  it('shows an empty state without placeholder date columns for an unrecorded month', async () => {
    const originalGet = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url) => {
      if (url.includes('/api/attendance/records')) {
        return { data: {
          records: [],
          dates: [],
          summary: { recordedDays: 0, students: [] },
        } }
      }
      return originalGet(url)
    })
    render(<AttendanceReportsView />)

    expect(await screen.findByText('No saved attendance records for this period.')).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: '2026-09-17' })).toBeNull()
    expect(screen.queryByText('—')).toBeNull()
  })
})
