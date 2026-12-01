// Owned by Kaushik. US-29 reads only (design-next 5.8): pull_requests, pr_files, file_touches and reviews are
// written by the PR Sync Service.
import { PRACTICE_MAX_LINES, PROMOTION_WINDOW_DAYS } from '../lib/constants'
import pool from './pool'
import type { PrRow } from './types'

export const MAX_PRACTICE_REVIEWS = 5

export interface PracticeReviewRow extends PrRow {
  author_login: string
  matched_paths: string[]
}

// Open, non-draft PRs of at most PRACTICE_MAX_LINES lines, not authored by the user, in repos they can access,
// that change at least one file the user has committed to (file_touches, same repo). Smallest first, at most 5.
// GitHub logins are case-insensitive, so the login match is too.
export async function listPracticeReviewRows(userId: number): Promise<PracticeReviewRow[]> {
  const { rows } = await pool.query<PracticeReviewRow>(
    `WITH me AS (
       SELECT id, github_id, login FROM users WHERE id = $1
     )
     SELECT p.*, r.owner || '/' || r.name AS repo_full_name,
       COALESCE(author.login, p.author_github_id::text) AS author_login,
       matched.paths AS matched_paths
     FROM pull_requests p
     JOIN repos r ON r.id = p.repo_id
     JOIN repo_access ra ON ra.repo_id = p.repo_id AND ra.user_id = $1
     CROSS JOIN LATERAL (
       SELECT array_agg(f.path ORDER BY f.path) AS paths
       FROM pr_files f
       WHERE f.pr_id = p.id
         AND EXISTS (
           SELECT 1 FROM file_touches ft
           WHERE ft.repo_id = p.repo_id
             AND ft.path = f.path
             AND lower(ft.author_login) = lower((SELECT login FROM me))
         )
     ) matched
     LEFT JOIN users author ON author.github_id = p.author_github_id
     WHERE p.state = 'open'
       AND p.is_draft = false
       AND p.lines_changed <= $2
       AND p.author_github_id <> (SELECT github_id FROM me)
       AND matched.paths IS NOT NULL
     ORDER BY p.lines_changed ASC, p.id ASC
     LIMIT ${MAX_PRACTICE_REVIEWS}`,
    [userId, PRACTICE_MAX_LINES],
  )
  return rows
}

export interface PromotionCandidateRow {
  user_id: string
  login: string
  reviews_in_window: number
}

// Every PR Author on the Lead's team, with the reviews they submitted in the last PROMOTION_WINDOW_DAYS days on
// PRs in repos the Lead can access. Ordered by login: this list isn't a ranking (DR-05).
export async function listPromotionCandidateRows(leadUserId: number): Promise<PromotionCandidateRow[]> {
  const { rows } = await pool.query<PromotionCandidateRow>(
    `SELECT u.id AS user_id, u.login,
       (
         SELECT COUNT(*)::int
         FROM reviews rv
         JOIN pull_requests p ON p.id = rv.pr_id
         JOIN repo_access ra ON ra.repo_id = p.repo_id AND ra.user_id = $1
         WHERE rv.reviewer_github_id = u.github_id
           AND rv.submitted_at > now() - make_interval(days => $2)
       ) AS reviews_in_window
     FROM members m
     JOIN users u ON u.id = m.user_id
     WHERE m.role = 'pr_author'
       AND m.team_id IN (SELECT team_id FROM members WHERE user_id = $1)
     ORDER BY lower(u.login), u.id`,
    [leadUserId, PROMOTION_WINDOW_DAYS],
  )
  return rows
}
