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
    getHomeImages.mockResolvedValue({ data: dynamicHomeImages })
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
})
