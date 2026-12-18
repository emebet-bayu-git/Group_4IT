// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ServicesPage from './ServicesPage.jsx'

const { getPublicServices } = vi.hoisted(() => ({
  getPublicServices: vi.fn(),
}))

vi.mock('axios', () => ({
  default: { get: getPublicServices },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ language: 'en', t: (key) => key }),
}))

const catalog = {
  services: [
    {
      id: 12,
      slug: 'attendance-management',
      titleEn: 'Attendance from MySQL',
      titleAm: 'ከዳታቤዝ የመገኘት አገልግሎት',
      summaryEn: 'Live attendance description.',
      summaryAm: 'የመገኘት መግለጫ።',
      category: 'attendance',
      categoryEn: 'Attendance',
      categoryAm: 'መገኘት',
      allowedRoles: ['Teacher'],
      detailsEn: ['Record class attendance.'],
      detailsAm: ['የክፍል መገኘትን ይመዝግቡ።'],
    },
    {
      id: 18,
      slug: 'academic-results',
      titleEn: 'Results review from MySQL',
      titleAm: 'ከዳታቤዝ የውጤት ግምገማ',
      summaryEn: 'Review submitted academic results.',
      summaryAm: 'የቀረቡ የትምህርት ውጤቶችን ይገምግሙ።',
      category: 'academic-results',
      categoryEn: 'Academic results',
      categoryAm: 'የትምህርት ውጤቶች',
      allowedRoles: ['Registrar'],
      detailsEn: ['Review approved results.'],
      detailsAm: ['የጸደቁ ውጤቶችን ይገምግሙ።'],
    },
  ],
  categories: [
    { slug: 'attendance', titleEn: 'Attendance', titleAm: 'መገኘት' },
    { slug: 'academic-results', titleEn: 'Academic results', titleAm: 'የትምህርት ውጤቶች' },
  ],
  roles: ['Teacher', 'Registrar'],
}

describe('ServicesPage', () => {
  afterEach(() => {
    cleanup()
    getPublicServices.mockReset()
    window.history.replaceState({}, '', '/services')
  })

  it('renders database services, categories, and roles and applies database filters', async () => {
    getPublicServices.mockResolvedValue({ data: catalog })
    const onNavigate = vi.fn()
    render(<ServicesPage onNavigate={onNavigate} />)

    expect(await screen.findByText('Attendance from MySQL')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Attendance' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Registrar' })).toBeTruthy()

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter services by role' }), {
      target: { value: 'Teacher' },
    })
    await waitFor(() => {
      expect(getPublicServices).toHaveBeenLastCalledWith('/api/public/services', {
        params: { role: 'Teacher' },
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Attendance' }))
    await waitFor(() => {
      expect(getPublicServices).toHaveBeenLastCalledWith('/api/public/services', {
        params: { role: 'Teacher', category: 'attendance' },
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Attendance from MySQL/ }))
    expect(await screen.findByText('Record class attendance.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Attendance from MySQL' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Service functions & capabilities' })).toBeTruthy()
    expect(screen.getByLabelText('Change service')).toBeTruthy()
    expect(screen.queryByRole('searchbox', { name: 'Search services' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Results review from MySQL/ })).toBeNull()
    expect(screen.getByText('Teacher')).toBeTruthy()
    expect(window.location.search).toContain('service=attendance-management')
    fireEvent.change(screen.getByLabelText('Change service'), {
      target: { value: 'academic-results' },
    })
    expect(await screen.findByRole('heading', { name: 'Results review from MySQL' })).toBeTruthy()
    expect(screen.getByText('Review approved results.')).toBeTruthy()
    expect(window.location.search).toContain('service=academic-results')
    fireEvent.click(screen.getByRole('button', { name: 'Show all services' }))
    expect(window.location.search).toBe('')
    expect(await screen.findByRole('button', { name: /Results review from MySQL/ })).toBeTruthy()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('shows an explicit empty state when the database has no active services', async () => {
    getPublicServices.mockResolvedValue({
      data: { services: [], categories: [], roles: [] },
    })
    render(<ServicesPage onNavigate={vi.fn()} />)

    expect(await screen.findByText('No active services are available yet.')).toBeTruthy()
    expect(screen.queryByText('Attendance from MySQL')).toBeNull()
  })
})
