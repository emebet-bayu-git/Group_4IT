// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import MainLayout from './MainLayout.jsx'

const { get } = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('axios', () => ({
  default: { get },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ language: 'en', t: (key) => key }),
}))

vi.mock('./SchoolIdentity.jsx', () => ({
  useSchoolProfile: () => ({ school_name: 'Amhara Region Secondary School' }),
}))

const service = {
  id: 4,
  slug: 'student-registration',
  titleEn: 'Student registration from database',
  titleAm: 'የተማሪ ምዝገባ',
  summaryEn: 'Database-backed service summary.',
  summaryAm: 'የአገልግሎቱ መግለጫ።',
  categoryEn: 'Student records',
  categoryAm: 'የተማሪ መዝገቦች',
  allowedRoles: ['Registrar'],
}

describe('MainLayout services dropdown', () => {
  afterEach(() => {
    cleanup()
    get.mockReset()
  })

  it('loads service choices from the API, navigates to a selected service, and closes on Escape', async () => {
    get.mockImplementation((path) => {
      if (path === '/api/public/services') return Promise.resolve({ data: { services: [service] } })
      return Promise.resolve({ data: {} })
    })
    const onNavigate = vi.fn()
    render(<MainLayout onNavigate={onNavigate}><div>Page content</div></MainLayout>)

    fireEvent.click(screen.getAllByRole('button', { name: 'Services' })[0])
    expect(await screen.findByText('Student registration from database')).toBeTruthy()
    expect(screen.queryByText('Database-backed service summary.')).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /Student registration from database/ }))
    expect(onNavigate).toHaveBeenCalledWith('services', 'student-registration')

    fireEvent.click(screen.getAllByRole('button', { name: 'Services' })[0])
    expect(await screen.findByText('Student registration from database')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('Student registration from database')).toBeNull()
    })
  })

  it('closes the services dropdown when clicking outside it', async () => {
    get.mockImplementation((path) => {
      if (path === '/api/public/services') return Promise.resolve({ data: { services: [service] } })
      return Promise.resolve({ data: {} })
    })
    render(<MainLayout onNavigate={vi.fn()}><div>Page content</div></MainLayout>)

    fireEvent.click(screen.getAllByRole('button', { name: 'Services' })[0])
    expect(await screen.findByText('Student registration from database')).toBeTruthy()
    fireEvent.pointerDown(screen.getByText('Page content'))
    await waitFor(() => {
      expect(screen.queryByText('Student registration from database')).toBeNull()
    })
  })
})
