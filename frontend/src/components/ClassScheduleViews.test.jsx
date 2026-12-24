// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import { ClassScheduleManagementView, MyClassScheduleView } from './ClassScheduleViews.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
  },
}))

vi.mock('react-hot-toast', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'test-session-token',
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: translate }),
}))

const assignments = [
  { subjectId: 11, subjectName: 'Civics', teacherId: 101, teacherName: 'Getu Yibel' },
  { subjectId: 12, subjectName: 'Chemistry', teacherId: 102, teacherName: 'Teacher Kebete' },
  { subjectId: 13, subjectName: 'Biology', teacherId: 102, teacherName: 'Teacher Kebete' },
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Vice Principal class schedule slot editor', () => {
  it('keeps every assigned subject available and selects its assigned teacher', async () => {
    axios.get.mockImplementation((url) => {
      if (url === '/api/class-schedules/options') {
        return Promise.resolve({
          data: {
            selectedAcademicYearId: 19,
            selectedTermId: 29,
            selectedSectionId: 31,
            academicYears: [{ id: 19, name: '2019 E.C' }],
            terms: [{ id: 29, name: 'Semester 1' }],
            sections: [{
              id: 31,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              academicYearId: 19,
              academicYearLabel: '2019 E.C',
              academicTermId: 29,
            }],
            assignments,
          },
        })
      }
      if (url === '/api/class-schedules/section') {
        return Promise.resolve({ data: { schedule: null, entries: [] } })
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`))
    })

    const user = userEvent.setup()
    render(<ClassScheduleManagementView />)

    await screen.findByRole('button', { name: 'Monday, period 1: add subject' })
    await user.click(screen.getByRole('button', { name: 'Monday, period 1: add subject' }))

    const subjectSelect = screen.getByLabelText('Subject')
    const teacherSelect = screen.getByLabelText('Teacher')
    expect(within(subjectSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Civics', 'Chemistry', 'Biology',
    ])

    await user.selectOptions(subjectSelect, '12')
    expect(teacherSelect.value).toBe('102')
    expect(within(teacherSelect).getByRole('option', { name: 'Teacher Kebete' })).toBeTruthy()
    expect(within(subjectSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Civics', 'Chemistry', 'Biology',
    ])
  })
})

describe('student and teacher schedule viewer', () => {
  it('loads a carried-over schedule after switching to Semester 2', async () => {
    axios.get.mockImplementation((url, config = {}) => {
      if (url === '/api/class-schedules/options') {
        const termId = String(config.params?.termId || '29')
        return Promise.resolve({
          data: {
            selectedAcademicYearId: 19,
            selectedTermId: Number(termId),
            academicYears: [{ id: 19, name: '2019 E.C' }],
            terms: [
              { id: 29, name: 'Semester 1' },
              { id: 30, name: 'Semester 2' },
            ],
          },
        })
      }
      if (url === '/api/class-schedules/my') {
        return Promise.resolve({
          data: {
            academicYear: '2019 E.C',
            semester: config.params?.termId === '30' ? 'Semester 2' : 'Semester 1',
            entries: config.params?.termId === '30'
              ? [{
                id: 700,
                sectionId: 53,
                gradeLevel: 'Grade 9',
                sectionName: 'Section A',
                shift: 'Morning',
                dayOfWeek: 'Monday',
                periodNumber: 1,
                subjectName: 'Mathematics',
                teacherName: 'Teacher',
              }]
              : [],
            message: config.params?.termId === '30' ? null : 'No schedule periods are available for this academic period.',
          },
        })
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`))
    })

    const user = userEvent.setup()
    render(<MyClassScheduleView role="Student" />)
    const semester = await screen.findByLabelText('Semester')
    await user.selectOptions(semester, '30')

    expect((await screen.findAllByText('Mathematics')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('2019 E.C · Semester 2').length).toBeGreaterThan(0)
    expect(axios.get).toHaveBeenCalledWith('/api/class-schedules/my', expect.objectContaining({
      params: { academicYearId: '19', termId: '30' },
    }))
  })
})
