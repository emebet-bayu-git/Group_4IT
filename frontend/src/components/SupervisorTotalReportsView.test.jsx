// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import SupervisorTotalReportsView from './SupervisorTotalReportsView.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

vi.mock('react-hot-toast', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'test-token',
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: translate }),
}))

const options = {
  schools: [{
    id: 5,
    name: 'ENESSE Secondary',
    region: 'Amhara',
    zone: 'East Gojjam',
    wereda: 'Hulet Eju',
    logoPath: '/uploads/logo.png',
    stampPath: '/uploads/stamp.png',
  }],
  periods: [{ academicYear: '2019 E.C.', semester: 'Semester 1' }],
  supervisor: { name: 'Aster Bekele', signatureUrl: null },
  scope: { region: 'Amhara' },
  overview: { managedSchools: 1, totalStudents: 120, overallPassRate: 84 },
  dispatchCount: 0,
  recentDispatches: [],
}

const generatedReport = {
  generatedAt: '2026-12-18T10:00:00.000Z',
  scope: {
    level: 'Regional',
    region: 'Amhara',
    zone: '',
    woreda: '',
    schoolId: '',
    academicYear: '2019 E.C.',
    semester: 'Semester 1',
  },
  schools: [{
    schoolId: 5,
    schoolName: 'ENESSE Secondary',
    region: 'Amhara',
    zone: 'East Gojjam',
    wereda: 'Hulet Eju',
    enrollment: 120,
    activeTeachers: 8,
    attendanceRecords: 100,
    presentRecords: 90,
    gradedStudents: 100,
    passingStudents: 84,
    logoPath: '/uploads/logo.png',
    stampPath: '/uploads/stamp.png',
  }],
  totals: {
    schoolCount: 1,
    enrollment: 120,
    activeTeachers: 8,
    attendanceRecords: 100,
    presentRecords: 90,
    gradedStudents: 100,
    passingStudents: 84,
    failingStudents: 16,
    attendanceRate: 90,
    passRate: 84,
  },
  subjectPerformance: [{
    subject: 'Mathematics',
    gradedStudents: 100,
    passingStudents: 80,
    averageScore: 74.5,
  }],
  supervisor: { name: 'Aster Bekele', signatureUrl: null },
}

async function renderWithOptions(activeTask = 'overview') {
  axios.get.mockResolvedValueOnce({ data: options })
  const user = userEvent.setup()
  const view = render(<SupervisorTotalReportsView activeTask={activeTask} />)
  await screen.findAllByText(activeTask === 'generate-total-report'
    ? 'Generate Total Performance & Enrollment Report'
    : activeTask === 'dispatch-reports'
      ? 'Dispatch Reports'
      : activeTask === 'overview'
        ? 'Leadership Overview'
        : 'Supervisor Oversight & Total Report Center')
  return { user, ...view }
}

describe('Supervisor total reports', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads live regional KPIs and switches to the selected report view', async () => {
    const { user, rerender } = await renderWithOptions()
    expect(screen.getByText('120')).toBeTruthy()
    expect(screen.getByText('84.0%')).toBeTruthy()
    rerender(<SupervisorTotalReportsView activeTask="generate-total-report" />)
    await screen.findByText('Generate Total Performance & Enrollment Report')
    axios.post.mockResolvedValueOnce({ data: generatedReport })

    await user.click(screen.getByRole('button', { name: 'Generate Total Report' }))

    expect((await screen.findAllByText('ENESSE Secondary')).length).toBeGreaterThan(0)
    expect(axios.post).toHaveBeenCalledWith(
      '/api/supervisor/reports/total',
      expect.objectContaining({
        level: 'Regional',
        region: 'Amhara',
        academicYear: '2019 E.C.',
        semester: 'Semester 1',
      }),
      expect.any(Object),
    )
    rerender(<SupervisorTotalReportsView activeTask="report-pdf" />)
    expect(screen.getByRole('button', { name: 'Download PDF Report' }).disabled).toBe(false)
    expect((await screen.findAllByText(/Regional · Amhara · 2019 E\.C\./)).length).toBeGreaterThan(0)
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    await user.click(screen.getByRole('button', { name: 'Download PDF Report' }))
    expect(printSpy).toHaveBeenCalledOnce()
    printSpy.mockRestore()
    rerender(<SupervisorTotalReportsView activeTask="total-reports" />)
    expect(await screen.findAllByText('Subject Performance')).toBeTruthy()
    expect(screen.getByText('Mathematics')).toBeTruthy()
  })

  it('records the report snapshot and supports history details and PDF re-download', async () => {
    const { user, rerender } = await renderWithOptions('generate-total-report')
    axios.post.mockResolvedValueOnce({ data: generatedReport })
    await user.click(screen.getByRole('button', { name: 'Generate Total Report' }))
    await screen.findAllByText('ENESSE Secondary')
    rerender(<SupervisorTotalReportsView activeTask="dispatch-reports" />)
    axios.post.mockResolvedValueOnce({
      data: {
        message: 'Report dispatch was recorded in the audit log. External delivery is not configured.',
        dispatch: {
          id: 44,
          targetLevel: 'Regional',
          recipientName: 'Bilen Tadesse',
          recipientOrganization: 'Regional Education Bureau',
          recipientEmail: 'bilen@example.org',
          deliveryStatus: 'recorded',
          region: 'Amhara',
          academicYear: '2019 E.C.',
          semester: 'Semester 1',
          createdAt: '2026-12-18T10:10:00.000Z',
        },
      },
    })

    await user.type(screen.getByLabelText('Recipient name'), 'Bilen Tadesse')
    await user.type(screen.getByLabelText('Recipient organization'), 'Regional Education Bureau')
    await user.type(screen.getByLabelText('Recipient email (optional)'), 'bilen@example.org')
    await user.click(screen.getByRole('button', { name: 'Send Report' }))

    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(2))
    expect(axios.post).toHaveBeenLastCalledWith(
      '/api/supervisor/reports/dispatches',
      expect.objectContaining({
        targetLevel: 'Regional',
        recipientName: 'Bilen Tadesse',
        recipientOrganization: 'Regional Education Bureau',
        recipientEmail: 'bilen@example.org',
        academicYear: '2019 E.C.',
        semester: 'Semester 1',
        reportScope: expect.objectContaining({ region: 'Amhara' }),
        reportSnapshot: expect.objectContaining({ totals: generatedReport.totals }),
      }),
      expect.any(Object),
    )
    expect(await screen.findByText(/Regional Education Bureau/)).toBeTruthy()

    axios.get.mockResolvedValueOnce({
      data: { dispatch: { ...options.recentDispatches[0], ...axios.post.mock.calls[1][1], id: 44, reportSnapshot: generatedReport } },
    })
    await user.click(screen.getByRole('button', { name: 'View Details' }))
    expect(await screen.findByText(/Saved report snapshot:/)).toBeTruthy()
    expect(axios.get).toHaveBeenLastCalledWith('/api/supervisor/reports/dispatches/44', expect.any(Object))
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {})
    axios.get.mockResolvedValueOnce({
      data: { dispatch: { id: 44, reportSnapshot: generatedReport } },
    })
    await user.click(screen.getByRole('button', { name: 'Re-download PDF' }))
    await waitFor(() => expect(printSpy).toHaveBeenCalledOnce())
    printSpy.mockRestore()
  })
})
