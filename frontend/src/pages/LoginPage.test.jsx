// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LoginPage, { readSessionToken, storeSessionToken } from './LoginPage.jsx'

const mocks = vi.hoisted(() => ({
  translate: (key) => key,
  axiosPost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('react-hot-toast', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}))

vi.mock('axios', () => ({
  default: { post: mocks.axiosPost },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: mocks.translate }),
}))

describe('LoginPage', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('clears a saved session and displays the transferred-out login rejection', async () => {
    storeSessionToken('stale-session-token', true, {
      role: 'Student',
      assignedRoles: ['Student'],
      identifier: '79',
    })
    const user = userEvent.setup()
    render(<LoginPage
      onBack={() => {}}
      onLogin={async () => {
        throw {
          response: {
            status: 403,
            data: {
              code: 'STUDENT_TRANSFERRED_OUT',
              message: 'This student record has been transferred to another school and can no longer access this school account.',
            },
          },
        }
      }}
    />)

    await user.type(screen.getByLabelText(/Email, Username, or School ID/), '79')
    await user.type(screen.getByLabelText(/Password/), 'student-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/transferred to another school/)
    await waitFor(() => expect(readSessionToken()).toBeNull())
  })

  it('renders the notice for an authenticated request that invalidated the session', () => {
    render(<LoginPage
      notice="This student account is inactive or has been transferred out and cannot access this school."
      onBack={() => {}}
      onLogin={async () => ({})}
    />)

    expect(screen.getByRole('alert').textContent).toMatch(/inactive or has been transferred out/)
  })

  it('places forgot password below sign in and keeps account requests non-enumerating', async () => {
    const user = userEvent.setup()
    mocks.axiosPost
      .mockResolvedValueOnce({
        data: {
          message: 'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.',
        },
      })
      .mockRejectedValueOnce({
        response: {
          data: {
            message: 'The verification code is invalid or expired. Request a new code and try again.',
          },
        },
      })
    render(<LoginPage onBack={() => {}} onLogin={async () => ({})} />)

    const signInButton = screen.getByRole('button', { name: 'Sign in' })
    const forgotPasswordButton = screen.getByRole('button', { name: 'Forgot password?' })
    expect(signInButton.compareDocumentPosition(forgotPasswordButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.type(screen.getByLabelText(/Email, Username, or School ID/), 'student@example.test')
    await user.click(forgotPasswordButton)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByLabelText('System Admin Email, Username, or School ID').value).toBe('student@example.test')
    await user.click(screen.getByRole('button', { name: 'Send verification code' }))
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.',
    )
    expect(screen.queryByText(/restricted to System Administrators only/i)).toBeNull()
    await user.type(screen.getByLabelText('8-digit verification code'), '87654321')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'The verification code is invalid or expired. Request a new code and try again.',
    )
    expect(mocks.axiosPost).toHaveBeenNthCalledWith(1, '/api/auth/password-reset/request', {
      identifier: 'student@example.test',
    })
    expect(mocks.axiosPost).toHaveBeenNthCalledWith(2, '/api/auth/password-reset/verify', {
      identifier: 'student@example.test',
      otp: '87654321',
    })
  })

  it('verifies a System Administrator and completes a password reset', async () => {
    const user = userEvent.setup()
    const newPassword = 'New-admin-password8!'
    mocks.axiosPost
      .mockResolvedValueOnce({
        data: {
          message: 'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.',
        },
      })
      .mockResolvedValueOnce({ data: { resetToken: 'short-lived-reset-token' } })
      .mockResolvedValueOnce({ data: { message: 'System Administrator password reset successfully.' } })
    render(<LoginPage onBack={() => {}} onLogin={async () => ({})} />)

    await user.type(screen.getByLabelText(/Email, Username, or School ID/), 'admin@example.test')
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await user.click(screen.getByRole('button', { name: 'Send verification code' }))
    await user.type(screen.getByLabelText('8-digit verification code'), '12345678')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))

    expect(await screen.findByRole('heading', { name: 'Set a New Password' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reset password' }).disabled).toBe(true)
    await user.type(screen.getByLabelText('New password'), newPassword)
    await user.type(screen.getByLabelText('Confirm new password'), 'different-password')
    expect(screen.getByRole('button', { name: 'Reset password' }).disabled).toBe(true)
    await user.clear(screen.getByLabelText('Confirm new password'))
    await user.type(screen.getByLabelText('Confirm new password'), newPassword)
    expect(screen.getByRole('button', { name: 'Reset password' }).disabled).toBe(false)
    await user.click(screen.getByLabelText('Show new password'))
    expect(screen.getByLabelText('New password').type).toBe('text')
    await user.click(screen.getByLabelText('Hide new password'))
    await user.click(screen.getByRole('button', { name: 'Reset password' }))

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'System Administrator password reset successfully.',
    ))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByLabelText(/Email, Username, or School ID/).value).toBe('admin@example.test')
    expect(screen.getByLabelText(/Password/).value).toBe('')
    expect(mocks.axiosPost).toHaveBeenNthCalledWith(1, '/api/auth/password-reset/request', {
      identifier: 'admin@example.test',
    })
    expect(mocks.axiosPost).toHaveBeenNthCalledWith(2, '/api/auth/password-reset/verify', {
      identifier: 'admin@example.test',
      otp: '12345678',
    })
    expect(mocks.axiosPost).toHaveBeenNthCalledWith(3, '/api/auth/password-reset/complete', {
      resetToken: 'short-lived-reset-token',
      password: newPassword,
      confirmPassword: newPassword,
    })
  })

  it('rejects mismatched passwords without sending the reset request', async () => {
    const user = userEvent.setup()
    mocks.axiosPost
      .mockResolvedValueOnce({ data: { message: 'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.' } })
      .mockResolvedValueOnce({ data: { resetToken: 'short-lived-reset-token' } })
    render(<LoginPage onBack={() => {}} onLogin={async () => ({})} />)

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await user.type(screen.getByLabelText('System Admin Email, Username, or School ID'), 'admin@example.test')
    await user.click(screen.getByRole('button', { name: 'Send verification code' }))
    await user.type(screen.getByLabelText('8-digit verification code'), '12345678')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))
    await screen.findByRole('heading', { name: 'Set a New Password' })
    await user.type(screen.getByLabelText('New password'), 'New-admin-password8!')
    await user.type(screen.getByLabelText('Confirm new password'), 'different-password')

    expect(screen.getByText('Passwords do not match.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reset password' }).disabled).toBe(true)
    expect(mocks.axiosPost).toHaveBeenCalledTimes(2)
  })
})
