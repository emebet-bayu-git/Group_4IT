// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import DashboardLayout, { getDashboardMenuItems } from './DashboardLayout.jsx'

vi.mock('axios', () => ({
  default: { get: vi.fn() },
}))

vi.mock('../contexts/AcademicContext.jsx', () => ({
  useAcademicContext: () => ({ period: null, loading: false, error: null }),
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ language: 'en', setLanguage: vi.fn(), t: (key) => key }),
}))

vi.mock('../pages/LoginPage.jsx', () => ({
  readSessionToken: () => '',
}))

vi.mock('./ProfileView.jsx', () => ({
  default: () => null,
}))

vi.mock('./SchoolIdentity.jsx', () => ({
  useSchoolProfile: () => ({ school_name: 'ENESSE' }),
}))

describe('DashboardLayout header', () => {
  afterEach(cleanup)

  it('exposes report generation, PDF export, and dispatch in the Supervisor workspace', () => {
    expect(getDashboardMenuItems('Supervisor').map(({ id }) => id)).toEqual([
      'overview',
      'total-reports',
      'generate-total-report',
      'report-pdf',
      'dispatch-reports',
    ])
  })

  it('uses the shared header style and keeps language and account menus readable', () => {
    render(
      <DashboardLayout user={{ role: 'Student', name: 'Test Student' }}>
        <div>Dashboard content</div>
      </DashboardLayout>,
    )

    const header = screen.getByRole('banner')
    expect(header.className).toContain('dashboard-topbar')
    expect(header.className).toContain('text-white')
    expect(header.className).not.toMatch(/bg-(emerald|green|slate|blue)-/)
    expect(screen.getByRole('button', { name: 'Notifications' }).className).toContain('dashboard-header-action')

    fireEvent.click(screen.getByRole('button', { name: 'Change language' }))
    expect(screen.getByRole('menu', { name: 'Language' }).className).toContain('bg-white')
    expect(screen.getByRole('button', { name: 'Change language' }).className).toContain('public-nav-language')

    fireEvent.click(screen.getByRole('button', { name: 'Open account menu' }))
    expect(screen.getByText('Test Student').closest('div').parentElement.className).toContain('bg-white')
  })
})
