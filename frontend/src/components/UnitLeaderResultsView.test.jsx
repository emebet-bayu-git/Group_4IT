// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UnitLeaderResultsView from './UnitLeaderResultsView.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastDismiss: vi.fn(),
}))

vi.mock('axios', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
  },
}))
vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: (key) => key }),
}))
vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'teacher-token',
}))
vi.mock('react-hot-toast', () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    dismiss: mocks.toastDismiss,
  },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.values(mocks).forEach((mock) => mock.mockReset())
})

describe('Section Results Review active-period sections', () => {
  it('retains enrolled earlier-semester and year-wide sections for the active academic year', async () => {
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 11,
              semester: 'Semester 2',
            },
            sections: [
              { id: 53, gradeLevel: 'Grade 9', sectionName: 'Section A', academicYearId: 16, academicTermId: 10, studentCount: 2 },
              { id: 56, gradeLevel: 'Grade 10', sectionName: 'Section B', academicYearId: 16, academicTermId: 10, studentCount: 0 },
              { id: 59, gradeLevel: 'Grade 12', sectionName: 'Section A', academicYearId: 16, academicTermId: 10, studentCount: 0 },
              { id: 60, gradeLevel: 'Grade 11', sectionName: 'Section A', academicYearId: 17, academicTermId: 10, studentCount: 4 },
              { id: 61, gradeLevel: 'Grade 9', sectionName: 'Section B', academicYearId: 16, academicTermId: null, studentCount: 3 },
              { id: 62, gradeLevel: 'Grade 10', sectionName: 'Section C', academicYearId: null, academicYearLabel: '2019 E.C', academicTermId: 10, studentCount: 4 },
            ],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        return Promise.resolve({
          data: {
            students: [{
              id: 700,
              name: 'Student One',
              results: [{ assignmentId: 800, assessment40: null, final60: null, total100: null }],
              failedCount: 0,
              averageScore: null,
              promotionStatus: null,
            }],
            subjects: [{
              assignmentId: 800,
              subjectId: 12,
              subject: 'Mathematics',
              teacherName: 'Teacher A',
              studentCount: 1,
              gradedCount: 0,
              submittedToUnitLeader: false,
              submissionStatus: 'DRAFT',
              complete: false,
            }],
            readyToForward: false,
            submission: null,
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<UnitLeaderResultsView />)

    const sectionSelect = await screen.findByLabelText('Grade / Section')
    await waitFor(() => expect(sectionSelect.value).toBe('53'))
    expect([...sectionSelect.options].map((option) => option.textContent.trim())).toEqual([
      'Grade 9 · Section A',
      'Grade 9 · Section B',
      'Grade 10 · Section C',
    ])
    expect(mocks.get).toHaveBeenCalledWith(
      '/api/unit-leader/sections/53/results',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer teacher-token' }) }),
    )
    expect(await screen.findByText(/No section-level results submission is recorded for this semester yet/)).toBeTruthy()
    expect(screen.getByText('Pending subjects: Mathematics')).toBeTruthy()
    expect(screen.queryByText('All required subject marks have been submitted.')).toBeNull()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('shows teacher submissions as ready to forward and only marks Registrar status after forwarding', async () => {
    const section = {
      id: 53,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      academicYearId: 16,
      academicTermId: 10,
      studentCount: 2,
    }
    const subject = {
      assignmentId: 810,
      subjectId: 12,
      subject: 'Amharic',
      teacherName: 'Teacher A',
      studentCount: 2,
      gradedCount: 2,
      submittedToUnitLeader: true,
      submissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
      complete: true,
    }
    const readyResults = {
      students: [],
      subjects: [subject],
      readyToForward: true,
      submission: null,
      workflowStage: 0,
      canManageWorkflow: true,
      canForwardToRegistrar: true,
    }
    const forwardedResults = {
      students: [],
      subjects: [{
        ...subject,
        submittedToUnitLeader: true,
        submissionStatus: 'SUBMITTED_TO_REGISTRAR',
      }],
      readyToForward: true,
      submission: {
        status: 'submitted_to_registrar',
        submittedAt: '2026-12-19 10:00:00',
      },
      workflowStage: 2,
      canManageWorkflow: true,
      canForwardToRegistrar: false,
    }
    let resultRequests = 0
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 10,
              semester: 'Semester 1',
            },
            sections: [section],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        resultRequests += 1
        return Promise.resolve({
          data: resultRequests === 1 ? readyResults : forwardedResults,
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.post.mockResolvedValue({ data: { status: 'submitted_to_registrar' } })

    render(<UnitLeaderResultsView />)

    const forwardButton = await screen.findByRole('button', { name: 'Submit to Registrar' })
    expect(forwardButton.disabled).toBe(false)
    expect(screen.getAllByText('Submitted to Unit Leader (Ready to Forward)').length).toBeGreaterThan(0)
    expect(screen.queryByText('Submitted to Registrar')).toBeNull()

    fireEvent.click(forwardButton)

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      '/api/unit-leader/sections/53/submit',
      {},
      expect.any(Object),
    ))
    await waitFor(() => expect(screen.getAllByText('Submitted to Registrar').length).toBeGreaterThan(0))
    expect(screen.queryByText(/No section-level results submission is recorded for this semester yet/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Submit to Registrar' }).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Return to Teacher' })).toBeNull()
    expect(confirm).toHaveBeenCalledTimes(1)
    confirm.mockRestore()
  })

  it('returns Unit Leader-submitted marks once despite rapid clicks and replaces a prior error toast', async () => {
    const section = {
      id: 53,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      academicYearId: 16,
      academicTermId: 10,
      studentCount: 2,
    }
    const subject = {
      assignmentId: 810,
      subjectId: 12,
      subject: 'Amharic',
      teacherName: 'Teacher A',
      studentCount: 2,
      gradedCount: 2,
      submittedToUnitLeader: true,
      submissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
      complete: true,
    }
    const pendingResults = {
      students: [],
      subjects: [subject],
      readyToForward: true,
      submission: {
        status: 'submitted_to_registrar',
        submittedAt: '2026-12-18 10:00:00',
      },
      workflowStage: 0,
      canManageWorkflow: true,
      canForwardToRegistrar: true,
    }
    const returnedResults = {
      students: [],
      subjects: [{
        ...subject,
        submittedToUnitLeader: false,
        submissionStatus: 'RETURNED_TO_TEACHER',
      }],
      readyToForward: false,
      submission: null,
      workflowStage: 0,
      canManageWorkflow: true,
      canForwardToRegistrar: false,
    }
    let resultRequests = 0
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 10,
              semester: 'Semester 1',
            },
            sections: [section],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        resultRequests += 1
        return Promise.resolve({
          data: resultRequests === 1 ? pendingResults : returnedResults,
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.post
      .mockRejectedValueOnce({
        response: { data: { message: 'Temporary return failure.' } },
      })
      .mockResolvedValueOnce({ data: { status: 'RETURNED_TO_TEACHER' } })

    render(<UnitLeaderResultsView />)

    const returnButton = await screen.findByRole('button', { name: 'Return to Teacher' })
    fireEvent.click(returnButton)
    fireEvent.click(returnButton)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Temporary return failure.',
      { id: 'unit-leader-section-results-error' },
    )

    fireEvent.click(screen.getByRole('button', { name: 'Return to Teacher' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    expect(mocks.toastDismiss).toHaveBeenCalledWith('unit-leader-section-results-error')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Return to Teacher' })).toBeNull())
  })

  it('treats a published section as finalized even when subject submissions have stale Unit Leader statuses', async () => {
    const section = {
      id: 53,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      academicYearId: 16,
      academicTermId: 10,
      studentCount: 2,
    }
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 10,
              semester: 'Semester 1',
            },
            sections: [section],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        return Promise.resolve({
          data: {
            students: [],
            subjects: [{
              assignmentId: 810,
              subjectId: 12,
              subject: 'Chemistry',
              teacherName: 'Teacher A',
              studentCount: 2,
              gradedCount: 2,
              submittedToUnitLeader: true,
              submissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
              complete: true,
            }],
            readyToForward: true,
            canManageWorkflow: true,
            canForwardToRegistrar: false,
            workflowStage: 4,
            submission: {
              status: 'published',
              submittedAt: '2026-11-26 17:10:21',
              approvedAt: '2026-11-26 14:12:43',
              publishedAt: '2026-11-26 17:34:17',
            },
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<UnitLeaderResultsView />)

    await waitFor(() => expect(screen.getAllByText('Finalized').length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: 'Return to Teacher' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Submit to Registrar' }).disabled).toBe(true)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('defaults Semester 2 to the combined table and displays all three student rows and yearly ranks', async () => {
    const subject = {
      assignmentId: 800,
      subjectId: 12,
      subject: 'Mathematics',
      teacherName: 'Teacher A',
      studentCount: 2,
      gradedCount: 2,
      submittedToUnitLeader: true,
      submissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
      complete: true,
    }
    const makeStudent = (id, name, sem1Total, sem2Assessment, sem2Final, sem2Total, yearlyAverage, rank) => ({
      id,
      name,
      results: [{
        assignmentId: 800,
        subjectId: 12,
        assessment40: sem2Assessment,
        final60: sem2Final,
        total100: sem2Total,
        sem1Total,
        sem2Assessment,
        sem2Final,
        sem2Total,
        subjectAverage: yearlyAverage,
      }],
      sem1Average: sem1Total,
      sem2Average: sem2Total,
      yearlyAverage,
      yearlyTotal: yearlyAverage,
      failedSubjects: 0,
      sem1FailedSubjects: 0,
      sem2FailedSubjects: 0,
      promotionStatus: 'Promoted',
      sem1PromotionStatus: 'Promoted',
      sem2PromotionStatus: 'Promoted',
      rank,
    })
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 11,
              semester: 'Semester 2',
            },
            sections: [{
              id: 53,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              academicYearId: 16,
              studentCount: 2,
            }],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        return Promise.resolve({
          data: {
            period: { academicYearId: 16, semester: 'Semester 2' },
            students: [
              makeStudent(700, 'Student One', 80, 36, 54, 90, 85, 1),
              makeStudent(701, 'Student Two', 60, 28, 42, 70, 65, 2),
            ],
            subjects: [subject],
            readyToForward: true,
            submission: null,
            workflowStage: 0,
            canManageWorkflow: true,
            canForwardToRegistrar: true,
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<UnitLeaderResultsView />)

    const viewToggle = await screen.findByRole('combobox', { name: 'Marks view' })
    expect(viewToggle.value).toBe('combined')
    expect(screen.getAllByText('Sem 1', { exact: true })).toHaveLength(2)
    expect(screen.getAllByText('Sem 2', { exact: true })).toHaveLength(2)
    expect(screen.getAllByText('Avg', { exact: true })).toHaveLength(2)
    expect(screen.getAllByText('80.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('36.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('54.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('90.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('85.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Yearly Avg (%)')).toBeTruthy()
    expect(screen.getByText('Overall Total')).toBeTruthy()
    expect(screen.getAllByText('1st').length).toBeGreaterThan(0)
    expect(screen.getAllByText('2nd').length).toBeGreaterThan(0)

    fireEvent.change(viewToggle, { target: { value: 'sem2' } })
    expect(viewToggle.value).toBe('sem2')
    expect(screen.queryByText('Sem 1', { exact: true })).toBeNull()
  })

  it('defaults Semester 1 to a single-row Semester 1 view', async () => {
    mocks.get.mockImplementation((url) => {
      if (url === '/api/unit-leader/sections') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 10,
              semester: 'Semester 1',
            },
            sections: [{
              id: 53,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              academicYearId: 16,
              studentCount: 1,
            }],
          },
        })
      }
      if (url === '/api/unit-leader/sections/53/results') {
        return Promise.resolve({
          data: {
            period: { academicYearId: 16, semester: 'Semester 1' },
            students: [{
              id: 700,
              name: 'Student One',
              results: [{
                assignmentId: 800,
                assessment40: 32,
                final60: 48,
                total100: 80,
                sem1Total: 80,
                sem2Assessment: null,
                sem2Final: null,
                sem2Total: null,
                subjectAverage: null,
              }],
              sem1Average: 80,
              sem2Average: null,
              yearlyAverage: null,
              yearlyTotal: null,
              failedSubjects: 0,
              sem1FailedSubjects: 0,
              sem2FailedSubjects: 0,
              promotionStatus: 'Promoted',
              sem1PromotionStatus: 'Promoted',
              sem2PromotionStatus: null,
              rank: 1,
            }],
            subjects: [{
              assignmentId: 800,
              subjectId: 12,
              subject: 'Mathematics',
              studentCount: 1,
              gradedCount: 1,
              submittedToUnitLeader: false,
              submissionStatus: 'DRAFT',
              complete: true,
            }],
            readyToForward: false,
            submission: null,
            workflowStage: 0,
            canManageWorkflow: true,
            canForwardToRegistrar: false,
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<UnitLeaderResultsView />)

    const viewToggle = await screen.findByRole('combobox', { name: 'Marks view' })
    expect(viewToggle.value).toBe('sem1')
    const [individualTable] = screen.getAllByRole('table')
    expect(individualTable.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(screen.getByText('80.00')).toBeTruthy()
    expect(screen.getAllByText('Sem 1 Avg (%)').length).toBeGreaterThan(0)
  })
})
