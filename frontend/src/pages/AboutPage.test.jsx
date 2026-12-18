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
    school_name: 'ENESSE',
    school_name_am: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
    overview: 'A public secondary school serving students in the Amhara Region.',
    overview_am: 'በአማራ ክልል የሚገኝ የሁለተኛ ደረጃ ትምህርት ቤት።',
    history: 'The school was established by the regional education bureau.',
    history_am: 'ትምህርት ቤቱ በክልሉ ትምህርት ቢሮ ተቋቋመ።',
    mission: 'Provide inclusive and quality secondary education.',
    mission_am: 'ሁሉን አቀፍና ጥራት ያለው የሁለተኛ ደረጃ ትምህርት መስጠት።',
    vision: 'Support student achievement and lifelong learning.',
    vision_am: 'የተማሪዎችን ስኬትና የሕይወት ዘመን ትምህርትን መደገፍ።',
    core_values: 'Accuracy; Accessibility; Accountability; Student success',
    core_values_am: 'ትክክለኛነት; ተደራሽነት; ተጠያቂነት; የተማሪ ስኬት',
  },
  regionalMetadata: {
    organizationName: 'Amhara Region Secondary Schools',
    organizationNameAm: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤቶች',
    systemName: 'Amhara Region SIMS',
    systemNameAm: 'የአማራ ክልል የተማሪ መረጃ ስርዓት',
    region: 'Amhara Region',
    regionAm: 'አማራ ክልል',
    scope: 'All Participating Secondary Schools',
    scopeAm: 'በአማራ ክልል የሚገኙ ሁሉም የሁለተኛ ደረጃ ትምህርት ቤቶች',
    academicContext: '2019 E.C.',
    academicContextAm: '2019 ዓ.ም.',
  },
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

  it('renders institution details and live counts without photographs or staff details', async () => {
    const { container } = render(<AboutPage />)

    expect(await screen.findByText('A public secondary school serving students in the Amhara Region.')).toBeTruthy()
    expect(screen.getByText('System & Regional Overview')).toBeTruthy()
    expect(screen.getByText('Provide inclusive and quality secondary education.')).toBeTruthy()
    expect(screen.getByText('The school was established by the regional education bureau.')).toBeTruthy()
    expect(screen.getByText('Accuracy')).toBeTruthy()
    expect(screen.getByText('27')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('Institution at a glance')).toBeTruthy()
    expect(screen.getByText('Amhara Region SIMS')).toBeTruthy()
    expect(screen.getByText('All Participating Secondary Schools')).toBeTruthy()
    expect(screen.queryByText('ENESSE')).toBeNull()
    const hero = container.querySelector('header')
    expect(hero.className).toContain('from-[#0f2a5e]')
    expect(hero.className).toContain('min-h-[150px] md:min-h-[180px]')
    expect(hero.className).not.toContain('h-[450px]')
    expect(hero.querySelector('.max-w-7xl').className).toContain('px-4')
    expect(hero.querySelector('.max-w-7xl').className).toContain('sm:px-6')
    expect(hero.querySelector('.max-w-7xl').className).toContain('lg:px-8')
    expect(screen.getByRole('heading', { name: 'About the Regional System' })).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.queryByText('Abebe Kebede')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Administration & leadership' })).toBeNull()
    expect(mocks.get).toHaveBeenCalledWith('/api/public/about')
  })

  it('uses loading skeletons without showing empty-field copy during the request', () => {
    mocks.get.mockReturnValue(new Promise(() => {}))
    render(<AboutPage />)

    expect(screen.getAllByLabelText('Loading school information').length).toBeGreaterThan(0)
    expect(screen.queryByText('This information has not been configured yet.')).toBeNull()
    expect(screen.queryByText('The {field} section is being updated.')).toBeNull()
  })

  it('shows a subtle retry notice on API failure and field-specific empty states', async () => {
    const user = userEvent.setup()
    mocks.get
      .mockRejectedValueOnce(new Error('API unavailable'))
      .mockResolvedValueOnce({
        data: {
          ...aboutResponse,
          school: {},
          regionalMetadata: aboutResponse.regionalMetadata,
          statistics: { registeredStudents: 0, activeSchools: 0, activeStaff: 0, systemRoles: 0 },
        },
      })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<AboutPage />)

    expect(await screen.findByText('About information is temporarily unavailable.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findAllByText('The {field} section is being updated.')).toHaveLength(5)
    expect(screen.queryByText('No school photographs are available yet.')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Administration & leadership' })).toBeNull()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it('uses the Amharic regional network branding when Amharic is selected', async () => {
    mocks.language = 'am'
    render(<AboutPage />)

    expect(await screen.findByText('አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤቶች')).toBeTruthy()
    expect(screen.getByText('የአማራ ክልል የተማሪ መረጃ ስርዓት')).toBeTruthy()
    expect(screen.getByText('በአማራ ክልል የሚገኙ ሁሉም የሁለተኛ ደረጃ ትምህርት ቤቶች')).toBeTruthy()
    expect(screen.getByText('በአማራ ክልል የሚገኝ የሁለተኛ ደረጃ ትምህርት ቤት።')).toBeTruthy()
    expect(screen.getByText('ትምህርት ቤቱ በክልሉ ትምህርት ቢሮ ተቋቋመ።')).toBeTruthy()
    expect(screen.getByText('ሁሉን አቀፍና ጥራት ያለው የሁለተኛ ደረጃ ትምህርት መስጠት።')).toBeTruthy()
    expect(screen.getByText('የተማሪዎችን ስኬትና የሕይወት ዘመን ትምህርትን መደገፍ።')).toBeTruthy()
    expect(screen.getByText('ትክክለኛነት')).toBeTruthy()
  })
})
