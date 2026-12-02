// Owned by Mandaar. Suggestions module (US-11, design-final 4 and 5.2; US-19, US-20, design-extension 4.1, 4.2).
import type { ReviewerCandidate, SuggestionItem } from 'shared'
import type { SessionUser } from '../../middleware/session'
import {
  directoryOf,
  findCandidateTarget,
  findDismissTarget,
  listCandidateFileRows,
  listSuggestionRows,
  upsertDismissal,
  type CandidateFileRow,
  type SuggestionRow,
} from '../../db/suggestions'
import { computeFlags } from '../../flags'

export const MAX_REASONS = 3

// Pure: one item per PR, with at most 3 reasons, newest first. PRs are ordered by their newest reason.
export function groupSuggestions(rows: SuggestionRow[], now: Date): SuggestionItem[] {
  const byPr = new Map<number, { row: SuggestionRow; reasons: { path: string; at: Date; openRequests: number }[] }>()
  for (const row of rows) {
    const id = Number(row.id)
    const entry = byPr.get(id) ?? { row, reasons: [] }
    entry.reasons.push({ path: row.path, at: row.last_commit_at, openRequests: Number(row.open_requests) })
    byPr.set(id, entry)
  }

  return [...byPr.values()]
    .map(({ row, reasons }) => {
      const newest = reasons.sort((a, b) => b.at.getTime() - a.at.getTime() || a.path.localeCompare(b.path))
      return { row, reasons: newest.slice(0, MAX_REASONS) }
    })
    .sort((a, b) => b.reasons[0].at.getTime() - a.reasons[0].at.getTime() || Number(a.row.id) - Number(b.row.id))
    .map(({ row, reasons }) => ({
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
      reasons: reasons.map((r) => ({ path: r.path, lastCommitAt: r.at.toISOString(), openRequests: r.openRequests })),
      reviewRequested: row.review_requested,
    }))
}

export async function getSuggestions(userId: number, now = new Date()): Promise<SuggestionItem[]> {
  return groupSuggestions(await listSuggestionRows(userId), now)
}

export type DismissResult = 'dismissed' | 'not_found' | 'forbidden' | 'bad_path'

// US-20: hide the directory of `path` from my suggestions in the PR's repo. Checks run in this order so a PR
// in a repo I can't access says nothing about its files.
export async function dismissSuggestion(userId: number, prId: number, path: string): Promise<DismissResult> {
  const target = await findDismissTarget(userId, prId, path)
  if (!target) return 'not_found'
  if (!target.accessible) return 'forbidden'
  if (!target.has_path) return 'bad_path'
  await upsertDismissal(userId, Number(target.repo_id), directoryOf(path))
  return 'dismissed'
}

// ---- Who to ask (US-26, design-next 5.5) ----

export const MAX_CANDIDATES = 3

// Pure: files won per candidate, ordered available before busy, then most files won, then fewest open requests
// (then login, so the order is stable). At most 3 candidates; each lists up to 3 of their files, newest commit first.
export function rankCandidates(rows: CandidateFileRow[]): ReviewerCandidate[] {
  const byLogin = new Map<string, { row: CandidateFileRow; files: { path: string; at: Date }[]; requested: boolean }>()
  for (const row of rows) {
    const entry = byLogin.get(row.login) ?? { row, files: [], requested: false }
    entry.files.push({ path: row.path, at: row.committed_at })
    entry.requested ||= row.already_requested
    byLogin.set(row.login, entry)
  }
  return [...byLogin.values()]
    .map(({ row, files, requested }) => ({
      login: row.login,
      filesWon: files.length,
      reasons: files
        .sort((a, b) => b.at.getTime() - a.at.getTime() || a.path.localeCompare(b.path))
        .slice(0, MAX_REASONS)
        .map((f) => ({ path: f.path, lastCommitAt: f.at.toISOString() })),
      openRequests: Number(row.open_requests),
      busy: row.busy,
      alreadyRequested: requested,
    }))
    .sort(
      (a, b) =>
        Number(a.busy) - Number(b.busy) ||
        b.filesWon - a.filesWon ||
        a.openRequests - b.openRequests ||
        a.login.localeCompare(b.login),
    )
    .slice(0, MAX_CANDIDATES)
}

export type CandidatesResult =
  | { status: 'ok'; candidates: ReviewerCandidate[] }
  | { status: 'not_found' | 'not_author' }

// US-26: who the PR's author (or a Lead) could ask to review it. A PR in a repo the caller can't access is
// reported as not found, before the authorship check, so the answer never reveals that the PR exists.
export async function getReviewerCandidates(user: SessionUser, prId: number): Promise<CandidatesResult> {
  const target = await findCandidateTarget(user.id, prId)
  if (!target || !target.accessible) return { status: 'not_found' }
  if (Number(target.author_github_id) !== user.githubId && user.role !== 'lead') return { status: 'not_author' }
  return { status: 'ok', candidates: rankCandidates(await listCandidateFileRows(user.id, prId)) }
}
