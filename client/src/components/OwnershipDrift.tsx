// Owned by Kaushik. US-30 Ownership drift: a Team page section, Lead only (design-next 5.9, DR-05).
import { useEffect, useState } from 'react'
import type { DriftResponse } from 'shared'
import { apiFetch } from '../api/client'

export const NO_CODEOWNERS_MESSAGE = 'No CODEOWNERS file in this repository'
export const PICK_REPO_MESSAGE = 'Choose a repository to check its CODEOWNERS file'

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** Presentational, exported for component tests with fixture data. */
export function OwnershipDriftView({ data }: { data: DriftResponse }) {
  if (data.codeownersPath === null) return <p className="text-muted">{NO_CODEOWNERS_MESSAGE}</p>

  const drifted = data.rules.filter((rule) => rule.drifted).length

  return (
    <>
      <p className="text-muted">
        {drifted === 0
          ? `Every owner in ${data.codeownersPath} has worked in their code recently.`
          : `${drifted} of ${data.rules.length} ownership rules in ${data.codeownersPath} point to someone who hasn't worked in that code recently.`}
      </p>
      {data.rules.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="queue-table" aria-label="Ownership drift">
            <thead>
              <tr>
                <th>Pattern</th>
                <th>Owner</th>
                <th>Last worked there</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {/* Rows stay in the API's order: drifted first. */}
              {data.rules.map((rule) => (
                <tr key={`${rule.pattern} ${rule.owner}`}>
                  <td className="queue-mono">{rule.pattern}</td>
                  <td className="queue-mono">@{rule.owner}</td>
                  <td>{rule.lastTouchAt ? formatDate(rule.lastTouchAt) : 'Never'}</td>
                  <td>
                    {rule.drifted ? (
                      <span className="badge badge-warn">Drifted</span>
                    ) : (
                      <span className="badge badge-muted">Current</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.teamOwnersSkipped.length > 0 && (
        <p className="text-muted">Team owners not checked: {data.teamOwnersSkipped.join(', ')}</p>
      )}
    </>
  )
}

type DriftState =
  | { status: 'loading' }
  | { status: 'loaded'; data: DriftResponse }
  | { status: 'error'; message: string }

/** Loads on its own, so a failure here doesn't break the rest of the Team page. */
export default function OwnershipDrift({ repoId }: { repoId: number | null }) {
  const [state, setState] = useState<DriftState>({ status: 'loading' })

  useEffect(() => {
    if (repoId === null) return
    let cancelled = false
    setState({ status: 'loading' })
    apiFetch<DriftResponse>(`/api/team/ownership-drift?repoId=${repoId}`)
      .then((data) => {
        if (!cancelled) setState({ status: 'loaded', data })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not load ownership drift' })
        }
      })
    return () => { cancelled = true }
  }, [repoId])

  return (
    <section aria-label="Ownership drift">
      <h3 className="team-section-header">Ownership drift</h3>
      {repoId === null ? (
        <p className="text-muted">{PICK_REPO_MESSAGE}</p>
      ) : state.status === 'loaded' ? (
        <OwnershipDriftView data={state.data} />
      ) : state.status === 'error' ? (
        <p className="text-error">{state.message}</p>
      ) : (
        <p className="text-muted">Loading ownership drift…</p>
      )}
    </section>
  )
}
