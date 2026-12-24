// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import UnitLeaderAssignmentView from './UnitLeaderAssignmentView.jsx'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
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
  useTranslation: () => ({
    t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (_match, name) => values[name] ?? `{${name}}`),
  }),
}))

vi.mock('../contexts/AcademicContext.jsx', () => ({
  useAcademicContext: () => ({ period: null }),
}))

const activeSection = {
  id: 53,
  gradeLevel: 'Grade 9',
  sectionName: 'A',
  academicYearId: 17,
  isActive: true,
}

function configureRequests(assignments = [{
  id: 5,
  assignmentAcademicYearId: 17,
  sectionId: 53,
  unitLeaderId: 17,
  unitLeaderName: 'Teacher One',
  employeeId: 'EMP-17',
  phone: '0911000017',
}]) {
  axios.get.mockImplementation((url) => {
    if (url === '/api/vice-principal/unit-leader-assignments') {
      return Promise.resolve({
        data: {
          period: { academicYearId: 17, academicYear: '2020 E.C', semester: 'Semester 1' },
          sections: [activeSection],
          staff: [
            { id: 17, name: 'Teacher One', employeeId: 'EMP-17', phone: '0911000017' },
            { id: 18, name: 'Teacher Two', employeeId: 'EMP-18', email: 'teacher2@example.test' },
          ],
          assignments,
        },
      })
    }
    return Promise.reject(new Error(`Unexpected GET ${url}`))
  })
}

function configureGradeRequests() {
  const grade10Section = {
    id: 60,
    gradeLevel: 'Grade 10',
    sectionName: 'A',
    academicYearId: 17,
    isActive: true,
  }
  axios.get.mockImplementation((url, config = {}) => {
    if (url !== '/api/vice-principal/unit-leader-assignments') {
      return Promise.reject(new Error(`Unexpected GET ${url}`))
    }
    const requestedGrade = config.params?.gradeLevel
    const isGrade9 = requestedGrade === 'Grade 9'
    const isGrade10 = requestedGrade === 'Grade 10'
    return Promise.resolve({
      data: {
        period: { academicYearId: 17, academicYear: '2020 E.C', semester: 'Semester 1' },
        sections: isGrade9 ? [activeSection] : isGrade10 ? [grade10Section] : [],
        staff: [{ id: 17, name: 'Teacher One', employeeId: 'EMP-17' }],
        assignments: isGrade9
          ? [{
            id: 5,
            assignmentAcademicYearId: 17,
            sectionId: 53,
            unitLeaderId: 17,
            unitLeaderName: 'Teacher One',
          }]
          : isGrade10
            ? [{
              id: 6,
              assignmentAcademicYearId: 17,
              sectionId: 60,
              unitLeaderId: 17,
              unitLeaderName: 'Teacher One',
            }]
            : [],
      },
    })
  })
}

