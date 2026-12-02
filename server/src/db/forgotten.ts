// US-27: read-only approved-but-unmerged PR query; all SQL stays in db/.
import pool from './pool'
import type { PrRow } from './types'
import { FORGOTTEN_HOURS } from '../lib/constants'

export interface ForgottenRow extends PrRow {
  author_login: string
  approved_at: Date
}

/**
 * Reviewer decisions are ordered by submission time and id; a later approval
 * clears the same reviewer's earlier changes request. Comments do not replace
 * approval/change decisions, consistent with listLatestReviews in db/prs.ts.
 * A different reviewer's latest changes request blocks inclusion.
 */
export async function listForgottenPrRows(
  callerUserId: number,
  options: { mineOnly: boolean; repoId?: number; now?: Date },
): Promise<ForgottenRow[]> {
  const now = options.now ?? new Date()
  const { rows } = await pool.query<ForgottenRow>(
    `WITH latest_decisions AS (
       SELECT DISTINCT ON (rv.pr_id, rv.reviewer_github_id)
         rv.pr_id, rv.reviewer_github_id, rv.state, rv.submitted_at
       FROM reviews rv
       WHERE rv.state IN ('approved', 'changes_requested')
         AND rv.submitted_at IS NOT NULL
       ORDER BY rv.pr_id, rv.reviewer_github_id,
         rv.submitted_at DESC, rv.id DESC
     ), approvals AS (
       SELECT pr_id,
         MAX(submitted_at) FILTER (WHERE state = 'approved') AS approved_at,
         COUNT(*) FILTER (WHERE state = 'changes_requested') AS unresolved_changes
       FROM latest_decisions
       GROUP BY pr_id
     )
     SELECT p.*, r.owner || '/' || r.name AS repo_full_name,
       COALESCE(author.login, p.author_github_id::text) AS author_login,
       a.approved_at
     FROM pull_requests p
     JOIN repos r ON r.id = p.repo_id AND r.status = 'connected'
     JOIN repo_access ra ON ra.repo_id = r.id AND ra.user_id = $1
     LEFT JOIN users author ON author.github_id = p.author_github_id
     JOIN approvals a ON a.pr_id = p.id
     WHERE p.state = 'open'
       AND p.is_draft = false
       AND p.mergeable IS TRUE
       AND p.checks_state IN ('success', 'none')
       AND a.unresolved_changes = 0
       AND a.approved_at IS NOT NULL
       AND a.approved_at <= $4::timestamptz - ($5::integer * INTERVAL '1 hour')
       AND ($2::bigint IS NULL OR p.repo_id = $2)
       AND ($3::boolean = false OR p.author_github_id = (
         SELECT u.github_id FROM users u WHERE u.id = $1
       ))
     ORDER BY a.approved_at ASC, p.id ASC`,
    [callerUserId, options.repoId ?? null, options.mineOnly, now, FORGOTTEN_HOURS],
  )
  return rows
}
