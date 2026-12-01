// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Me, PracticeReview, PromotionCandidate, Role } from 'shared'
import PracticeReviews, {
  EMPTY_MESSAGE,
  PR_AUTHOR_ONLY_MESSAGE,
  PracticeReviewList,
  PracticeReviewsNavLink,
} from '../client/src/pages/PracticeReviews'
import { ReadyToPromote } from '../client/src/pages/Team'
import { useMe } from '../client/src/hooks/useMe'

vi.mock('../client/src/hooks/useMe', () => ({ useMe: vi.fn() }))

function signedInAs(role: Role) {
  const me: Me = { id: 1, login: `${role}-user`, role, repos: [{ id: 7, fullName: 'acme/api' }] }
  vi.mocked(useMe).mockReturnValue({ status: 'ok', me })
}

function reply(status: number, body: unknown) {
  return { ok: status < 400, status, statusText: String(status), json: async () => body }
}

const practice = (id: number, title: string, linesChanged: number, matchedPaths: string[]): PracticeReview => ({
  id,
  repo: 'acme/api',
  number: id,
  title,
  url: `https://github.com/acme/api/pull/${id}`,
  authorLogin: 'rev-ray',
  state: 'open',
  isDraft: false,
  linesChanged,
  flags: { stale: false, inactiveHours: 1, conflict: 'no', behindBy: 0 },
  matchedPaths,
})

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('US-29 Practice reviews page', () => {
  it('US-29 AC1: lists each PR with a GitHub link and the matched paths', () => {
    render(
      <PracticeReviewList
        items={[
          practice(11, 'Fix token refresh', 40, ['src/auth/session.ts', 'src/auth/token.ts']),
          practice(12, 'Rename helper', 120, ['src/auth/util.ts']),
        ]}
      />,
    )

    const rows = within(screen.getByRole('table', { name: 'Practice reviews' })).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['Fix token refresh↗', 'acme/api@rev-ray', '40', 'src/auth/session.tssrc/auth/token.ts'],
      ['Rename helper↗', 'acme/api@rev-ray', '120', 'src/auth/util.ts'],
    ])
    expect(screen.getByRole('link', { name: 'Fix token refresh' }).getAttribute('href')).toBe(
      'https://github.com/acme/api/pull/11',
    )
  })

  it('shows an empty state', () => {
    render(<PracticeReviewList items={[]} />)
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy()
  })

  it('US-29 AC3: a 403 shows the PR-Author-only message', async () => {
    signedInAs('reviewer')
    fetchMock.mockResolvedValue(reply(403, { error: PR_AUTHOR_ONLY_MESSAGE }))
    render(<MemoryRouter><PracticeReviews /></MemoryRouter>)

    expect(await screen.findByText(PR_AUTHOR_ONLY_MESSAGE)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('the nav shows "Practice reviews" to PR Authors only', () => {
    for (const role of ['reviewer', 'lead'] as const) {
      signedInAs(role)
      const { unmount } = render(<MemoryRouter><PracticeReviewsNavLink /></MemoryRouter>)
      expect(screen.queryByRole('link', { name: 'Practice reviews' })).toBeNull()
      unmount()
    }

    signedInAs('pr_author')
    render(<MemoryRouter><PracticeReviewsNavLink /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Practice reviews' }).getAttribute('href')).toBe('/practice-reviews')
  })
})

describe('US-29 Ready to promote section', () => {
  const pat: PromotionCandidate = { userId: 3, login: 'pat-author', reviewsInWindow: 3, ready: true }
  const quinn: PromotionCandidate = { userId: 4, login: 'quinn-author', reviewsInWindow: 2, ready: false }

  it('US-29 AC4 and AC5: marks 3 reviews "Ready to promote"; Promote calls the role endpoint, then refreshes', async () => {
    let promoted = false
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/members/3/role') {
        promoted = true
        return reply(200, { id: 3, login: 'pat-author', role: 'reviewer' })
      }
      return reply(200, promoted ? [quinn] : [pat, quinn])
    })
    render(<ReadyToPromote />)

    const table = await screen.findByRole('table', { name: 'Ready to promote' })
    const [patRow, quinnRow] = within(table).getAllByRole('row').slice(1)
    expect(within(patRow).getByText('Ready to promote')).toBeTruthy()
    expect(within(quinnRow).queryByText('Ready to promote')).toBeNull()
    expect(within(quinnRow).queryByRole('button')).toBeNull()
    expect(quinnRow.textContent).toContain('2')

    fireEvent.click(within(patRow).getByRole('button', { name: 'Promote to Reviewer' }))

    await waitFor(() => expect(screen.queryByText('pat-author')).toBeNull())
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/members/3/role',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ role: 'reviewer' }) }),
    )
    expect(screen.getByText('quinn-author')).toBeTruthy()
  })

  it('shows the error when the role change fails, and keeps the list', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/members/3/role' ? reply(409, { error: 'A team needs at least one Lead' }) : reply(200, [pat]),
    )
    render(<ReadyToPromote />)

    fireEvent.click(await screen.findByRole('button', { name: 'Promote to Reviewer' }))

    expect(await screen.findByText('A team needs at least one Lead')).toBeTruthy()
    expect(screen.getByText('pat-author')).toBeTruthy()
  })
})
