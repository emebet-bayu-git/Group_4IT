// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios from 'axios'
import DashboardPage from './DashboardPage.jsx'

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  translate: (key) => key,
  period: {
    academicYearId: 16,
    semesterId: 10,
    academicYear: '2019/2020',
    semester: 'Semester 1',
  },
}))

vi.mock('axios', () => ({ default: { get: vi.fn() } }))
vi.mock('react-hot-toast', () => ({ toast: { error: mocks.toastError } }))
vi.mock('../contexts/AcademicContext.jsx', () => ({
  useAcademicContext: () => ({ period: mocks.period, loading: false }),
}))
vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}))
vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => '',
  updateSessionActingPrincipalAuthority: vi.fn(),
}))
vi.mock('../components/SchoolIdentity.jsx', () => ({
  useSchoolProfile: () => ({ school_name: 'ENESSE' }),
}))
vi.mock('../components/ProfileView.jsx', () => ({ default: () => null }))
vi.mock('../components/LanguageSwitcher.jsx', () => ({ default: () => null }))
vi.mock('../components/ResilientImage.jsx', () => ({ default: () => null }))
vi.mock('../components/TeacherAttendanceView.jsx', () => ({
  default: () => <div>Teacher attendance screen</div>,
  TeacherAttendanceReportsView: () => null,
}))

describe('DashboardPage Unit Leader attendance access', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.period = {
      academicYearId: 16,
      semesterId: 10,
      academicYear: '2019/2020',
      semester: 'Semester 1',
    }
    axios.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            hasActiveUnitLeaderAssignment: true,
            isHomeroomTeacher: true,
            sections: [{ id: 64, gradeLevel: 'Grade 9', sectionName: 'Section B' }],
          },
        })
      }
      if (url === '/api/auth/me') {
        return Promise.resolve({ data: { assignedRoles: ['Teacher', 'Unit Leader'] } })
      }
      return Promise.resolve({ data: {} })
    })
  })

  afterEach(cleanup)

  it('keeps server-scoped attendance access when the Unit Leader role switch rejects', async () => {
    const onRoleChange = vi.fn().mockRejectedValue(new Error('Role switch unavailable'))
    render(
      <DashboardPage
        user={{
          id: 55,
          role: 'Teacher',
          assignedRoles: ['Teacher', 'Unit Leader'],
          name: 'Kebede Alemu',
        }}
        onLogout={vi.fn()}
        onRoleChange={onRoleChange}
      />,
    )

    expect(await screen.findByRole('button', { name: 'Teacher Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()
    expect(screen.getAllByText('Teacher · Unit Leader')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Teacher Attendance' }))
    expect(await screen.findByText('Teacher attendance screen')).toBeTruthy()
    await waitFor(() => expect(onRoleChange).toHaveBeenCalledWith(
      'Unit Leader',
      mocks.period,
      ['Teacher', 'Unit Leader'],
    ))
    expect(mocks.toastError).toHaveBeenCalled()
  })

  it('keeps assigned classes and Unit Leader/homeroom tasks while switching semesters in the same year', async () => {
    let finishSemesterTwoAssignments
    const semesterTwoAssignments = new Promise((resolve) => {
      finishSemesterTwoAssignments = resolve
    })
    axios.get.mockImplementation((url, config = {}) => {
      if (url === '/api/unit-leader/sections') {
        return config.headers?.['X-Academic-Semester-Id'] === '11'
          ? semesterTwoAssignments
          : Promise.resolve({
            data: {
              hasActiveUnitLeaderAssignment: true,
              isHomeroomTeacher: true,
              sections: [{ id: 64, gradeLevel: 'Grade 9', sectionName: 'Section B' }],
            },
          })
      }
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            classes: [{
              id: 810,
              gradeLevel: 'Grade 9',
              sectionName: 'Section B',
              subject: 'Mathematics',
              studentCount: 28,
            }],
            advisorSections: [],
            period: {
              academicYearId: 16,
              semesterId: Number(config.headers?.['X-Academic-Semester-Id']),
              academicYear: '2019/2020',
              semester: config.headers?.['X-Academic-Semester-Id'] === '11'
                ? 'Semester 2'
                : 'Semester 1',
            },
          },
        })
      }
      return Promise.resolve({ data: {} })
    })
    const onRoleChange = vi.fn().mockResolvedValue(undefined)
    const props = {
      user: {
        id: 55,
        role: 'Teacher',
        assignedRoles: ['Teacher', 'Unit Leader'],
        name: 'Kebede Alemu',
      },
      onLogout: vi.fn(),
      onRoleChange,
    }
    const { rerender } = render(<DashboardPage {...props} />)

    expect(await screen.findByText('Mathematics')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Teacher Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()

    mocks.period = {
      academicYearId: 16,
      semesterId: 11,
      academicYear: '2019/2020',
      semester: 'Semester 2',
    }
    rerender(<DashboardPage {...props} />)

    expect(screen.getByText('Mathematics')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Teacher Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()
    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith('/api/teacher/classes', expect.objectContaining({
        headers: expect.objectContaining({ 'X-Academic-Semester-Id': '11' }),
      }))
    })
    finishSemesterTwoAssignments({
      data: {
        hasActiveUnitLeaderAssignment: true,
        isHomeroomTeacher: true,
        sections: [{ id: 64, gradeLevel: 'Grade 9', sectionName: 'Section B' }],
      },
    })
    expect((await screen.findAllByText(/Semester 2/)).length).toBeGreaterThan(0)
    expect(await screen.findAllByText('Teacher · Unit Leader')).toHaveLength(2)
  })
})
