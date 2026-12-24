// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { filterSectionsForAcademicYear } from './AcademicVicePrincipalWorkspace.jsx'
import AcademicVicePrincipalWorkspace from './AcademicVicePrincipalWorkspace.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastDismiss: vi.fn(),
}))
vi.mock('axios', () => ({
  default: {
    get: mocks.get,
    put: mocks.put,
    isCancel: (error) => error?.code === 'ERR_CANCELED',
  },
}))
vi.mock('../contexts/AcademicContext.jsx', () => ({
  useAcademicContext: () => ({ period: { academicYearId: 16, semesterId: 10 } }),
}))
vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: (key) => key }),
}))
vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'test-token',
}))
vi.mock('react-hot-toast', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    dismiss: mocks.toastDismiss,
  },
}))

afterEach(() => {
  cleanup()
  Object.values(mocks).forEach((mock) => mock.mockReset())
})

describe('Vice Principal academic section filtering', () => {
  it('excludes sections whose stored year label conflicts with the selected year', () => {
    const sections = filterSectionsForAcademicYear([
      {
        id: 53,
        gradeLevel: 'Grade 9',
        sectionName: 'Section A',
        academicYearId: 16,
        academicYearLabel: '2027/2028',
        studentCount: 2,
      },
      {
        id: 54,
        gradeLevel: '9',
        sectionName: 'Section B',
        academicYearId: '16',
        academicYearLabel: '2027/2028',
        studentCount: 0,
      },
      {
        id: 55,
        gradeLevel: 'Grade 9',
        sectionName: 'Section C',
        academicYearId: 15,
        academicYearLabel: '2019/2020',
      },
      {
        id: 56,
        gradeLevel: 'Grade 9',
        sectionName: 'Section D',
        academicYearId: null,
        academicYearLabel: '2019/2020',
      },
    ], 16, '2019/2020')

    expect(sections.map(({ sectionName }) => sectionName)).toEqual(['Section D'])
  })

  it('does not render previous-year homeroom or subject assignments for stale sections', async () => {
    mocks.get.mockResolvedValue({
      data: {
        academicYearId: 16,
        academicYear: '2020/2021',
        semesterId: 10,
        semester: 'Semester 1',
        activeAcademicYearId: 16,
        sections: [{
          id: 63,
          gradeLevel: 'Grade 9',
          sectionName: 'Section A',
          academicYearId: 16,
          academicYearLabel: '2019/2020',
          homeroomTeacherId: 64,
          homeroomTeacherName: 'Previous Homeroom',
        }],
        subjectSlots: [{
          subjectId: 40,
          name: 'Amharic',
          teacherId: 64,
          teacherName: 'Previous Subject Teacher',
          weeklyPeriods: 4,
        }],
        curriculumSubjects: [],
        registeredSubjects: [],
        teachers: [],
        loads: [],
        homeroomCandidates: [],
      },
    })

    render(<AcademicVicePrincipalWorkspace view="subject-assignments" />)

    expect(await screen.findByText(
      'No sections configured for this grade and academic period.',
      { selector: 'p[role="status"]' },
    )).toBeTruthy()
    expect(screen.getByLabelText('Section').value).toBe('')
    expect(screen.queryByText('Previous Homeroom')).toBeNull()
    expect(screen.queryByText('Previous Subject Teacher')).toBeNull()
    expect(screen.queryByText('Curriculum subject assignments')).toBeNull()
    expect(mocks.get.mock.calls.some(([url]) => url.endsWith('/homeroom'))).toBe(false)
  })
})

describe('Vice Principal homeroom lookup', () => {
  it('cancels stale lookups and assigns Section A without an active-year error toast', async () => {
    const sections = [
      { id: 53, gradeLevel: 'Grade 9', sectionName: 'Section A', academicYearId: 16, academicYearLabel: '2019/2020' },
      { id: 54, gradeLevel: 'Grade 9', sectionName: 'Section B', academicYearId: 16, academicYearLabel: '2019/2020' },
    ]
    const workspace = {
      academicYearId: 16,
      academicYear: '2019/2020',
      semesterId: 10,
      semester: 'Semester 1',
      activeAcademicYearId: 16,
      sections,
      subjectSlots: [],
      homeroomCandidates: [{ id: 71, name: 'Teacher A' }],
      curriculumSubjects: [],
      registeredSubjects: [],
      teachers: [],
      allocatedSections: [],
      loads: [],
    }
    let sectionARequestCount = 0
    let sectionASignal
    mocks.get.mockImplementation((url, config = {}) => {
      if (url.endsWith('/homeroom')) {
        if (url.endsWith('/53/homeroom')) {
          sectionARequestCount += 1
          if (sectionARequestCount === 1) {
            sectionASignal = config.signal
            return new Promise((_resolve, reject) => {
              config.signal.addEventListener('abort', () => {
                reject(Object.assign(new Error('Request canceled'), { code: 'ERR_CANCELED' }))
              }, { once: true })
            })
          }
        }
        return Promise.resolve({
          data: { sectionId: Number(url.match(/sections\/(\d+)/)?.[1]), homeroomTeacher: null },
        })
      }
      return Promise.resolve({ data: workspace })
    })

    mocks.put.mockResolvedValue({
      data: {
        sectionId: 53,
        homeroomTeacher: { id: 71, name: 'Teacher A' },
      },
    })
    const user = userEvent.setup()
    render(<AcademicVicePrincipalWorkspace view="subject-assignments" />)

    await screen.findByText('Loading homeroom teacher…')
    const sectionSelect = screen.getByLabelText('Section')
    await waitFor(() => expect(sectionSelect.disabled).toBe(false))
    expect(mocks.put).not.toHaveBeenCalled()
    await user.selectOptions(sectionSelect, '54')

    expect(await screen.findByText('No homeroom teacher assigned')).toBeTruthy()
    expect(sectionASignal.aborted).toBe(true)
    expect(mocks.get).toHaveBeenCalledWith('/api/vice-principal/sections/54/homeroom',
      expect.objectContaining({ signal: expect.any(AbortSignal) }))
    await waitFor(() => expect(sectionSelect.disabled).toBe(false))
    await user.selectOptions(sectionSelect, '53')

    await waitFor(() => expect(sectionARequestCount).toBe(2))
    await waitFor(() => expect(sectionSelect.disabled).toBe(false))
    const teacherSelect = screen.getByLabelText('Assign Homeroom Teacher')
    expect(mocks.put).not.toHaveBeenCalled()
    await user.selectOptions(teacherSelect, '71')

    expect(await screen.findByText('Teacher A', { selector: 'p' })).toBeTruthy()
    expect(await screen.findByText('Assigned', { exact: true })).toBeTruthy()
    expect(mocks.put).toHaveBeenCalledOnce()
    expect(mocks.put).toHaveBeenCalledWith(
      '/api/vice-principal/sections/53/homeroom',
      {
        teacherId: '71',
        academicYearId: 16,
        academicYear: '2019/2020',
        semesterId: 10,
        semester: 'Semester 1',
      },
      expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } }),
    )
    expect(mocks.toastDismiss).toHaveBeenCalledWith('active-academic-period-section')
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Homeroom teacher assignment saved.',
      { id: 'homeroom-assignment' },
    )
  })
})
