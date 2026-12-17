// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import HomePage from './HomePage.jsx'

const { getHomeImages, translate } = vi.hoisted(() => ({
  getHomeImages: vi.fn(),
  translate: (key) => key,
}))

vi.mock('axios', () => ({
  default: { get: getHomeImages },
}))

vi.mock('../i18n/I18nContext.jsx', () => ({
  useTranslation: () => ({ t: translate }),
}))

const dynamicHomeImages = [
  {
    id: 21,
    imageUrl: '/uploads/gallery/morning-assembly-original.jpg',
    title: 'Morning Assembly & Homeroom',
    description: 'Students gather for morning assembly.',
  },
  {
    id: 22,
    imageUrl: '/uploads/gallery/secondary-student-life-original.jpg',
    title: 'Secondary School Student Life',
    description: 'Students take part in school activities.',
  },
  {
    id: 23,
    imageUrl: '/uploads/gallery/flag-raising-original.jpg',
    title: 'Grade 9–12 Flag Raising Ceremony',
    description: 'Students gather for the flag ceremony.',
  },
]

const bundledHomeImages = [
  {
    title: 'Amhara Region School Assembly',
    imageUrl: '/school-images/Amhara%20Region%20School%20Assembly.png',
  },
  {
    title: 'Secondary School Student Life',
    imageUrl: '/school-images/secondary-school-student-life.png',
  },
  {
    title: 'Grade 9–12 Flag Raising Ceremony',
    imageUrl: '/school-images/grade-9-12-flag-raising-ceremony.png',
  },
]

describe('HomePage carousel images', () => {
  const originalImage = globalThis.Image

  beforeEach(() => {
    getHomeImages.mockReset()
    getHomeImages.mockImplementation((path) => {
      if (path === '/api/home-images') return Promise.resolve({ data: dynamicHomeImages })
      if (path === '/api/home-stats') {
        return Promise.resolve({
          data: {
            activeStudents: 1450,
            activeSchools: 75,
            approvedResultsPassRate: 98,
            systemRoles: 9,
          },
        })
      }
      if (path === '/api/announcements') return Promise.resolve({ data: [] })
      return Promise.reject(new Error(`Unexpected request: ${path}`))
    })
    globalThis.Image = class {
      set src(value) {
        this._src = value
        queueMicrotask(() => this.onload?.())
      }

      get src() {
        return this._src
      }
    }
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    globalThis.Image = originalImage
  })

  it('renders dynamic banner sources with crisp cover styling and no blur filter', async () => {
    render(<HomePage />)

    for (const slide of dynamicHomeImages) {
      await waitFor(() => {
        expect(screen.getByAltText(slide.title).getAttribute('src')).toBe(slide.imageUrl)
      })
      const image = screen.getByAltText(slide.title)
      expect(image.classList.contains('object-cover')).toBe(true)
      expect(image.classList.contains('object-center')).toBe(true)
      expect(image.style.imageRendering).toBe('auto')
      expect(image.style.filter).toBe('')
      expect(image.className).not.toMatch(/\bblur(?:-[^\s]+)?\b/)
    }

    await waitFor(() => {
      expect(screen.queryByLabelText('Loading school image')).toBeNull()
    })
  })

  it('uses the new high-resolution bundled photos when no featured images are configured', async () => {
    getHomeImages.mockResolvedValue({ data: [] })
    render(<HomePage />)

    for (const slide of bundledHomeImages) {
      await waitFor(() => {
        expect(screen.getByAltText(slide.title).getAttribute('src')).toBe(slide.imageUrl)
      })
      const image = screen.getByAltText(slide.title)
      expect(image.classList.contains('object-cover')).toBe(true)
      expect(image.classList.contains('object-center')).toBe(true)
      expect(image.style.imageRendering).toBe('auto')
      expect(image.getAttribute('src')).not.toMatch(/(?:flag-raising|morning-assembly|campus-life)\.png$/)
    }
  })

  it('uses a new bundled photo if a dynamic image cannot load', async () => {
    render(<HomePage />)
    const image = await screen.findByAltText(dynamicHomeImages[0].title)

    await waitFor(() => {
      expect(image.getAttribute('src')).toBe(dynamicHomeImages[0].imageUrl)
    })
    fireEvent.error(image)

    expect(image.getAttribute('src')).toBe(bundledHomeImages[0].imageUrl)
  })

  it('renders statistics and recent announcements returned by the public API', async () => {
    getHomeImages.mockImplementation((path) => {
      if (path === '/api/home-stats') {
        return Promise.resolve({
          data: {
            activeStudents: 27,
            activeSchools: 3,
            approvedResultsPassRate: 84.5,
            systemRoles: 9,
          },
        })
      }
      if (path === '/api/announcements') {
        return Promise.resolve({
          data: [{
            id: 8,
            title: 'Updated academic calendar',
            description: 'The current calendar is available.',
            eventDate: '2026-12-20T00:00:00.000Z',
          }],
        })
      }
      return Promise.resolve({ data: [] })
    })
    const onNavigate = vi.fn()
    render(<HomePage onNavigate={onNavigate} />)

    expect(await screen.findByText('Updated academic calendar')).toBeTruthy()
    expect(screen.getByText('27')).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.getByText('84.5%')).toBeTruthy()
    expect(screen.getByText('9')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Updated academic calendar/ }))
    expect(onNavigate).toHaveBeenCalledWith('announcement', 8)
  })

  it('shows an unavailable state instead of static statistics or announcements on API failure', async () => {
    getHomeImages.mockImplementation((path) => {
      if (path === '/api/home-images') return Promise.resolve({ data: [] })
      return Promise.reject(new Error('API unavailable'))
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<HomePage />)

    expect(await screen.findByText('Live statistics are temporarily unavailable.')).toBeTruthy()
    expect(screen.getByText('Announcements are temporarily unavailable.')).toBeTruthy()
    expect(screen.queryByText('1,450+')).toBeNull()
    consoleError.mockRestore()
  })
})
