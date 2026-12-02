// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import SizeNudge from '../client/src/components/SizeNudge'
import { LARGE_PR_LINES } from '../server/src/lib/constants'

const ctx = { largeThreshold: LARGE_PR_LINES, teamMedianLines: 140 }

describe('SizeNudge', () => {
  it('US-24: exactly at threshold shows no badge', () => {
    const { container } = render(<SizeNudge linesChanged={LARGE_PR_LINES} sizeContext={ctx} />)
    expect(container.firstChild).toBeNull()
  })

  it('US-24: above threshold shows badge with team median', () => {
    render(<SizeNudge linesChanged={812} sizeContext={ctx} />)
    expect(screen.getByText('Large PR: 812 lines · team median 140')).toBeTruthy()
  })

  it('US-24: above threshold with no median shows badge without median', () => {
    render(<SizeNudge linesChanged={812} sizeContext={{ largeThreshold: LARGE_PR_LINES, teamMedianLines: null }} />)
    expect(screen.getByText('Large PR: 812 lines')).toBeTruthy()
  })
})
