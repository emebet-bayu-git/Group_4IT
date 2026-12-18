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
  useTranslation: () => ({
    t: (key) => mocks.language === 'am' && key === 'Amhara Region Secondary School'
      ? 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት'
      : key,
    language: mocks.language,
  }),
}))

const contactResponse = {
  schoolName: 'Bahir Dar Secondary School',
  schoolNameAm: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
  regionalOffice: {
    name: 'Amhara Region Education Bureau',
    address: 'Bahir Dar, Amhara Region, Ethiopia',
    phoneNumbers: ['+251 58 220 1234', '+251 58 220 5678'],
    emailAddresses: ['info@example.edu.et'],
    operatingHours: 'Monday–Friday, 8:30 AM–5:00 PM EAT',
  },
  technicalSupport: {
    phone: '+251 911 456 789',
    email: 'sims.helpdesk@example.gov.et',
    responseTime: 'Response within 24 hours',
  },
  collaboration: {
    name: 'Mekdela Amba University',
    subtitle: 'Collaboration & Bureau Office',
    address: 'Amhara Region Education Bureau',
    location: 'Bahir Dar, Ethiopia',
  },
  schools: [{ id: 2, name: 'Bahir Dar Secondary School', code: 'BD-02' }],
}

describe('ContactPage', () => {
  beforeEach(() => {
    mocks.language = 'en'
    mocks.get.mockReset().mockResolvedValue({ data: contactResponse })
    mocks.post.mockReset().mockResolvedValue({ data: { messageId: 42, ticketNumber: 'SIMS-000042', copySent: true } })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders regional office, support, and collaboration details without school-specific branding', async () => {
    const { container } = render(<ContactPage />)

    expect(screen.getByRole('heading', { name: 'Contact Us' })).toBeTruthy()
    expect(container.querySelector('header').className).toContain('from-[#0f2a5e]')
    expect(screen.getByRole('button', { name: 'Send Message' }).className).toContain('bg-blue-700')
    expect(container.querySelector('img')).toBeNull()
    expect(await screen.findByRole('heading', { name: 'Amhara Region Education Bureau' })).toBeTruthy()
    expect(screen.getByText('Bahir Dar, Amhara Region, Ethiopia')).toBeTruthy()
    expect(screen.getByRole('link', { name: '+251 58 220 1234' }).getAttribute('href')).toBe('tel:+251582201234')
    expect(screen.getByRole('link', { name: 'info@example.edu.et' }).getAttribute('href')).toBe('mailto:info@example.edu.et')
    expect(screen.getByText('Response within 24 hours')).toBeTruthy()
    expect(screen.getByText('Mekdela Amba University')).toBeTruthy()
    expect(screen.getByLabelText(/School \/ Institution/).querySelectorAll('option')).toHaveLength(3)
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
    expect(screen.getByText('Select a valid role.')).toBeTruthy()
    expect(screen.getByText('Select a school or regional bureau.')).toBeTruthy()
    expect(screen.getByText('Enter a subject (3–150 characters).')).toBeTruthy()
    expect(screen.getByText('Enter a message (10–5000 characters).')).toBeTruthy()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText(/Full Name/), 'Alemu Kebede')
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.selectOptions(screen.getByLabelText(/Select Role/), 'Teacher')
    await user.selectOptions(screen.getByLabelText(/School \/ Institution/), '2')
    await user.type(screen.getByLabelText(/Subject/), 'School information')
    await user.type(screen.getByLabelText(/Message \*/), 'Please send me the school contact details.')
    await user.clear(screen.getByLabelText(/Email Address/))
    await user.type(screen.getByLabelText(/Email Address/), 'not-an-email')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText(/Email Address/))
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.type(screen.getByLabelText(/Phone Number/), '+251 911 123456')
    await user.click(screen.getByLabelText('Send a copy to my email'))
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/public/contact-messages', {
      fullName: 'Alemu Kebede',
      email: 'alemu@example.edu.et',
      phone: '+251 911 123456',
      role: 'Teacher',
      schoolNameOrId: '2',
      subject: 'School information',
      message: 'Please send me the school contact details.',
      sendCopy: true,
    }))
    expect(await screen.findByText('Your message was sent successfully.')).toBeTruthy()
    expect(screen.getByText('SIMS-000042')).toBeTruthy()
    expect(screen.queryByText('Your inquiry was submitted, but we could not send the email copy.')).toBeNull()
    expect(screen.getByLabelText(/Full Name/).value).toBe('')
  })

  it('discloses when the inquiry is saved but the requested email copy cannot be sent', async () => {
    const user = userEvent.setup()
    mocks.post.mockResolvedValue({
      data: { messageId: 43, ticketNumber: 'SIMS-000043', copySent: false },
    })
    render(<ContactPage />)

    await user.type(screen.getByLabelText(/Full Name/), 'Alemu Kebede')
    await user.type(screen.getByLabelText(/Email Address/), 'alemu@example.edu.et')
    await user.selectOptions(screen.getByLabelText(/Select Role/), 'Parent')
    await user.selectOptions(screen.getByLabelText(/School \/ Institution/), 'other')
    await user.type(screen.getByLabelText(/Subject/), 'School information')
    await user.type(screen.getByLabelText(/Message \*/), 'Please send me the school contact details.')
    await user.click(screen.getByLabelText('Send a copy to my email'))
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    expect(await screen.findByText('Your message was sent successfully.')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('could not send the email copy')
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
    await user.type(screen.getByLabelText(/Message \*/), 'Please send me the school contact details.')
    await user.selectOptions(screen.getByLabelText(/Select Role/), 'Parent')
    await user.selectOptions(screen.getByLabelText(/School \/ Institution/), 'other')
    await user.click(screen.getByRole('button', { name: 'Send Message' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Your message could not be sent. Please try again.')
    expect(screen.getByLabelText(/Full Name/).value).toBe('Alemu Kebede')
    expect(screen.queryByText('Your message was sent successfully.')).toBeNull()
  })
})
