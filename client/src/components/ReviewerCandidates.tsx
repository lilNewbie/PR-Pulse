// Owned by Mandaar. "Who to ask" (US-26, with busy status from US-25): who is best placed to review one of my PRs,
// how busy they are, and whether they're already requested. Mounted on My PRs, once per PR.
import { useEffect, useState } from 'react'
import type { ReviewerCandidate } from 'shared'
import { apiFetch } from '../api/client'

type State = { status: 'loading' } | { status: 'ok'; candidates: ReviewerCandidate[] } | { status: 'error' }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function Candidate({ c }: { c: ReviewerCandidate }) {
  return (
    <div className="pr-meta" data-testid={`candidate-${c.login}`}>
      <strong>@{c.login}</strong> · knows {plural(c.filesWon, 'file')} · {plural(c.openRequests, 'open review')}{' '}
      {c.busy && <span className="badge badge-warn">Busy</span>}{' '}
      {c.alreadyRequested && <span className="badge badge-info">Already requested</span>}
      <div>
        {c.reasons.map((r, i) => (
          <span key={r.path}>
            {i > 0 && ', '}
            <code>{r.path}</code>
          </span>
        ))}
      </div>
    </div>
  )
}

export default function ReviewerCandidates({ prId }: { prId: number }) {
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    let live = true
    apiFetch<ReviewerCandidate[]>(`/api/my-prs/${prId}/reviewer-candidates`)
      .then((candidates) => live && setState({ status: 'ok', candidates }))
      .catch(() => live && setState({ status: 'error' }))
    return () => {
      live = false
    }
  }, [prId])

  // A failed lookup shows nothing: the rest of the PR row is still useful.
  if (state.status !== 'ok') return null

  return (
    <div className="reviewer-candidates">
      <div className="pr-meta">
        <strong>Who to ask</strong>
      </div>
      {state.candidates.length === 0 ? (
        <div className="pr-meta text-muted">No suggested reviewer</div>
      ) : (
        state.candidates.map((c) => <Candidate key={c.login} c={c} />)
      )}
    </div>
  )
}
