// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import RegisterStudent from './RegisterStudent.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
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

const student = {
  id: 69,
  fullName: 'Demam Ayale',
  dob: '05/13/1998',
  birthYear: 1999,
  age: 20,
  gender: 'Female',
  grade: 'Grade 10',
  section: 'Section B',
  previousSchool: 'Gimba',
  phoneNumber: '0912345678',
  email: '',
  region: 'Amhara',
  zone: 'South Wollo',
  woreda: 'Dessie',
  kebele: '01',
  houseNo: '',
  guardianName: 'Local Guardian',
  guardianRelation: 'Parent',
  guardianPhone: '0922222222',
  guardianEmail: '',
  emergencyContactName: 'Emergency Contact',
  emergencyContactPhone: '0933333333',
  academicYear: '2019',
  registrationDate: '2026-09-11',
}

describe('RegisterStudent edit flow', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('reconciles a transferred student birth year and advances through unchanged steps', async () => {
    axios.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/academic-options')
        ? {
          years: ['2019'],
          sections: [{ gradeLevel: 'Grade 10', sectionName: 'Section B' }],
        }
        : { academicYear: '2019', semester: 'Semester 1' },
    }))
    const user = userEvent.setup()
    const onComplete = vi.fn().mockResolvedValue({ studentId: '69' })
    render(<RegisterStudent student={student} onComplete={onComplete} onCancel={() => {}} />)

    expect(screen.getByLabelText('Date of birth').value).toBe('05/13/1998')
    expect(screen.getByLabelText('Birth year').value).toBe('1998')
    expect(screen.getByLabelText(/^Age/).value).toBe('20')
    expect(screen.queryAllByText('Enter a valid value.')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Guardian / Parent Info' })).toBeTruthy())
    expect(screen.queryAllByText('Enter a valid value.')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Class & Academic Year' })).toBeTruthy())
    expect(screen.queryAllByText('Enter a valid value.')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Complete registration' }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(onComplete.mock.calls[0][0]).toMatchObject({
      fullName: 'Demam Ayale',
      dob: '05/13/1998',
      birthYear: '1998',
    })
    expect(screen.getByRole('heading', { name: 'Student updated' })).toBeTruthy()
    expect(toast.success).toHaveBeenCalledWith('Student details updated successfully.')
  })
})
