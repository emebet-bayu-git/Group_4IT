// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import RegistrarTransferResultsView from './RegistrarTransferResultsView.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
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

vi.mock('../utils/toast.jsx', () => ({
  toastApiError: vi.fn(),
}))

import { toastApiError } from '../utils/toast.jsx'

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: translate }),
}))

const transfer = {
  id: 12,
  status: 'Pending',
  sourceSchoolName: 'Sending School',
  sourceStudentName: 'Destaw Demeke',
  sourceStudentNumber: 'SRC-61',
  sourceStudentPhotoUrl: '/uploads/students/source-student.png',
  sourceStudentGender: 'Female',
  sourceStudentDateOfBirth: null,
  sourceStudentPhone: '',
  sourceStudentBirthYear: 2002,
  sourceStudentAge: 16,
  sourceStudentAddress: 'Source address',
  sourceStudentGuardianName: 'Source guardian',
  sourceStudentGuardianPhone: '5551234567',
  periods: [{
    id: 21,
    academicYearId: 2019,
    termId: 1,
    gradeLevel: 'Grade 9',
    sectionName: 'A',
    academicYear: 2019,
    semester: 'Semester 1',
    subjects: [{ name: 'Mathematics', total100: 88 }],
  }],
}

async function completeReceivingGuardian(user) {
  await user.type(screen.getByLabelText(/^Region/), 'Amhara')
  await user.type(screen.getByLabelText(/^Zone/), 'South Gondar')
  await user.type(screen.getByLabelText(/^Woreda/), 'Debre Tabor')
  await user.type(screen.getByLabelText(/^Kebele/), '01')
  await user.type(screen.getByLabelText(/^Guardian name/), 'Local Guardian')
  await user.selectOptions(screen.getByLabelText(/^Guardian relation/), 'Parent')
  await user.type(screen.getByLabelText(/^Guardian phone/), '0912345678')
  await user.type(screen.getByLabelText(/^Emergency contact name/), 'Local Emergency Contact')
  await user.type(screen.getByLabelText(/^Emergency contact phone/), '0922222222')
}

