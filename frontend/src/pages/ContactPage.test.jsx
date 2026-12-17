// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ContactPage from './ContactPage.jsx'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  language: 'en',
}))

vi.mock('axios', () => ({
  default: { get: mocks.get, post: mocks.post },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: (key) => key, language: mocks.language }),
}))

const contactResponse = {
  schoolName: 'Bahir Dar Secondary School',
  schoolNameAm: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
  address: 'Main Road',
  location: 'Amhara, West Gojjam',
  phoneNumbers: ['+251 58 220 1234', '+251 58 220 5678'],
  emailAddresses: ['info@example.edu.et'],
  contactDetails: '',
  operatingHours: 'Monday–Friday, 8:30 AM–5:00 PM',
  images: [],
}

describe('ContactPage', () => {
  beforeEach(() => {
    mocks.language = 'en'
    mocks.get.mockReset().mockResolvedValue({ data: contactResponse })
    mocks.post.mockReset().mockResolvedValue({ data: { messageId: 42 } })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders real contact details and the shared institution branding', async () => {
    render(<ContactPage />)

    expect(screen.getByRole('heading', { name: 'Contact Us' })).toBeTruthy()
    expect(await screen.findByText('Bahir Dar Secondary School')).toBeTruthy()
    expect(screen.queryByText('No school photographs are available yet.')).toBeNull()
    expect(screen.getByText('Main Road')).toBeTruthy()
    expect(screen.getByText('Amhara, West Gojjam')).toBeTruthy()
    expect(screen.getByRole('link', { name: '+251 58 220 1234' }).getAttribute('href')).toBe('tel:+251582201234')
    expect(screen.getByRole('link', { name: 'info@example.edu.et' }).getAttribute('href')).toBe('mailto:info@example.edu.et')
    expect(screen.getByText('Monday–Friday, 8:30 AM–5:00 PM')).toBeTruthy()
    expect(screen.queryByText('ENESSE')).toBeNull()
  })

  it('uses the exact Amharic school name when Amharic is selected', async () => {
    mocks.language = 'am'
    render(<ContactPage />)

    expect(await screen.findByText('አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')).toBeTruthy()
  })

  it('validates required fields inline and submits a contact message', async () => {
    const user = userEvent.setup()
    render(<ContactPage />)

    await user.click(screen.getByRole('button', { name: 'Send Message' }))
    expect(screen.getByText('Enter your full name (2–120 characters).')).toBeTruthy()
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(screen.getByText('Enter a subject (3–150 characters).')).toBeTruthy()
    expect(screen.getByText('Enter a message (10–5000 characters).')).toBeTruthy()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText(/Full Name/), 'Alemu Kebede')
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.type(screen.getByLabelText(/Subject/), 'School information')
    await user.type(screen.getByLabelText(/Message/), 'Please send me the school contact details.')
    await user.clear(screen.getByLabelText(/Email Address/))
    await user.type(screen.getByLabelText(/Email Address/), 'not-an-email')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText(/Email Address/))
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/public/contact-messages', {
      fullName: 'Alemu Kebede',
      email: 'alemu@example.edu.et',
      subject: 'School information',
      message: 'Please send me the school contact details.',
    }))
    expect(await screen.findByText('Your message was sent successfully.')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByLabelText(/Full Name/).value).toBe('')
  })

  it('reports server submission errors without showing a success state', async () => {
    const user = userEvent.setup()
    mocks.post.mockRejectedValue({
      response: { data: { message: 'Your message could not be sent. Please try again.' } },
      message: 'Request failed',
    })
    render(<ContactPage />)

    await user.type(screen.getByLabelText(/Full Name/), 'Alemu Kebede')
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.type(screen.getByLabelText(/Subject/), 'School information')
    await user.type(screen.getByLabelText(/Message/), 'Please send me the school contact details.')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Your message could not be sent. Please try again.')
    expect(screen.queryByText('Your message was sent successfully.')).toBeNull()
  })
})
