// US-28: Lead-only Team-page section. Kaushik mounts it with the Team repo picker.
import { useEffect, useState } from 'react'
import type { SiloArea } from 'shared'
import { apiFetch } from '../api/client'

type State =
  | { status: 'loading' }
  | { status: 'ready'; items: SiloArea[] }
  | { status: 'error'; message: string }

/** Pure content used by component tests and the Team page. */
export function KnowledgeSiloList({ items }: { items: SiloArea[] }) {
  if (items.length === 0) return <p className="text-muted">No single-contributor code areas found.</p>
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="queue-table" aria-label="Knowledge silo areas">
        <thead><tr><th>Code area and team risk</th><th>Contributor</th><th>Commits</th><th>Last contribution</th></tr></thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.area}>
              <td>Only one person has worked in <code>{item.area}</code> recently</td>
              <td className="queue-mono">@{item.onlyContributor}</td>
              <td className="queue-mono">{item.commits}</td>
              <td className="queue-mono">{new Date(item.lastCommitAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** repoId comes from Team's existing selector; null means no repo selected. */
export default function KnowledgeSilos({ repoId }: { repoId: number | null }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  useEffect(() => {
    if (repoId === null) return
    let cancelled = false
    setState({ status: 'loading' })
    apiFetch<SiloArea[]>(`/api/team/knowledge-silos?repoId=${repoId}`)
      .then((items) => { if (!cancelled) setState({ status: 'ready', items }) })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : 'Unable to load areas' })
      })
    return () => { cancelled = true }
  }, [repoId])

  return (
    <section aria-label="Knowledge silo map">
      <h3 className="team-section-header">Knowledge silo map</h3>
      <p className="text-muted">Team knowledge risk, not individual performance.</p>
      {repoId === null ? (
        <p className="text-muted">Choose a repository to see knowledge silos.</p>
      ) : state.status === 'loading' ? (
        <p className="text-muted">Loading knowledge areas…</p>
      ) : state.status === 'error' ? (
        <p className="text-error">{state.message}</p>
      ) : (
        <KnowledgeSiloList items={state.items} />
      )}
    </section>
  )
}
