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

  it('offers clear upload and camera actions for the student photo', async () => {
    axios.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/academic-options')
        ? { years: ['2019'], sections: [{ gradeLevel: 'Grade 9', sectionName: 'Section A' }] }
        : { academicYear: '2019', semester: 'Semester 1' },
    }))
    const user = userEvent.setup()
    render(<RegisterStudent onComplete={vi.fn()} onCancel={() => {}} />)

    expect(screen.getByRole('button', { name: 'Use camera' })).toBeTruthy()
    expect(screen.getByText('Use a clear front-facing image in JPG, PNG, or WebP format.')).toBeTruthy()
    const uploadInput = screen.getByText('Upload clear photo').querySelector('input')
    expect(uploadInput).toBeTruthy()
    expect(uploadInput.getAttribute('accept')).toContain('image/jpeg')
    expect(uploadInput.getAttribute('capture')).toBe('environment')

    await user.click(screen.getByRole('button', { name: 'Use camera' }))
    expect(await screen.findByRole('dialog', { name: 'Take a photo' })).toBeTruthy()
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
    render(<RegisterStudent
      student={{
        ...student,
        phoneNumber: '+251 9 1234-5678',
        guardianPhone: '+251 (7) 123-45678',
        emergencyContactPhone: '+2519 8765-4321',
      }}
      onComplete={onComplete}
      onCancel={() => {}}
    />)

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
      phoneNumber: '0912345678',
      guardianPhone: '0712345678',
      emergencyContactPhone: '0987654321',
    })
    expect(screen.getByRole('heading', { name: 'Student updated' })).toBeTruthy()
    expect(toast.success).toHaveBeenCalledWith('Student details updated successfully.')
  })

  it('rejects invalid and overlong phone numbers before continuing', async () => {
    axios.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/academic-options')
        ? { years: ['2019'], sections: [{ gradeLevel: 'Grade 10', sectionName: 'Section B' }] }
        : { academicYear: '2019', semester: 'Semester 1' },
    }))
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<RegisterStudent student={student} onComplete={onComplete} onCancel={() => {}} />)

    const phoneInput = screen.getByLabelText(/^Phone number/)
    await user.clear(phoneInput)
    await user.type(phoneInput, '123456789012345678901234')
    await user.click(screen.getByRole('button', { name: /Continue/ }))

    expect(await screen.findByText('Enter a valid Ethiopian mobile number: 10 digits starting with 09 or 07.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Personal Details & Photo' })).toBeTruthy()
    expect(onComplete).not.toHaveBeenCalled()

    await user.clear(phoneInput)
    await user.type(phoneInput, '+251 9 1234-5678')
    expect(phoneInput.value).toBe('0912345678')
    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Guardian / Parent Info' })).toBeTruthy())
  })
})
