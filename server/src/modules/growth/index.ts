// Owned by Kaushik. US-29 Grow PR Authors into Reviewers (design-next 5.8).
import type { PracticeReview, PromotionCandidate } from 'shared'
import { listPracticeReviewRows, listPromotionCandidateRows } from '../../db/growth'
import { computeFlags } from '../../flags'
import { PROMOTION_REVIEWS } from '../../lib/constants'

export async function getPracticeReviews(userId: number, now = new Date()): Promise<PracticeReview[]> {
  const rows = await listPracticeReviewRows(userId)
  return rows.map((row) => ({
    id: Number(row.id),
    repo: row.repo_full_name,
    number: row.number,
    title: row.title,
    url: `https://github.com/${row.repo_full_name}/pull/${row.number}`,
    authorLogin: row.author_login,
    state: row.state,
    isDraft: row.is_draft,
    linesChanged: row.lines_changed,
    flags: computeFlags(row, now),
    matchedPaths: row.matched_paths,
  }))
}

// Ready ones first, so the Lead sees who to act on; by login otherwise (not a ranking, DR-05).
export async function getPromotionCandidates(leadUserId: number): Promise<PromotionCandidate[]> {
  const rows = await listPromotionCandidateRows(leadUserId)
  const candidates = rows.map((row) => ({
    userId: Number(row.user_id),
    login: row.login,
    reviewsInWindow: row.reviews_in_window,
    ready: row.reviews_in_window >= PROMOTION_REVIEWS,
  }))
  return candidates.sort((a, b) => Number(b.ready) - Number(a.ready))
}