describe('Vice Principal Unit Leader assignment', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows section assignment details and updates the assigned staff member', async () => {
    configureRequests()
    const user = userEvent.setup()
    render(<UnitLeaderAssignmentView />)

    const assignmentPanel = await screen.findByRole('region', { name: 'Unit Leader Assignment' })
    const assignedRow = within(assignmentPanel).getByRole('row', { name: /Grade 9 A Teacher One EMP-17 0911000017/ })
    expect(within(assignedRow).getByText('Teacher One')).toBeTruthy()
    expect(within(assignedRow).getByText('EMP-17')).toBeTruthy()
    expect(within(assignedRow).getByText('0911000017')).toBeTruthy()
    const leaderSelector = within(assignmentPanel).getByLabelText('Unit Leader')
    await waitFor(() => expect(leaderSelector.value).toBe('17'))
    await user.selectOptions(leaderSelector, '18')
    const updateButton = within(assignmentPanel).getByRole('button', { name: 'Update assignment' })
    await waitFor(() => expect(updateButton.disabled).toBe(false))
    await user.click(within(assignmentPanel).getByRole('button', { name: 'Cancel' }))
    expect(leaderSelector.value).toBe('17')
    expect(updateButton.disabled).toBe(true)
    await user.selectOptions(leaderSelector, '18')
    await user.click(updateButton)

    await waitFor(() => {
      expect(axios.put).toHaveBeenCalledWith(
        '/api/vice-principal/unit-leader-assignments/5',
        { gradeLevel: 'Grade 9', sectionId: 53, unitLeaderId: 18 },
        expect.objectContaining({ headers: expect.any(Object) })
      )
    })
  })

  it('saves an assignment for an unassigned active section', async () => {
    configureRequests([])
    const user = userEvent.setup()
    render(<UnitLeaderAssignmentView />)

    const assignmentPanel = await screen.findByRole('region', { name: 'Unit Leader Assignment' })
    const leaderSelector = within(assignmentPanel).getByLabelText('Unit Leader')
    await waitFor(() => expect(leaderSelector.disabled).toBe(false))
    await user.selectOptions(leaderSelector, '18')
    const saveButton = within(assignmentPanel).getByRole('button', { name: 'Save assignment' })
    await waitFor(() => expect(saveButton.disabled).toBe(false))
    await user.click(saveButton)

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        '/api/vice-principal/unit-leader-assignments',
        { gradeLevel: 'Grade 9', sectionId: 53, unitLeaderId: 18 },
        expect.objectContaining({ headers: expect.any(Object) })
      )
    })
  })

  it('keeps every existing staff-to-section assignment visible', async () => {
    configureRequests([
      {
        id: 5,
        assignmentAcademicYearId: 17,
        sectionId: 53,
        unitLeaderId: 17,
        unitLeaderName: 'Teacher One',
        employeeId: 'EMP-17',
      },
      {
        id: 6,
        assignmentAcademicYearId: 17,
        sectionId: 53,
        unitLeaderId: 18,
        unitLeaderName: 'Teacher Two',
        employeeId: 'EMP-18',
      },
    ])
    render(<UnitLeaderAssignmentView />)

    const assignmentPanel = await screen.findByRole('region', { name: 'Unit Leader Assignment' })
    expect(within(assignmentPanel).getByRole('row', { name: /Grade 9 A Teacher One EMP-17/ })).toBeTruthy()
    expect(within(assignmentPanel).getByRole('row', { name: /Grade 9 A Teacher Two EMP-18/ })).toBeTruthy()
  })

  it('shows new-year sections as unassigned when only earlier-year assignments exist', async () => {
    axios.get.mockResolvedValue({
      data: {
        period: { academicYearId: 17, academicYear: '2020 E.C', semester: 'Semester 1' },
        sections: [
          { id: 73, gradeLevel: 'Grade 9', sectionName: 'A', academicYearId: 17, isActive: true },
          { id: 74, gradeLevel: 'Grade 9', sectionName: 'B', academicYearId: 17, isActive: true },
        ],
        staff: [{ id: 17, name: 'Teacher One', employeeId: 'EMP-17' }],
        assignments: [],
      },
    })
    render(<UnitLeaderAssignmentView />)

    const assignmentTable = await screen.findByRole('table')
    const rows = within(assignmentTable).getAllByRole('row')
    expect(within(rows[1]).getByText('Unassigned')).toBeTruthy()
    expect(within(rows[2]).getByText('Unassigned')).toBeTruthy()
    expect(within(assignmentTable).queryByText('Teacher One')).toBeNull()
  })

  it('does not render assignments returned for a different academic year', async () => {
    configureRequests([{
      id: 5,
      assignmentAcademicYearId: 16,
      sectionId: 53,
      unitLeaderId: 17,
      unitLeaderName: 'Teacher One',
      employeeId: 'EMP-17',
    }])
    render(<UnitLeaderAssignmentView />)

    const assignmentTable = await screen.findByRole('table')
    const row = within(assignmentTable).getByRole('row', { name: /Grade 9 A/ })
    expect(within(row).getByText('Unassigned')).toBeTruthy()
    expect(within(row).queryByText('Teacher One')).toBeNull()
  })

  it('shows only the selected grade and clears stale sections and assignments for empty grades', async () => {
    configureGradeRequests()
    const user = userEvent.setup()
    render(<UnitLeaderAssignmentView />)

    const gradeSelector = screen.getByLabelText('Grade level')
    const sectionSelector = screen.getByLabelText('Section')
    const leaderSelector = screen.getByLabelText('Unit Leader')
    await screen.findByRole('row', { name: /Grade 9 A Teacher One/ })

    await user.selectOptions(gradeSelector, 'Grade 10')
    expect(await screen.findByRole('row', { name: /Grade 10 A Teacher One/ })).toBeTruthy()
    expect(screen.queryByRole('row', { name: /Grade 9 A/ })).toBeNull()

    await user.selectOptions(gradeSelector, 'Grade 11')
    expect(await screen.findAllByText('No sections configured for Grade 11 in this academic year')).toHaveLength(2)
    expect(screen.queryByRole('table')).toBeNull()
    expect(sectionSelector.value).toBe('')
    expect(sectionSelector.disabled).toBe(true)
    expect(within(sectionSelector).getByText('No sections available')).toBeTruthy()
    expect(leaderSelector.value).toBe('')
    expect(leaderSelector.disabled).toBe(true)

    await user.selectOptions(gradeSelector, 'Grade 12')
    expect(await screen.findAllByText('No sections configured for Grade 12 in this academic year')).toHaveLength(2)
    expect(screen.queryByRole('table')).toBeNull()
    expect(axios.get).toHaveBeenCalledWith(
      '/api/vice-principal/unit-leader-assignments',
      expect.objectContaining({ params: { gradeLevel: 'Grade 12' } })
    )
  })
})
