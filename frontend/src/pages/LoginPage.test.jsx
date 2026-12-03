// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LoginPage, { readSessionToken, storeSessionToken } from './LoginPage.jsx'

const { translate } = vi.hoisted(() => ({ translate: (key) => key }))

vi.mock('react-hot-toast', () => ({
  toast: { error: vi.fn() },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: translate }),
}))

describe('LoginPage session rejection', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
    sessionStorage.clear()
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
})
