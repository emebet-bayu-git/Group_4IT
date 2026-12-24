// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ResilientImage from './ResilientImage.jsx'

describe('ResilientImage', () => {
  it('uses the supplied fallback after a load error and retries when the source changes', () => {
    const { rerender } = render(
      <ResilientImage
        src="/uploads/staff-avatars/missing.jpg"
        alt="Profile"
        fallback={<span>AB</span>}
      />,
    )

    fireEvent.error(screen.getByAltText('Profile'))
    expect(screen.getByText('AB')).toBeTruthy()

    rerender(
      <ResilientImage
        src="/uploads/staff-avatars/current.jpg"
        alt="Profile"
        fallback={<span>AB</span>}
      />,
    )
    expect(screen.getByAltText('Profile').getAttribute('src')).toBe('/uploads/staff-avatars/current.jpg')
  })
})
