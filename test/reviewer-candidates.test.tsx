// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { PrSummary, ReviewerCandidate } from 'shared'
import ReviewerCandidates from '../client/src/components/ReviewerCandidates'
import MyPRs from '../client/src/pages/MyPRs'

function reply(status: number, body: unknown) {
  return { ok: status < 400, status, statusText: String(status), json: async () => body }
}

const fetchMock = vi.fn()

function candidate(login: string, over: Partial<ReviewerCandidate> = {}): ReviewerCandidate {
  return {
    login,
    filesWon: 1,
    reasons: [{ path: `src/${login}.ts`, lastCommitAt: '2026-11-30T10:00:00Z' }],
    openRequests: 0,
    busy: false,
    alreadyRequested: false,
    ...over,
  }
}

function pr(id: number): PrSummary {
  return {
    id,
    repo: 'acme/api',
    number: id,
    title: `PR ${id}`,
    url: `https://github.com/acme/api/pull/${id}`,
    authorLogin: 'me',
    state: 'open',
    isDraft: false,
    linesChanged: 10,
    flags: { stale: false, inactiveHours: 1, conflict: 'no', behindBy: 0 },
  }
}

describe('US-26 ReviewerCandidates ("Who to ask")', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('US-26 AC1: shows each candidate with the files they know, their open review count and busy status', async () => {
    fetchMock.mockResolvedValue(
      reply(200, [
        candidate('alice', {
          filesWon: 4,
          reasons: [
            { path: 'src/auth/session.ts', lastCommitAt: '2026-11-30T10:00:00Z' },
            { path: 'src/auth/token.ts', lastCommitAt: '2026-11-29T10:00:00Z' },
          ],
          openRequests: 2,
        }),
        candidate('bob', { openRequests: 1, busy: true }),
      ]),
    )
    render(<ReviewerCandidates prId={42} />)

    expect(await screen.findByText('Who to ask')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledWith('/api/my-prs/42/reviewer-candidates', expect.anything())

    const alice = screen.getByTestId('candidate-alice')
    expect(within(alice).getByText('@alice')).toBeTruthy()
    expect(within(alice).getByText('src/auth/session.ts')).toBeTruthy()
    expect(within(alice).getByText('src/auth/token.ts')).toBeTruthy()
    expect(alice.textContent).toContain('knows 4 files')
    expect(alice.textContent).toContain('2 open reviews')
    expect(within(alice).queryByText('Busy')).toBeNull()

    const bob = screen.getByTestId('candidate-bob')
    expect(bob.textContent).toContain('knows 1 file')
    expect(bob.textContent).toContain('1 open review')
    expect(within(bob).getByText('Busy')).toBeTruthy()
  })

  it('US-26 AC2: a candidate already requested on this PR is marked "Already requested"', async () => {
    fetchMock.mockResolvedValue(reply(200, [candidate('alice', { alreadyRequested: true }), candidate('bob')]))
    render(<ReviewerCandidates prId={42} />)

    const alice = await screen.findByTestId('candidate-alice')
    expect(within(alice).getByText('Already requested')).toBeTruthy()
    expect(within(screen.getByTestId('candidate-bob')).queryByText('Already requested')).toBeNull()
  })

  it('US-26 AC3: nobody eligible: shows "No suggested reviewer"', async () => {
    fetchMock.mockResolvedValue(reply(200, []))
    render(<ReviewerCandidates prId={42} />)
    expect(await screen.findByText('No suggested reviewer')).toBeTruthy()
  })

  it('a failed request shows nothing rather than a wrong answer', async () => {
    fetchMock.mockResolvedValue(reply(500, { error: 'boom' }))
    const { container } = render(<ReviewerCandidates prId={42} />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.textContent).toBe('')
  })

  it('My PRs shows "Who to ask" for each of my PRs', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/my-prs') return reply(200, { items: [pr(1), pr(2)] })
      if (url === '/api/my-prs/waiting') return reply(200, [])
      if (url === '/api/my-prs/1/reviewer-candidates') return reply(200, [candidate('alice')])
      if (url === '/api/my-prs/2/reviewer-candidates') return reply(200, [])
      return reply(404, { error: 'not mocked' })
    })
    render(
      <MemoryRouter>
        <MyPRs />
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('candidate-alice')).toBeTruthy()
    expect(await screen.findByText('No suggested reviewer')).toBeTruthy()
    expect(screen.getAllByText('Who to ask')).toHaveLength(2)
  })
})
