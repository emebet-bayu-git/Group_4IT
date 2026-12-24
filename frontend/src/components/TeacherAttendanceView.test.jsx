// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios from 'axios'
import TeacherAttendanceView, { TeacherAttendanceReportsView } from './TeacherAttendanceView.jsx'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
  },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'test-token',
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: (key) => key }),
}))

const periodOptions = {
  academicYears: [{ id: 10, name: '2019 E.C', isActive: true }],
  terms: [{
    id: 21,
    name: 'Semester 1',
    startDate: '2026-09-15',
    endDate: '2026-12-31',
    isActive: true,
  }],
  sections: [{ id: 7, gradeLevel: 'Grade 9', sectionName: 'A' }],
  selectedAcademicYearId: 10,
  selectedTermId: 21,
  todayDate: '2027-01-01',
}

function reportResponse() {
  return {
    reports: [{
      id: 55,
      date: '2026-09-17',
      academicYear: '2019 E.C',
      semester: 'Semester 1',
      section: { id: 7, gradeLevel: 'Grade 9', sectionName: 'A' },
      summary: { present: 1, absent: 0, late: 0, excused: 0 },
      submittedBy: 'Unit Leader',
      teachers: [{ teacherId: 88, fullName: 'Aster Teacher', status: 'Present', remarks: '' }],
    }],
    sections: [{ id: 7, gradeLevel: 'Grade 9', sectionName: 'A' }],
  }
}

describe('TeacherAttendanceView', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('saves a section roster draft and submits it into a locked report', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/options')) return Promise.resolve({ data: periodOptions })
      if (url.includes('/roster')) return Promise.resolve({ data: {
        teachers: [{ teacherId: 88, fullName: 'Aster Teacher', employeeId: 'T-88' }],
        isSubmitted: false,
      } })
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })
    axios.put.mockResolvedValue({ data: { message: 'Teacher attendance draft saved.' } })
    axios.post.mockResolvedValue({ data: { message: 'Teacher attendance report submitted.' } })

    render(<TeacherAttendanceView />)

    const attendanceDate = await screen.findByLabelText('Attendance date')
    await waitFor(() => expect(attendanceDate.value).toBe('2026-09-15'))
    expect(attendanceDate.min).toBe('2026-09-15')
    expect(attendanceDate.max).toBe('2026-12-31')

    const status = await screen.findByRole('combobox', { name: 'Attendance status for {name}' })
    fireEvent.change(status, { target: { value: 'Late' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(axios.put).toHaveBeenCalledWith(
      '/api/teacher-attendance/daily',
      expect.objectContaining({
        academicYearId: '10',
        termId: '21',
        sectionId: '7',
        date: '2026-09-15',
        entries: [{ teacherId: 88, status: 'Late', remarks: '' }],
      }),
      expect.any(Object),
    ))

    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }))
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/api/teacher-attendance/submit',
      expect.objectContaining({ entries: [{ teacherId: 88, status: 'Late', remarks: '' }] }),
      expect.any(Object),
    ))
    expect(await screen.findByRole('button', { name: 'Submitted and locked' })).toBeTruthy()
    expect(status.disabled).toBe(true)
  })

  it.each([
    ['principal', '/api/principal/teacher-attendance-reports'],
    ['school-admin', '/api/school-admin/teacher-attendance-reports'],
  ])('loads daily summaries for the %s report endpoint', async (audience, endpoint) => {
    axios.get.mockResolvedValue({ data: reportResponse() })
    render(<TeacherAttendanceReportsView audience={audience} />)

    expect(await screen.findByText('Aster Teacher')).toBeTruthy()
    expect(axios.get).toHaveBeenCalledWith(`${endpoint}?`, expect.any(Object))
    expect(screen.getByText('Daily section summaries')).toBeTruthy()
    expect(screen.getByText('Daily teacher attendance details')).toBeTruthy()
  })
})
