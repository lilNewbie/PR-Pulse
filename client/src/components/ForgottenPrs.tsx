// US-27: reusable My PRs / Team section; ownership of parent pages stays with Mandaar / Kaushik.
import { useEffect, useState } from 'react'
import type { ForgottenPr } from 'shared'
import { apiFetch } from '../api/client'

type State =
  | { status: 'loading' }
  | { status: 'ready'; items: ForgottenPr[] }
  | { status: 'error'; message: string }

export function ForgottenPrList({ items }: { items: ForgottenPr[] }) {
  if (items.length === 0) return <p className="text-muted">No approved pull requests waiting to merge.</p>
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="queue-table" aria-label="Ready to merge pull requests">
        <thead><tr><th>Pull request</th><th>Repository</th><th>Approved</th><th>Waiting</th></tr></thead>
        <tbody>
          {items.map((pr) => (
            <tr key={pr.id}>
              <td><a href={pr.url} target="_blank" rel="noreferrer">{pr.title}</a></td>
              <td className="queue-mono">{pr.repo}</td>
              <td className="queue-mono">{new Date(pr.approvedAt).toLocaleString()}</td>
              <td><span className="wait-pill wait-pill--high">{pr.hoursSinceApproval}h</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** scope='mine' on My PRs; scope='team' on Team, with optional repoId picker. */
export default function ForgottenPrs({
  scope,
  repoId = null,
}: {
  scope: 'mine' | 'team'
  repoId?: number | null
}) {
  const [state, setState] = useState<State>({ status: 'loading' })
  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    const path = scope === 'mine'
      ? '/api/my-prs/forgotten'
      : repoId === null ? '/api/team/forgotten' : `/api/team/forgotten?repoId=${repoId}`
    apiFetch<ForgottenPr[]>(path)
      .then((items) => { if (!cancelled) setState({ status: 'ready', items }) })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : 'Unable to load PRs' })
      })
    return () => { cancelled = true }
  }, [scope, repoId])

  return (
    <section aria-label="Ready to merge">
      <h3 className="team-section-header">Ready to merge</h3>
      {state.status === 'loading' ? (
        <p className="text-muted">Loading approved PRs…</p>
      ) : state.status === 'error' ? (
        <p className="text-error">{state.message}</p>
      ) : (
        <ForgottenPrList items={state.items} />
      )}
    </section>
  )
}
