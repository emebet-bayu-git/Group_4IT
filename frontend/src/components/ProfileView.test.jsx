// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProfileView from './ProfileView.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  toastError: vi.fn(),
  toastDismiss: vi.fn(),
  toastSuccess: vi.fn(),
  translate: (key) => key,
}))

vi.mock('axios', () => ({
  default: { get: mocks.get, put: mocks.put },
}))

vi.mock('react-hot-toast', () => ({
  toast: {
    error: mocks.toastError,
    dismiss: mocks.toastDismiss,
    success: mocks.toastSuccess,
  },
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => 'test-session',
  updateSessionToken: () => {},
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}))

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

describe('ProfileView photo upload', () => {
  let previewNumber

  beforeEach(() => {
    previewNumber = 0
    mocks.get.mockReset().mockResolvedValue({
      data: {
        name: 'Teacher One',
        email: 'teacher@example.com',
        phone: '',
        department: '',
        role: 'Teacher',
      },
    })
    mocks.put.mockReset()
    mocks.toastError.mockReset()
    mocks.toastDismiss.mockReset()
    mocks.toastSuccess.mockReset()
    URL.createObjectURL = vi.fn(() => `blob:profile-photo-${++previewNumber}`)
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    cleanup()
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  })

  async function renderProfile() {
    const user = userEvent.setup()
    render(<ProfileView open onClose={() => {}} />)
    const input = await screen.findByLabelText('Upload Photo')
    return { input, user }
  }

  it('accepts scanned and Telegram JPEG, PNG, and WebP files despite metadata quirks', async () => {
    const { input, user } = await renderProfile()
    const files = [
      new File([new Uint8Array([0xff, 0xd8, 0xff])], 'SCANNED.JPG', { type: 'application/octet-stream' }),
      new File([new Uint8Array([0xff, 0xd8, 0xff])], 'telegram.jpeg', { type: 'image/pjpeg' }),
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'SCAN.PNG', { type: '' }),
      new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'telegram.WEBP', { type: 'image/webp' }),
    ]

    for (const [index, file] of files.entries()) {
      await user.upload(input, file, { applyAccept: false })
      expect(input.value).toBe('')
      expect((await screen.findByAltText('Teacher One profile')).getAttribute('src'))
        .toBe(`blob:profile-photo-${index + 1}`)
    }

    expect(input.accept).toContain('.webp')
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastDismiss).toHaveBeenCalledWith('profile-photo-validation')
  })

  it('deduplicates invalid-file errors and clears them after a valid selection', async () => {
    const { input, user } = await renderProfile()
    const invalidFile = new File(['not an image'], 'notes.txt', { type: 'text/plain' })
    const acceptedFormats = input.accept
    input.accept = ''

    await user.upload(input, invalidFile)
    expect(input.value).toBe('')
    await user.upload(input, invalidFile)
    expect(input.value).toBe('')
    expect(mocks.toastError).toHaveBeenCalledTimes(2)
    expect(mocks.toastError.mock.calls.map(([, options]) => options.id))
      .toEqual(['profile-photo-validation', 'profile-photo-validation'])

    input.accept = acceptedFormats
    await user.upload(input, new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' }))
    expect(input.value).toBe('')
    expect(mocks.toastDismiss).toHaveBeenCalledWith('profile-photo-validation')
  })

  it('rejects files larger than 5 MB and resets the input', async () => {
    const { input, user } = await renderProfile()
    const oversizedFile = new File(
      [new Uint8Array(5 * 1024 * 1024 + 1)],
      'large-photo.jpg',
      { type: 'image/jpeg' },
    )

    await user.upload(input, oversizedFile, { applyAccept: false })

    expect(input.value).toBe('')
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Profile photos must be 5 MB or smaller.',
      { id: 'profile-photo-validation' },
    )
  })
})
