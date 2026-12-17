// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AboutPage from './AboutPage.jsx'

const mocks = vi.hoisted(() => ({ get: vi.fn(), language: 'en' }))

vi.mock('axios', () => ({ default: { get: mocks.get } }))
vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: (key) => key, language: mocks.language }),
}))

const aboutResponse = {
  school: {
    school_name: 'Bahir Dar Secondary School',
    school_name_am: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
    overview: 'A public secondary school serving students in the Amhara Region.',
    history: 'The school was established by the regional education bureau.',
    mission: 'Provide inclusive and quality secondary education.',
    vision: 'Support student achievement and lifelong learning.',
    core_values: 'Integrity; Excellence; Service',
  },
  images: [],
  leadership: [{
    id: 8,
    name: 'Abebe Kebede',
    title: 'Principal',
    avatarPath: null,
  }],
  statistics: {
    registeredStudents: 27,
    activeSchools: 3,
    activeStaff: 12,
    systemRoles: 9,
  },
}

describe('AboutPage', () => {
  beforeEach(() => {
    mocks.language = 'en'
    mocks.get.mockReset().mockResolvedValue({ data: aboutResponse })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders configured school information, counts, and real leadership', async () => {
    render(<AboutPage />)

    expect(await screen.findByText('A public secondary school serving students in the Amhara Region.')).toBeTruthy()
    expect(screen.getByText('Provide inclusive and quality secondary education.')).toBeTruthy()
    expect(screen.getByText('The school was established by the regional education bureau.')).toBeTruthy()
    expect(screen.getByText('Integrity')).toBeTruthy()
    expect(screen.getByText('27')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('Abebe Kebede')).toBeTruthy()
    expect(screen.getByText('AK')).toBeTruthy()
    expect(screen.queryByText('Dr. Evelyn Hart')).toBeNull()
    expect(screen.queryByText('School photograph placeholder')).toBeNull()
    expect(mocks.get).toHaveBeenCalledWith('/api/public/about')
  })

  it('shows an empty state for unconfigured content and retries API failures', async () => {
    const user = userEvent.setup()
    mocks.get
      .mockRejectedValueOnce(new Error('API unavailable'))
      .mockResolvedValueOnce({
        data: {
          ...aboutResponse,
          school: { school_name: 'Bahir Dar Secondary School' },
          leadership: [],
          statistics: { registeredStudents: 0, activeSchools: 0, activeStaff: 0, systemRoles: 0 },
        },
      })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<AboutPage />)

    expect((await screen.findByRole('alert')).textContent).toContain('About information is temporarily unavailable.')
    expect(screen.queryByText('No school photographs are available yet.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findAllByText('This information has not been configured yet.')).toHaveLength(5)
    expect(await screen.findByText('No leadership information is available yet.')).toBeTruthy()
    expect(screen.queryByText('No school photographs are available yet.')).toBeNull()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it('uses the exact Amharic school name when Amharic is selected', async () => {
    mocks.language = 'am'
    render(<AboutPage />)

    expect(await screen.findByText('አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')).toBeTruthy()
  })
})
