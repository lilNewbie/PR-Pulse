// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { BottleneckResponse, DriftResponse, Me } from 'shared'
import OwnershipDrift, {
  NO_CODEOWNERS_MESSAGE,
  OwnershipDriftView,
  PICK_REPO_MESSAGE,
} from '../client/src/components/OwnershipDrift'
import Team from '../client/src/pages/Team'
import { useMe } from '../client/src/hooks/useMe'

vi.mock('../client/src/hooks/useMe', () => ({ useMe: vi.fn() }))

const DRIFT: DriftResponse = {
  repo: 'acme/api',
  codeownersPath: '.github/CODEOWNERS',
  rules: [
    { pattern: 'src/billing/', owner: 'sam', lastTouchAt: '2026-05-15T12:00:00.000Z', drifted: true },
    { pattern: 'docs/', owner: 'dana', lastTouchAt: null, drifted: true },
    { pattern: 'src/auth/', owner: 'lee', lastTouchAt: '2026-11-01T12:00:00.000Z', drifted: false },
  ],
  teamOwnersSkipped: ['@acme/payments'],
}

const BOTTLENECKS: BottleneckResponse = {
  reviewers: [],
  stalePrs: [],
  totals: { openPrs: 0, openRequests: 0, stalePrs: 0 },
}

function reply(status: number, body: unknown) {
  return { ok: status < 400, status, statusText: String(status), json: async () => body }
}

const fetchMock = vi.fn()

describe('US-30 Ownership drift section', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('US-30 AC1: shows drifted rules first with the owner and last date, and team owners skipped', () => {
    render(<OwnershipDriftView data={DRIFT} />)

    const rows = within(screen.getByRole('table', { name: 'Ownership drift' })).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['src/billing/', '@sam', new Date(DRIFT.rules[0].lastTouchAt!).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }), 'Drifted'],
      ['docs/', '@dana', 'Never', 'Drifted'],
      ['src/auth/', '@lee', new Date(DRIFT.rules[2].lastTouchAt!).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }), 'Current'],
    ])
    expect(screen.getByText(/2 of 3 ownership rules/)).toBeTruthy()
    expect(screen.getByText('Team owners not checked: @acme/payments')).toBeTruthy()
  })

  it('US-30 AC4: no CODEOWNERS file shows the message', () => {
    render(<OwnershipDriftView data={{ repo: 'acme/api', codeownersPath: null, rules: [], teamOwnersSkipped: [] }} />)

    expect(screen.getByText(NO_CODEOWNERS_MESSAGE)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('asks for a repository instead of calling the API when none is chosen', () => {
    render(<OwnershipDrift repoId={null} />)

    expect(screen.getByText(PICK_REPO_MESSAGE)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('US-30 AC5: a 502 shows the error inside the section only; the rest of the Team page still loads', async () => {
    const me: Me = { id: 1, login: 'lead-li', role: 'lead', repos: [{ id: 7, fullName: 'acme/api' }] }
    vi.mocked(useMe).mockReturnValue({ status: 'ok', me })
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/team/ownership-drift')) return reply(502, { error: "Couldn't reach GitHub, try again" })
      if (url.startsWith('/api/team/promotion-candidates')) return reply(200, [])
      if (url.startsWith('/api/team/forgotten')) {
        return reply(200, [{
          id: 41, repo: 'acme/api', number: 41, title: 'Add invoice export', url: 'https://github.com/acme/api/pull/41',
          authorLogin: 'pat', state: 'open', isDraft: false, linesChanged: 80,
          flags: { stale: false, inactiveHours: 30, conflict: 'no', behindBy: 0 },
          approvedAt: '2026-11-30T00:00:00.000Z', hoursSinceApproval: 30,
        }])
      }
      if (url.startsWith('/api/team/knowledge-silos')) {
        return reply(200, [{ area: 'src/billing', onlyContributor: 'sam', commits: 12, lastCommitAt: '2026-11-20T00:00:00.000Z' }])
      }
      return reply(200, BOTTLENECKS)
    })
    render(<MemoryRouter><Team /></MemoryRouter>)

    fireEvent.change(screen.getByLabelText('Repository'), { target: { value: '7' } })

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/team/ownership-drift?repoId=7', expect.anything()),
    )
    const section = screen.getByRole('region', { name: 'Ownership drift' })
    expect(await within(section).findByText("Couldn't reach GitHub, try again")).toBeTruthy()
    expect(await screen.findByText('No open review requests')).toBeTruthy()
    // US-28 section, mounted on the same page with the same repo picker, still loads.
    const silos = screen.getByRole('region', { name: 'Knowledge silo map' })
    expect(await within(silos).findByText('@sam')).toBeTruthy()
    expect(within(silos).getByText('src/billing')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledWith('/api/team/knowledge-silos?repoId=7', expect.anything())
    // US-27 team section, same page and picker, also still loads.
    const readyToMerge = screen.getByRole('region', { name: 'Ready to merge' })
    expect(await within(readyToMerge).findByRole('link', { name: 'Add invoice export' })).toBeTruthy()
    expect(within(readyToMerge).getByText('30h')).toBeTruthy()
  })
})
