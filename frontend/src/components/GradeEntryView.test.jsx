// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GradeEntryView from './GradeEntryView.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  academicPeriod: { academicYearId: 16, semesterId: 10, semester: 'Semester 1' },
}))

vi.mock('axios', () => ({
  default: {
    get: mocks.get,
    put: mocks.put,
    post: mocks.post,
    delete: mocks.delete,
  },
}))
vi.mock('../contexts/AcademicContext.jsx', () => ({
  useAcademicContext: () => ({ period: mocks.academicPeriod }),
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
  },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.values(mocks).filter((mock) => typeof mock === 'function').forEach((mock) => mock.mockReset())
  mocks.academicPeriod = { academicYearId: 16, semesterId: 10, semester: 'Semester 1' }
})

describe('Teacher Marks Entry assignments', () => {
  it('auto-selects the Grade 9, Section A, Mathematics assignment', async () => {
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019/2020', semester: 'Semester 1' },
            classes: [{
              id: 810,
              sectionId: 53,
              subjectId: 12,
              gradeLevel: '9',
              sectionName: 'Section A',
              subject: 'Mathematics',
            }],
          },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019/2020', semester: 'Semester 1' },
            class: {
              id: 810,
              sectionId: 53,
              subjectId: 12,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              subject: 'Mathematics',
              unitLeaderName: 'Unit Leader',
              workflowStatus: null,
              locked: null,
            },
            students: [{
              id: 700,
              name: 'Student A',
              gradeLevel: 'Grade 9',
              section: 'Section A',
              assessment40: null,
              final60: null,
            }],
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<GradeEntryView />)

    const grade = await screen.findByLabelText('Grade')
    const section = screen.getByLabelText('Class (Section)')
    const subject = screen.getByLabelText('Subject')
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(
      '/api/teacher/classes/810/grades',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer teacher-token' }) }),
    ))

    expect(grade.value).toBe('Grade 9')
    expect(section.value).toBe('Section A')
    expect(subject.value).toBe('12')
    expect(screen.getByText('Subject: Mathematics')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Draft')
    expect(screen.getByLabelText('Student A assessment marks out of 40').disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Submit Marks to Unit Leader' }).disabled).toBe(true)
  })

  it('shows API errors instead of the genuine empty-assignment message', async () => {
    mocks.get.mockRejectedValue({
      response: { status: 401, data: { message: 'Your session has expired.' } },
    })

    render(<GradeEntryView />)

    expect((await screen.findByRole('alert')).textContent).toContain('Your session has expired.')
    expect(screen.queryByText('No classes have been assigned to your account.')).toBeNull()
  })

  it('shows the specific locked workflow status and disables mark editing', async () => {
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019/2020', semester: 'Semester 1' },
            classes: [{
              id: 810,
              sectionId: 53,
              subjectId: 12,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              subject: 'Mathematics',
            }],
          },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        return Promise.resolve({
          data: {
            class: {
              id: 810,
              sectionId: 53,
              subjectId: 12,
              gradeLevel: 'Grade 9',
              sectionName: 'Section A',
              subject: 'Mathematics',
              workflowStatus: 'Approved / Locked',
              subjectSubmissionStatus: 'SUBMITTED_TO_REGISTRAR',
              subjectSubmissionAt: '2026-12-01 10:00:00',
              sectionSubmissionStatus: 'submitted_to_registrar',
              sectionSubmittedAt: '2026-12-02 10:00:00',
              isLockedForRegistrar: true,
              forwardedToRegistrar: true,
              locked: true,
            },
            students: [{
              id: 700,
              name: 'Student A',
              gradeLevel: 'Grade 9',
              section: 'Section A',
              assessment40: 20,
              final60: 30,
            }],
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<GradeEntryView />)

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Approved / Locked')
      expect(screen.getByRole('status').textContent).toContain(
        'Editing is locked because results have been forwarded to the Registrar.',
      )
      expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(true)
      expect(screen.getByRole('button', { name: "Update {name}'s marks" }).disabled).toBe(true)
    })
  })

  it('locks editing while Chemistry marks are awaiting Unit Leader review', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Chemistry',
    }
    const gradesResponse = {
      period: { academicYear: '2019 E.C', semester: 'Semester 1' },
      class: {
        ...assignedClass,
        workflowStatus: 'Approved / Locked',
        subjectSubmissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
        subjectSubmissionAt: '2026-12-01 10:00:00',
        isSubmittedToUnitLeader: true,
        sectionSubmissionStatus: null,
        sectionSubmittedAt: null,
        isLockedForRegistrar: false,
        forwardedToRegistrar: true,
        locked: false,
      },
      students: [{
        id: 700,
        name: 'demam ayale',
        gradeLevel: 'Grade 9',
        section: 'Section A',
        assessment40: 18,
        final60: 34,
      }],
    }
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019 E.C', semester: 'Semester 1' },
            classes: [assignedClass],
          },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        return Promise.resolve({ data: gradesResponse })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.put.mockResolvedValue({
      data: { saved: 1, academicYear: '2019 E.C', semester: 'Semester 1' },
    })

    render(<GradeEntryView />)

    expect(await screen.findByText('Chemistry')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Pending Unit Leader Review')
    expect(screen.getByRole('status').textContent).toContain(
      'Editing is locked while the Unit Leader reviews these marks.',
    )
    expect(screen.queryByText(/Editing is locked because results have been forwarded to the Registrar/)).toBeNull()
    expect(screen.getByLabelText('demam ayale assessment marks out of 40').disabled).toBe(true)
    expect(screen.getByRole('button', { name: "Update {name}'s marks" }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Resubmit Marks to Unit Leader' }).disabled).toBe(true)
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('locks Teacher controls after submission to the Unit Leader', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Chemistry',
    }
    const responseFor = (status, submittedAt = null) => ({
      period: { academicYear: '2019 E.C', semester: 'Semester 1' },
      class: {
        ...assignedClass,
        workflowStatus: status === 'SUBMITTED_TO_UNIT_LEADER'
          ? 'Pending Unit Leader Review'
          : 'Draft',
        subjectSubmissionStatus: status,
        subjectSubmissionAt: submittedAt,
        isSubmittedToUnitLeader: status === 'SUBMITTED_TO_UNIT_LEADER',
        isLockedForRegistrar: false,
        forwardedToRegistrar: false,
      },
      students: [{
        id: 700,
        name: 'Student A',
        gradeLevel: 'Grade 9',
        section: 'Section A',
        assessment40: 20,
        final60: 30,
      }],
    })
    const initialData = responseFor('DRAFT')
    const savedDraftData = {
      ...initialData,
      students: [{ ...initialData.students[0], assessment40: 25 }],
    }
    const submittedData = {
      ...responseFor('SUBMITTED_TO_UNIT_LEADER', '2026-12-01 10:00:00'),
      students: [{ ...initialData.students[0], assessment40: 25 }],
    }
    let gradesGetCount = 0
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: { period: initialData.period, classes: [assignedClass] },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        gradesGetCount += 1
        const responses = [initialData, savedDraftData, submittedData]
        return Promise.resolve({ data: responses[gradesGetCount - 1] })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.put.mockResolvedValue({ data: { saved: 1 } })
    mocks.post.mockResolvedValue({ data: { status: 'SUBMITTED_TO_UNIT_LEADER' } })

    render(<GradeEntryView />)

    await screen.findByText('Grade 9 · Section A · Chemistry')
    expect(screen.getByText('Not Sent')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Update {name}'s marks" }))
    fireEvent.change(screen.getByLabelText('Student A assessment marks out of 40'), {
      target: { value: '25' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save marks' }))

    await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Not Sent')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Submit Marks to Unit Leader' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Submit Marks to Unit Leader' }))

    await waitFor(() => expect(screen.getByText('Sent to Unit Leader')).toBeTruthy())
    expect(screen.getByLabelText('Student A assessment marks out of 40').disabled).toBe(true)
    expect(screen.getByRole('button', { name: "Update {name}'s marks" }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Resubmit Marks to Unit Leader' }).disabled).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.put).toHaveBeenCalledTimes(2)
    expect(mocks.toastError).not.toHaveBeenCalled()
    confirm.mockRestore()
  })

  it('submits the entered student marks and locks the roster for Unit Leader review', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Chemistry',
    }
    const initialData = {
      period: { academicYear: '2019 E.C', semester: 'Semester 1' },
      class: {
        ...assignedClass,
        workflowStatus: 'Draft',
        isLockedForRegistrar: false,
        locked: false,
      },
      students: [
        { id: 700, name: 'Student A', gradeLevel: 'Grade 9', section: 'Section A', assessment40: 25, final60: 42 },
        { id: 701, name: 'Student B', gradeLevel: 'Grade 9', section: 'Section A', assessment40: '', final60: '' },
      ],
    }
    const submittedData = {
      ...initialData,
      class: {
        ...initialData.class,
        workflowStatus: 'Pending Unit Leader Review',
        subjectSubmissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
        subjectSubmissionAt: '2026-12-01 10:00:00',
        isSubmittedToUnitLeader: true,
        isLockedForRegistrar: false,
      },
    }
    let gradesGetCount = 0
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: { period: initialData.period, classes: [assignedClass] },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        gradesGetCount += 1
        return Promise.resolve({
          data: gradesGetCount > 1 ? submittedData : initialData,
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.put.mockResolvedValue({ data: { saved: 1 } })
    mocks.post.mockResolvedValue({ data: { status: 'SUBMITTED_TO_UNIT_LEADER' } })

    render(<GradeEntryView />)

    expect(await screen.findByText('Chemistry')).toBeTruthy()
    const submitButton = screen.getByRole('button', { name: 'Submit Marks to Unit Leader' })
    expect(submitButton.disabled).toBe(false)
    fireEvent.click(submitButton)

    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
      '/api/teacher/classes/810/grades',
      { grades: [{ studentId: 700, assessment40: 25, final60: 42 }] },
      expect.any(Object),
    ))
    expect(mocks.post).toHaveBeenCalledWith(
      '/api/teacher/classes/810/submit',
      {},
      expect.any(Object),
    )
    expect(confirm).toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(
      'Pending Unit Leader Review',
    ))
    expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(true)
    expect(screen.getByLabelText('Student A assessment marks out of 40').disabled).toBe(true)
    confirm.mockRestore()
  })

  it('resubmits returned Semester 2 marks and adopts the authoritative pending status', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Amharic',
    }
    const returnedData = {
      period: { academicYear: '2019 E.C', semester: 'Semester 2' },
      class: {
        ...assignedClass,
        workflowStatus: 'Returned for Revision',
        subjectSubmissionStatus: 'RETURNED_TO_TEACHER',
        subjectSubmissionAt: '2026-12-24 11:04:26',
        isSubmittedToUnitLeader: false,
        isLockedForRegistrar: false,
      },
      students: [{
        id: 700,
        name: 'Student A',
        gradeLevel: 'Grade 9',
        section: 'Section A',
        assessment40: 25,
        final60: 42,
      }],
    }
    const submittedData = {
      ...returnedData,
      class: {
        ...returnedData.class,
        workflowStatus: 'Pending Unit Leader Review',
        subjectSubmissionStatus: 'SUBMITTED_TO_UNIT_LEADER',
        subjectSubmissionAt: '2026-12-24 11:11:25',
        isSubmittedToUnitLeader: true,
      },
    }
    mocks.academicPeriod = { academicYearId: 16, semesterId: 9, semester: 'Semester 2' }
    let gradesGetCount = 0
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: { period: returnedData.period, classes: [assignedClass] },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        gradesGetCount += 1
        return Promise.resolve({ data: gradesGetCount === 1 ? returnedData : submittedData })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    mocks.put.mockResolvedValue({ data: { saved: 1 } })
    mocks.post.mockResolvedValue({ data: { status: 'SUBMITTED_TO_UNIT_LEADER' } })

    render(<GradeEntryView />)

    expect(await screen.findByText('Returned for Revision')).toBeTruthy()
    expect(screen.getByText('Needs Resubmission')).toBeTruthy()
    const submitButton = screen.getByRole('button', { name: 'Resubmit Marks to Unit Leader' })
    expect(submitButton.disabled).toBe(false)
    fireEvent.click(submitButton)

    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(3))
    expect(await screen.findByText('Sent to Unit Leader')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Pending Unit Leader Review')
    expect(screen.getByRole('button', { name: 'Resubmit Marks to Unit Leader' }).disabled).toBe(true)
    expect(mocks.get).toHaveBeenLastCalledWith(
      '/api/teacher/classes/810/grades',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Academic-Year-Id': '16',
          'X-Academic-Semester-Id': '9',
        }),
      }),
    )
    expect(mocks.post).toHaveBeenCalledWith(
      '/api/teacher/classes/810/submit',
      {},
      expect.any(Object),
    )
    expect(mocks.toastError).not.toHaveBeenCalled()
    confirm.mockRestore()
  })

  it('shows the verified Registrar lock in read-only Student Roster', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Chemistry',
    }
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019 E.C', semester: 'Semester 1' },
            classes: [assignedClass],
          },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019 E.C', semester: 'Semester 1' },
            class: {
              ...assignedClass,
              workflowStatus: 'Pending Registrar Approval',
              isLockedForRegistrar: true,
              forwardedToRegistrar: true,
            },
            students: [{
              id: 700,
              name: 'Student A',
              gradeLevel: 'Grade 9',
              section: 'Section A',
              assessment40: 25,
              final60: 42,
            }],
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<GradeEntryView readOnly workspaceTitle="Student Roster" />)

    expect(await screen.findByRole('heading', { name: 'Student Roster' })).toBeTruthy()
    await screen.findByText('Grade 9 · Section A · Chemistry')
    expect(screen.getByRole('status').textContent).toContain(
      'Editing is locked because results have been forwarded to the Registrar.',
    )
    expect(screen.queryByRole('button', { name: 'Save marks' })).toBeNull()
  })

  it('unlocks editing after results are returned for revision', async () => {
    const assignedClass = {
      id: 810,
      sectionId: 53,
      subjectId: 12,
      gradeLevel: 'Grade 9',
      sectionName: 'Section A',
      subject: 'Chemistry',
    }
    mocks.get.mockImplementation((url) => {
      if (url === '/api/teacher/classes') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019 E.C', semester: 'Semester 1' },
            classes: [assignedClass],
          },
        })
      }
      if (url === '/api/teacher/classes/810/grades') {
        return Promise.resolve({
          data: {
            period: { academicYear: '2019 E.C', semester: 'Semester 1' },
            class: {
              ...assignedClass,
              workflowStatus: 'Returned for Revision',
              subjectSubmissionStatus: 'RETURNED_TO_TEACHER',
              sectionSubmissionStatus: 'returned_to_unit_leader',
              sectionSubmittedAt: '2026-12-02 10:00:00',
              isLockedForRegistrar: false,
              forwardedToRegistrar: false,
            },
            students: [{
              id: 700,
              name: 'Student A',
              gradeLevel: 'Grade 9',
              section: 'Section A',
              assessment40: 25,
              final60: 42,
            }],
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<GradeEntryView />)

    await screen.findByText('Grade 9 · Section A · Chemistry')
    expect(screen.getByRole('status').textContent).toContain('Returned for Revision')
    expect(screen.getByLabelText('Student A assessment marks out of 40').disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Save marks' }).disabled).toBe(false)
    expect(screen.queryByText(/Editing is locked because results have been forwarded/)).toBeNull()
  })
})
