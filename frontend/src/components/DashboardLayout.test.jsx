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

  it('includes academic duties and Unit Leader assignments in the Vice Principal workspace', () => {
    expect(getDashboardMenuItems('Vice Principal', true).map(({ id, label }) => [id, label])).toEqual([
      ['overview', 'Academic Overview'],
      ['class-schedule-management', 'Class Schedule Management'],
      ['teacher-assignments', 'View Teacher Assignments'],
      ['subject-assignments', 'Subject Assignment'],
      ['unit-leader-assignments', 'Unit Leader Assignment'],
    ])
    expect(getDashboardMenuItems('Vice Principal').find((item) => item.id === 'unit-leader-assignments').icon).toBeTruthy()
  })

  it('keeps Unit Leader actions scoped and gives homeroom Teachers daily attendance only', () => {
    expect(getDashboardMenuItems('Unit Leader').map(({ id }) => id)).toContain('attendance')
    expect(getDashboardMenuItems('Unit Leader').map(({ id }) => id)).toContain('staff-attendance')
    expect(getDashboardMenuItems('Teacher').map(({ id }) => id)).not.toContain('attendance')
    expect(getDashboardMenuItems('Teacher', true).map(({ label }) => label)).toEqual([
      'Overview',
      'Class Schedule',
      'Marks Entry',
      'Student Roster',
      'Student Attendance',
      'Teacher Attendance',
      'Submitted Attendance Reports',
      'Section Results Review & Approval',
    ])
    expect(getDashboardMenuItems('Teacher', false, true).map(({ id }) => id)).toEqual([
      'overview',
      'schedule',
      'grade-entry',
      'roster',
      'section-results',
      'attendance',
    ])
    expect(getDashboardMenuItems('Registrar').map(({ id }) => id)).toEqual([
      'overview',
      'student-records',
      're-enrollment',
      'section-allocation',
      'transcripts',
      'transfer-results',
      'section-results',
      'year-card-search',
    ])
    expect(getDashboardMenuItems('Registrar').map(({ id }) => id)).not.toContain('attendance-reports')
    expect(getDashboardMenuItems('Registrar').map(({ label }) => label)).not.toContain('Unit Leader Assignment')
    expect(getDashboardMenuItems('Principal').map(({ id }) => id)).not.toContain('attendance-reports')
  })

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
    expect(screen.getAllByText('Test Student').some((element) => (
      element.closest('div').parentElement.className.includes('bg-white')
    ))).toBe(true)
  })

  it('shows the combined badge and all Unit Leader tasks from the active assignment flag', () => {
    render(
      <DashboardLayout
        user={{ role: 'Unit Leader', assignedRoles: ['Unit Leader', 'Teacher'], name: 'Test Teacher' }}
        hasActiveUnitLeaderAssignment
      >
        <div>Teacher workspace</div>
      </DashboardLayout>,
    )

    expect(screen.getAllByText('Teacher · Unit Leader')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Teacher Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Submitted Attendance Reports' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Section Results Review & Approval' })).toBeTruthy()
    expect(screen.queryByLabelText('Switch workspace role')).toBeNull()
  })

  it('shows homeroom and Unit Leader attendance together for an assigned Teacher', () => {
    render(
      <DashboardLayout
        user={{ role: 'Teacher', assignedRoles: ['Teacher', 'Unit Leader'], name: 'Kebede Alemu' }}
        hasActiveUnitLeaderAssignment
        isHomeroomTeacher
      >
        <div>Teacher workspace</div>
      </DashboardLayout>,
    )

    expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Teacher Attendance' })).toBeTruthy()
    expect(screen.getAllByText('Teacher · Unit Leader')).toHaveLength(2)
    expect(getDashboardMenuItems('Teacher', true, true)
      .filter(({ id }) => ['attendance', 'staff-attendance'].includes(id))
      .map(({ label }) => label)).toEqual(['Student Attendance', 'Teacher Attendance'])
  })

  it('renders unique sidebar routes and labels while retaining Unit Leader attendance items', () => {
    render(
      <DashboardLayout
        user={{ role: 'Teacher', assignedRoles: ['Teacher', 'Unit Leader'], name: 'Test Teacher' }}
        hasActiveUnitLeaderAssignment
      >
        <div>Teacher workspace</div>
      </DashboardLayout>,
    )

    const items = getDashboardMenuItems('Teacher', true, true)
    const routes = items.map(({ route, key, id }) => route ?? key ?? id)
    const labels = items.map(({ label }) => label)
    expect(new Set(routes).size).toBe(routes.length)
    expect(new Set(labels).size).toBe(labels.length)
    expect(items.filter(({ id }) => ['section-results', 'received-results'].includes(id))
      .map(({ id, label }) => [id, label])).toEqual([
      ['received-results', 'Section Results Review & Approval'],
    ])
    for (const label of [
      'Student Attendance',
      'Teacher Attendance',
      'Submitted Attendance Reports',
    ]) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1)
    }
    expect(screen.getAllByRole('button', { name: 'Section Results Review & Approval' })).toHaveLength(1)
  })

  it('does not show Unit Leader tasks based on role labels alone', () => {
    render(
      <DashboardLayout
        user={{ role: 'Unit Leader', assignedRoles: ['Unit Leader', 'Teacher'], name: 'Test Teacher' }}
      >
        <div>Teacher workspace</div>
      </DashboardLayout>,
    )

    expect(screen.queryByText('Teacher · Unit Leader')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Teacher Attendance' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Submitted Attendance Reports' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Section Results Review & Approval' })).toBeNull()
  })

  it('shows homeroom-scoped Student Attendance for both named teachers only', () => {
    for (const user of [
      { role: 'Teacher', assignedRoles: ['Teacher'], name: 'Getu Yibel' },
      { role: 'Unit Leader', assignedRoles: ['Unit Leader', 'Teacher'], name: 'Kebede Alemu' },
    ]) {
      render(
        <DashboardLayout user={user} isHomeroomTeacher>
          <div>Teacher workspace</div>
        </DashboardLayout>,
      )

      expect(screen.getByRole('button', { name: 'Student Attendance' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Teacher Attendance' })).toBeNull()
      cleanup()
    }
  })
})
