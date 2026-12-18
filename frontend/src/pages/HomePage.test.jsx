// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import HomePage from './HomePage.jsx'
import HeroCarousel from '../components/HeroCarousel.jsx'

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
    vi.useRealTimers()
    vi.restoreAllMocks()
    globalThis.Image = originalImage
  })

  it('auto-advances, pauses on hover, and supports arrows and indicator dots', () => {
    vi.useFakeTimers()
    const { container } = render(<HeroCarousel slides={dynamicHomeImages} />)
    const carousel = container.firstChild
    const activeDot = (number) => screen.getAllByRole('button', { name: 'Go to slide {number}' })[number - 1]

    act(() => { vi.advanceTimersByTime(5000) })
    expect(activeDot(2).getAttribute('aria-current')).toBe('true')

    fireEvent.mouseEnter(carousel)
    act(() => { vi.advanceTimersByTime(10000) })
    expect(activeDot(2).getAttribute('aria-current')).toBe('true')

    fireEvent.click(activeDot(3))
    expect(activeDot(3).getAttribute('aria-current')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }))
    expect(activeDot(2).getAttribute('aria-current')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(activeDot(3).getAttribute('aria-current')).toBe('true')

    fireEvent.mouseLeave(carousel)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(activeDot(1).getAttribute('aria-current')).toBe('true')
  })

  it('resets the auto-advance interval after manual navigation', () => {
    vi.useFakeTimers()
    const { unmount } = render(<HeroCarousel slides={dynamicHomeImages} />)
    const activeDot = (number) => screen.getAllByRole('button', { name: 'Go to slide {number}' })[number - 1]

    act(() => { vi.advanceTimersByTime(4000) })
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(activeDot(2).getAttribute('aria-current')).toBe('true')

    act(() => { vi.advanceTimersByTime(4000) })
    expect(activeDot(2).getAttribute('aria-current')).toBe('true')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(activeDot(3).getAttribute('aria-current')).toBe('true')

    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not schedule auto-sliding or show navigation for a single image', () => {
    vi.useFakeTimers()
    const { unmount } = render(<HeroCarousel slides={dynamicHomeImages.slice(0, 1)} />)

    expect(vi.getTimerCount()).toBe(0)
    expect(screen.queryByRole('button', { name: 'Previous slide' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next slide' })).toBeNull()

    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the selected image valid when the fetched slide list changes', () => {
    const { rerender } = render(<HeroCarousel slides={dynamicHomeImages} />)

    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    rerender(<HeroCarousel slides={dynamicHomeImages.slice(0, 1)} />)

    expect(screen.getByAltText(dynamicHomeImages[0].title).classList.contains('opacity-100')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Next slide' })).toBeNull()
  })

  it('renders dynamic banner sources with crisp cover styling and no blur filter', async () => {
    render(<HomePage />)
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeTruthy()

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

  it('keeps the carousel unobstructed and places the bilingual title and actions below it', () => {
    const onNavigate = vi.fn()
    render(<HomePage onNavigate={onNavigate} />)

    const carousel = screen.getByRole('region', { name: 'Home image carousel' })
    const title = screen.getByRole('heading', {
      level: 1,
      name: 'Web-Based Student Information Management System for Secondary Schools in Amhara Region',
    })
    const titleSection = title.closest('header')

    expect(carousel.querySelector('h1')).toBeNull()
    expect(carousel.querySelector('.bg-gradient-to-r')).toBeNull()
    expect(carousel.textContent).not.toContain('Explore System')
    expect(carousel.textContent).not.toContain('Learn More')
    expect(carousel.nextElementSibling).toBe(titleSection)
    expect(titleSection.nextElementSibling).toBe(screen.getByLabelText('School statistics'))
    expect(screen.getByText('AMHARA REGION')).toBeTruthy()
    expect(screen.getByText('A centralized system for managing schools, students, teachers, results and academic records.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Explore System/ }))
    fireEvent.click(screen.getByRole('button', { name: /Learn More/ }))
    expect(onNavigate.mock.calls).toEqual([['login'], ['about']])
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