describe('RegistrarTransferResultsView', () => {
  beforeEach(() => {
    axios.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/incoming')
        ? { transfers: [transfer] }
        : { students: [], recipientSchools: [] },
    }))
    axios.post.mockResolvedValue({
      data: { message: 'Transfer accepted.', student: { id: 69, fullName: 'Destaw Demeke' } },
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('uses the standard registration guardian step with source identity and guardian photo upload', async () => {
    const user = userEvent.setup()
    render(<RegistrarTransferResultsView />)

    await user.click(await screen.findByLabelText('Register as new student & Accept'))

    expect(screen.getAllByText('Destaw Demeke')).toHaveLength(2)
    expect(screen.getAllByText(/Date of birth:/)).toHaveLength(2)
    expect(screen.getByText(/Date of birth: 01\/01\/2002/)).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Student preview' }).getAttribute('src'))
      .toBe('/uploads/students/source-student.png')
    expect(screen.queryByLabelText('Date of birth')).toBeNull()
    expect(screen.queryByLabelText(/^Phone number/)).toBeNull()
    expect(screen.getByText('Sending-school guardian (reference): Source guardian · 5551234567')).toBeTruthy()
    expect(screen.getByText('Sending-school address (reference): Source address')).toBeTruthy()

    const acceptButton = screen.getByRole('button', { name: 'Accept and add to transcript' })
    expect(acceptButton.disabled).toBe(true)
    await completeReceivingGuardian(user)
    const guardianPhoto = new File(['guardian image'], 'guardian.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('Upload photo'), guardianPhoto)
    expect(acceptButton.disabled).toBe(false)
    await user.click(acceptButton)

    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText('Accepted')).toBeTruthy())
    const [url, body, options] = axios.post.mock.calls[0]
    expect(url).toBe('/api/registrar/result-transfers/12/accept')
    expect(body).toBeInstanceOf(FormData)
    expect(Object.fromEntries(body.entries())).toEqual({
      mode: 'register',
      fullName: 'Destaw Demeke',
      gender: 'Female',
      dateOfBirth: '01/01/2002',
      studentPhone: '',
      email: '',
      region: 'Amhara',
      zone: 'South Gondar',
      woreda: 'Debre Tabor',
      kebele: '01',
      houseNo: '',
      guardianName: 'Local Guardian',
      guardianPhone: '0912345678',
      guardianEmail: '',
      guardianRelationship: 'Parent',
      localAddress: 'Amhara, South Gondar, Debre Tabor, 01',
      emergencyContactName: 'Local Emergency Contact',
      emergencyContactPhone: '0922222222',
      parent_photo: guardianPhoto,
    })
    expect(options).toEqual({ headers: { Authorization: 'Bearer test-session-token' } })
  })

  it('enables and sends selected archived marks after changing students', async () => {
    const user = userEvent.setup()
    const firstPeriod = {
      id: 21,
      academicYearId: 18,
      termId: 28,
      gradeLevel: 'Grade 9',
      sectionName: 'A',
      academicYear: 2018,
      semester: 'Semester 2',
      subjects: [{ name: 'Mathematics', total100: 88 }],
    }
    const secondPeriod = {
      id: 22,
      academicYearId: 19,
      termId: 29,
      gradeLevel: 'Grade 10',
      sectionName: 'B',
      academicYear: 2019,
      semester: 'Semester 1',
      subjects: [{ name: 'English', total100: 91 }],
    }
    axios.get.mockImplementation((url) => {
      if (url.endsWith('/incoming')) return Promise.resolve({ data: { transfers: [transfer] } })
      if (url.endsWith('/options')) {
        return Promise.resolve({
          data: {
            students: [
              { id: 79, fullName: 'demam ayale' },
              { id: 80, fullName: 'Another Student' },
            ],
            recipientSchools: [{ id: 2, name: 'ENESSE' }],
          },
        })
      }
      if (url.endsWith('/students/79/periods')) {
        return Promise.resolve({ data: { periods: [firstPeriod] } })
      }
      if (url.endsWith('/students/80/periods')) {
        return Promise.resolve({ data: { periods: [secondPeriod] } })
      }
      throw new Error(`Unexpected transfer options request: ${url}`)
    })
    render(<RegistrarTransferResultsView />)

    await screen.findByRole('option', { name: 'ENESSE' })
    await user.selectOptions(screen.getByLabelText('Receiving school'), '2')
    await user.selectOptions(screen.getByLabelText('Sending student'), '79')

    const sendButton = screen.getByRole('button', { name: 'Send selected marks' })
    expect(sendButton.disabled).toBe(true)
    await user.click(await screen.findByRole('checkbox', { name: /Grade 9.*Semester 2/ }))
    expect(sendButton.disabled).toBe(false)

    await user.selectOptions(screen.getByLabelText('Sending student'), '80')
    expect(sendButton.disabled).toBe(true)
    await user.click(await screen.findByRole('checkbox', { name: /Grade 10.*2019 E\.C.*Semester 1/ }))
    expect(sendButton.disabled).toBe(false)
    await user.click(sendButton)

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/api/registrar/result-transfers',
      {
        recipientSchoolId: 2,
        studentId: 80,
        periods: [{ academicYearId: 19, termId: 29, gradeLevel: 'Grade 10' }],
      },
      { headers: { Authorization: 'Bearer test-session-token' } }
    ))
    expect(toast.success).toHaveBeenCalledWith('Transfer accepted.')
  })

  it('shows backend errors and keeps the standard guardian form available for retry', async () => {
    const user = userEvent.setup()
    const apiError = { response: { data: { message: 'That transfer was already accepted.' } } }
    axios.post.mockRejectedValueOnce(apiError)
    render(<RegistrarTransferResultsView />)

    await user.click(await screen.findByLabelText('Register as new student & Accept'))
    await completeReceivingGuardian(user)
    await user.click(screen.getByRole('button', { name: 'Accept and add to transcript' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That transfer was already accepted.'))
    expect(screen.getByLabelText(/^Guardian name/).value).toBe('Local Guardian')
    expect(screen.getByLabelText(/^Guardian phone/).value).toBe('0912345678')
  })

  it('confirms deletion of a pending transfer, removes the card, and reports success', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    axios.delete.mockResolvedValue({ data: { message: 'Pending request removed.' } })
    render(<RegistrarTransferResultsView />)

    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(axios.delete).toHaveBeenCalledWith(
      '/api/registrar/result-transfers/12',
      { headers: { Authorization: 'Bearer test-session-token' } }
    ))
    expect(confirm).toHaveBeenCalledWith('Delete this pending transfer request?')
    await waitFor(() => expect(screen.getByText('No incoming student results.')).toBeTruthy())
    expect(toast.success).toHaveBeenCalledWith('Pending request removed.')
  })

  it('keeps the incoming request and reports an error if deletion fails', async () => {
    const user = userEvent.setup()
    const apiError = { response: { data: { message: 'You cannot delete this request.' } } }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    axios.delete.mockRejectedValueOnce(apiError)
    render(<RegistrarTransferResultsView />)

    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(toastApiError).toHaveBeenCalledWith(
      apiError,
      'Unable to delete incoming transfer request.',
      translate
    ))
    expect(screen.getByText(/Source student/)).toBeTruthy()
  })

  it('does not send a delete request when the Registrar cancels confirmation', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<RegistrarTransferResultsView />)

    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    expect(axios.delete).not.toHaveBeenCalled()
    expect(screen.getByText(/Source student/)).toBeTruthy()
  })
})
