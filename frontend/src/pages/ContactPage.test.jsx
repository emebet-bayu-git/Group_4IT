// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nProvider } from '../i18n/I18nContext.jsx'

const mocks = vi.hoisted(() => ({
  profile: { current: {} },
  toastSuccess: vi.fn(),
}))

vi.mock('react-hot-toast', () => ({ toast: { success: mocks.toastSuccess } }))
vi.mock('../components/SchoolIdentity.jsx', () => ({
  useSchoolProfile: () => mocks.profile.current,
}))

import ContactPage from './ContactPage.jsx'

function renderContactPage() {
  return render(<I18nProvider><ContactPage /></I18nProvider>)
}

describe('ContactPage', () => {
  beforeEach(() => {
    mocks.profile.current = {}
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it('ends after the contact form without rendering the campus section', () => {
    renderContactPage()

    expect(screen.getByRole('heading', { name: 'Contact Us' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Send us a message' })).toBeTruthy()
    expect(screen.queryByText('Find us')).toBeNull()
    expect(screen.queryByText('Amhara Region Campus')).toBeNull()
    expect(screen.queryByText('Campus location not configured')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Get Directions' })).toBeNull()
  })

  it('keeps form validation and successful submission working', async () => {
    const user = userEvent.setup()
    renderContactPage()

    await user.click(screen.getByRole('button', { name: 'Send Message' }))
    expect(screen.getByText('Enter your full name.')).toBeTruthy()
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(screen.getByText('Enter a subject.')).toBeTruthy()
    expect(screen.getByText('Message must be at least 10 characters.')).toBeTruthy()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText(/Full Name/), 'Test Visitor')
    await user.type(screen.getByLabelText(/Email Address/), 'visitor@example.test')
    await user.type(screen.getByLabelText(/Subject/), 'Campus question')
    await user.type(screen.getByLabelText(/Message/), 'Please send me more information.')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    expect(mocks.toastSuccess).toHaveBeenCalledWith('Message sent successfully')
    expect(screen.getByLabelText(/Full Name/).value).toBe('')
    expect(screen.getByLabelText(/Email Address/).value).toBe('')
    expect(screen.getByLabelText(/Subject/).value).toBe('')
    expect(screen.getByLabelText(/Message/).value).toBe('')
  })
})
