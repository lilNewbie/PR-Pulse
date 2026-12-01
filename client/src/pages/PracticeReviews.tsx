// Owned by Kaushik. US-29 Practice reviews: route /practice-reviews, PR Authors only (design-next 5.8).
import { useEffect, useState } from 'react'
import { Navigate, NavLink } from 'react-router-dom'
import type { PracticeReview } from 'shared'
import { apiFetch, ApiClientError } from '../api/client'
import { useMe } from '../hooks/useMe'

export const PR_AUTHOR_ONLY_MESSAGE = 'Practice reviews are for PR Authors'
export const EMPTY_MESSAGE = 'No small PRs in code you know right now. Check back after your next commits.'

/** "Practice reviews" nav link, shown to PR Authors only. */
export function PracticeReviewsNavLink() {
  const me = useMe()
  if (me.status !== 'ok' || me.me.role !== 'pr_author') return null
  return (
    <NavLink to="/practice-reviews" className={({ isActive }) => 'nav-link' + (isActive ? ' active' : '')}>
      Practice reviews
    </NavLink>
  )
}

/** Presentational, exported for component tests with fixture data. */
export function PracticeReviewList({ items }: { items: PracticeReview[] }) {
  if (items.length === 0) return <p className="text-muted">{EMPTY_MESSAGE}</p>

  // Rows stay in the API's order: smallest first.
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="queue-table" aria-label="Practice reviews">
        <thead>
          <tr>
            <th>Title</th>
            <th>Repository · Author</th>
            <th>Lines</th>
            <th>Files you know</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                <span className="pr-external-icon" aria-hidden>↗</span>
              </td>
              <td className="queue-meta-cell">
                <span className="queue-mono">{item.repo}</span>
                <span className="queue-author">@{item.authorLogin}</span>
              </td>
              <td className="queue-mono">{item.linesChanged}</td>
              <td>
                {item.matchedPaths.map((path) => (
                  <div key={path} className="queue-mono">{path}</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type State =
  | { status: 'loading' }
  | { status: 'loaded'; items: PracticeReview[] }
  | { status: 'forbidden' }
  | { status: 'error'; message: string }

export default function PracticeReviews() {
  const me = useMe()
  const [state, setState] = useState<State>({ status: 'loading' })
  const signedIn = me.status === 'ok'

  // The API is the permission check: 403 for Reviewers and Leads (US-29 AC3).
  useEffect(() => {
    if (!signedIn) return
    let cancelled = false
    apiFetch<PracticeReview[]>('/api/practice-reviews')
      .then((items) => {
        if (!cancelled) setState({ status: 'loaded', items })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (error instanceof ApiClientError && error.status === 403) setState({ status: 'forbidden' })
        else setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not load practice reviews' })
      })
    return () => { cancelled = true }
  }, [signedIn])

  if (me.status === 'loading') return <p className="text-muted">Loading…</p>
  if (me.status === 'unauthenticated') return <Navigate to="/signin" replace />
  if (me.status === 'error') return <p className="text-error">Error: {me.message}</p>
  if (state.status === 'forbidden') return <p className="text-error">{PR_AUTHOR_ONLY_MESSAGE}</p>

  return (
    <section>
      <h2 className="page-title">Practice reviews</h2>
      <p className="text-muted">
        Small open PRs that change files you&apos;ve worked on. You won&apos;t be asked to review them, but reviewing
        them on GitHub is a good way to learn, and it counts toward becoming a Reviewer.
      </p>
      {state.status === 'loaded' ? (
        <PracticeReviewList items={state.items} />
      ) : state.status === 'error' ? (
        <p className="text-error">{state.message}</p>
      ) : (
        <p className="text-muted">Loading practice reviews…</p>
      )}
    </section>
  )
}
