// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import SupervisorTotalReportsView from './SupervisorTotalReportsView.jsx'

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
  useTranslation: () => ({ t: (key) => key }),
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
  supervisor: { name: 'Aster Bekele', signatureUrl: null },
}

async function renderWithOptions() {
  axios.get.mockResolvedValueOnce({ data: options })
  const user = userEvent.setup()
  render(<SupervisorTotalReportsView />)
  await screen.findByText('Generate Total Performance & Enrollment Report')
  return user
}

describe('Supervisor total reports', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('generates scoped totals and displays a placeholder when the active Supervisor has no signature', async () => {
    const user = await renderWithOptions()
    axios.post.mockResolvedValueOnce({ data: generatedReport })

    await user.click(screen.getByRole('button', { name: 'Generate Total Report' }))

    expect(await screen.findByText('ENESSE Secondary')).toBeTruthy()
    expect(screen.getByText('Signature not uploaded')).toBeTruthy()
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
    expect(screen.getByRole('button', { name: 'Download PDF Report' }).disabled).toBe(false)
  })

  it('records recipient metadata against the selected report period', async () => {
    const user = await renderWithOptions()
    axios.post.mockResolvedValueOnce({ data: generatedReport })
    await user.click(screen.getByRole('button', { name: 'Generate Total Report' }))
    await screen.findByText('ENESSE Secondary')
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
          createdAt: '2026-12-18T10:10:00.000Z',
        },
      },
    })

    await user.type(screen.getByLabelText('Recipient name'), 'Bilen Tadesse')
    await user.type(screen.getByLabelText('Recipient organization'), 'Regional Education Bureau')
    await user.type(screen.getByLabelText('Recipient email (optional)'), 'bilen@example.org')
    await user.click(screen.getByRole('button', { name: 'Record Official Dispatch' }))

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
      }),
      expect.any(Object),
    )
    expect(await screen.findByText('Regional Education Office · Regional Education Bureau')).toBeTruthy()
  })
})
