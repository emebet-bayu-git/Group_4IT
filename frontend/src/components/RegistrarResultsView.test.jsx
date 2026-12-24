// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import RegistrarResultsView from './RegistrarResultsView.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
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

const submissions = [
  {
    id: 100,
    status: 'published',
    academicYear: '2029',
    termId: 2,
    semester: 'Semester 2',
    gradeLevel: 'Grade 12',
    sectionId: 12,
    sectionName: 'Section B',
    submittedBy: 'Archive Registrar',
  },
  {
    id: 101,
    status: 'approved_by_principal',
    academicYear: '2030',
    termId: 1,
    semester: 'Semester 1',
    gradeLevel: 'Grade 11',
    sectionId: 11,
    sectionName: 'Section A',
    submittedBy: 'Unit Leader',
  },
]

function configureResultsRequests(secondStatus = 'submitted_to_registrar') {
  const results = submissions.map((item) => item.id === 101
    ? { ...item, status: secondStatus }
    : item)
  axios.get.mockImplementation((url) => {
    if (url === '/api/registrar/section-results') {
      return Promise.resolve({
        data: {
          submissions: results,
          academicYears: [{ id: '2030', name: '2030' }, { id: '2029', name: '2029' }],
        },
      })
    }
    const submissionId = Number(url.split('/').pop())
    const submission = results.find((item) => item.id === submissionId)
    return Promise.resolve({
      data: {
        submission: { ...submission, hasApprovalHistory: true },
        complete: true,
        subjects: [{ assignmentId: 1, subject: 'Mathematics' }],
        students: [{
          id: 1,
          name: 'Student One',
          studentNumber: 'ST-1',
          results: [{ assignmentId: 1, total100: 80, assessment40: 32, final60: 48 }],
          averageScore: 80,
          failedCount: 0,
          promotionStatus: 'Promoted',
        }],
      },
    })
  })
}

describe('RegistrarResultsView initial filters', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('defaults Submitted Section Results to pending submissions and exposes archived only by filter', async () => {
    configureResultsRequests()
    render(<RegistrarResultsView />)

    expect(await screen.findByRole('button', { name: /Grade 11/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Grade 12/ })).toBeNull()
    expect(screen.getByLabelText('Status').value).toBe('pending')

    await userEvent.setup().selectOptions(screen.getByLabelText('Status'), 'archived')

    expect(await screen.findByRole('button', { name: /Grade 12/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Grade 11/ })).toBeNull()
  })

  it('waits for a filter before showing report-card sections and loads only the selected year', async () => {
    configureResultsRequests('approved_by_principal')
    const user = userEvent.setup()
    render(<RegistrarResultsView reportCardsMode />)

    expect(await screen.findByText('Choose an academic year, semester, grade, section, or student to view report cards.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Grade 11|Grade 12/ })).toBeNull()
    expect(axios.get.mock.calls.some(([url]) => url !== '/api/registrar/section-results')).toBe(false)

    await user.selectOptions(screen.getByLabelText('Academic Year'), '2030')

    expect(await screen.findByRole('button', { name: /Grade 11/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Grade 12/ })).toBeNull()
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith(
      '/api/registrar/section-results/101',
      expect.objectContaining({ headers: { Authorization: 'Bearer test-session-token' } })
    ))
  })

  it('activates the backend period and defaults to Grade 9 Section A for live registrar results', async () => {
    axios.get.mockImplementation((url) => {
      if (url === '/api/registrar/section-results') {
        return Promise.resolve({
          data: {
            period: {
              academicYearId: 16,
              academicYear: '2019/2020',
              termId: 10,
              semester: 'Semester 1',
            },
            submissions: [
              {
                id: 6,
                status: 'published',
                academicYear: '2019 E.C.',
                termId: 10,
                semester: 'Semester 1',
                gradeLevel: 'Grade 9',
                sectionId: 53,
                sectionName: 'Section A',
                submittedBy: 'Unit Leader',
              },
            ],
            academicYears: [{ id: '2019/2020', name: '2019/2020' }],
          },
        })
      }
      if (url === '/api/registrar/section-results/6') {
        return Promise.resolve({
          data: {
            submission: { id: 6, status: 'published', hasApprovalHistory: true },
            complete: true,
            subjects: [],
            students: [],
          },
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<RegistrarResultsView />)

    await waitFor(() => expect(screen.getByLabelText('Status').value).toBe('all'))
    expect(screen.getByLabelText('Academic Year').value).toBe('2019/2020')
    expect(screen.getByLabelText('Semester').value).toBe('10')
    expect(screen.getByLabelText('Grade').value).toBe('Grade 9')
    expect(screen.getByLabelText('Section').value).toBe('53')
  })
})
