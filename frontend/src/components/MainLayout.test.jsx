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
  useSchoolProfile: () => ({ school_name: 'ENESSE' }),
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
    const serviceLink = await screen.findByRole('menuitem', { name: /Student registration from database/ })
    expect(serviceLink.className).toContain('border-b')
    expect(serviceLink.className).toContain('justify-between')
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

  it('uses the same cyan public header and footer across all public pages', async () => {
    get.mockImplementation((path) => {
      if (path === '/api/public/services') return Promise.resolve({ data: { services: [] } })
      return Promise.resolve({ data: {} })
    })
    let navigationClass
    let footerClass
    for (const page of ['home', 'about', 'services', 'support', 'contact', 'login']) {
      render(<MainLayout currentPage={page} onNavigate={vi.fn()}><div>{page} page</div></MainLayout>)
      const navigation = document.querySelector('nav[aria-label="Main navigation"]')
      const footer = document.querySelector('.app-footer')
      expect(navigation.className).toContain('bg-[var(--sims-brand-cyan)]')
      expect(navigation.className).toContain('public-navigation')
      expect(footer.className).toContain('bg-[var(--sims-brand-cyan)]')
      expect(navigation.className).not.toMatch(/emerald|#0f2a5e/)
      expect(footer.className).not.toMatch(/emerald|#0f2a5e/)
      if (navigationClass) expect(navigation.className).toBe(navigationClass)
      else navigationClass = navigation.className
      if (footerClass) expect(footer.className).toBe(footerClass)
      else footerClass = footer.className
      expect(screen.queryByText('ENESSE')).toBeNull()
      cleanup()
    }
  })
})
