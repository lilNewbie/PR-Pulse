// Owned by Mandaar. SQL used by the PR Sync Service, the only writer of PR data.
import type { PoolClient } from 'pg'
import pool from './pool'

// Open PRs in a repo that target a base branch. A push to that branch re-checks each of them (US-09 AC1).
export async function listOpenPrNumbersByBaseRef(repoId: number, baseRef: string): Promise<number[]> {
  const { rows } = await pool.query<{ number: number }>(
    `SELECT number FROM pull_requests
     WHERE repo_id = $1 AND base_ref = $2 AND state = 'open'
     ORDER BY number`,
    [repoId, baseRef],
  )
  return rows.map((r) => r.number)
}

export async function listOpenPrNumbers(repoId: number): Promise<number[]> {
  const { rows } = await pool.query<{ number: number }>(
    "SELECT number FROM pull_requests WHERE repo_id = $1 AND state = 'open' ORDER BY number",
    [repoId],
  )
  return rows.map((r) => r.number)
}

// ---- Repo sync state (the sync's own columns on repos) ----

export interface SyncRepo {
  id: number
  owner: string
  name: string
  teamId: number
  connectedBy: number | null
  retryAfter: Date | null
  lastSyncedAt: Date | null
}

export async function getSyncRepo(repoId: number): Promise<SyncRepo | null> {
  const { rows } = await pool.query<{
    id: string
    owner: string
    name: string
    team_id: string
    connected_by: string | null
    retry_after: Date | null
    last_synced_at: Date | null
  }>('SELECT id, owner, name, team_id, connected_by, retry_after, last_synced_at FROM repos WHERE id = $1', [repoId])
  const r = rows[0]
  if (!r) return null
  return {
    id: Number(r.id),
    owner: r.owner,
    name: r.name,
    teamId: Number(r.team_id),
    connectedBy: r.connected_by === null ? null : Number(r.connected_by),
    retryAfter: r.retry_after,
    lastSyncedAt: r.last_synced_at,
  }
}

// Successful sync, in the same transaction as the PR writes. Returns the new last_synced_at.
export async function markSyncOk(client: PoolClient, repoId: number, markConnected: boolean): Promise<Date> {
  const { rows } = await client.query<{ last_synced_at: Date }>(
    `UPDATE repos
     SET sync_status = 'ok', last_synced_at = now(), retry_after = NULL,
         status = CASE WHEN $2 THEN 'connected' ELSE status END
     WHERE id = $1
     RETURNING last_synced_at`,
    [repoId, markConnected],
  )
  return rows[0].last_synced_at
}

// Failed sync: PR rows and last_synced_at stay as they were.
export async function markSyncFailed(
  repoId: number,
  status: 'rate_limited' | 'failed',
  retryAfter: Date | null,
): Promise<void> {
  await pool.query('UPDATE repos SET sync_status = $2, retry_after = $3 WHERE id = $1', [repoId, status, retryAfter])
}

// ---- PR writes ----

export interface PrSnapshot {
  number: number
  title: string
  authorGithubId: number
  state: 'open' | 'closed' | 'merged'
  isDraft: boolean
  linesChanged: number
  lastActivityAt: Date
  githubUpdatedAt: Date
  createdAt: Date
  mergeable: boolean | null
  behindBy: number
  baseRef: string
  mergeCommitSha: string | null
  mergedAt: Date | null
  requestedReviewerIds: number[]
  reviews: { githubReviewId: number; reviewerGithubId: number | null; state: string; submittedAt: Date }[]
  isReleaseBlocker: boolean // has the `release-blocker` label (US-04)
  files: string[] | null // changed paths (US-11); null = not fetched, keep the stored set
  headSha: string
  checksState: ChecksState | null // US-27; null = not fetched (closed PR), keep the stored value
  requestEvents: RequestEvent[] // T-1: review-request history, with GitHub's event times
}

export type ChecksState = 'success' | 'failure' | 'pending' | 'none'

export interface RequestEvent {
  reviewerGithubId: number
  event: 'requested' | 'removed' | 'reviewed'
  occurredAt: Date
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

// Lock-and-compare upsert (design 1.1). Must run inside a transaction.
// Returns false, writing nothing, when the stored row is newer than the snapshot.
export async function upsertPr(client: PoolClient, repoId: number, s: PrSnapshot): Promise<boolean> {
  const { rows: existing } = await client.query<{ id: string; github_updated_at: Date }>(
    'SELECT id, github_updated_at FROM pull_requests WHERE repo_id = $1 AND number = $2 FOR UPDATE',
    [repoId, s.number],
  )
  if (existing[0] && s.githubUpdatedAt < existing[0].github_updated_at) return false

  // ON CONFLICT covers a row inserted by another writer since the SELECT; the WHERE keeps the compare rule.
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO pull_requests
       (repo_id, number, title, author_github_id, state, is_draft, ready_at, lines_changed,
        last_activity_at, github_updated_at, mergeable, behind_by, base_ref, merge_commit_sha, merged_at,
        is_release_blocker, head_sha, checks_state)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 THEN NULL ELSE $15::timestamptz END, $7,
             $8, $9, $10, $11, $12, $13, $14, $16, $17, COALESCE($18::text, 'none'))
     ON CONFLICT (repo_id, number) DO UPDATE SET
       title = EXCLUDED.title,
       author_github_id = EXCLUDED.author_github_id,
       state = EXCLUDED.state,
       is_draft = EXCLUDED.is_draft,
       ready_at = CASE WHEN EXCLUDED.is_draft THEN NULL
                       ELSE COALESCE(pull_requests.ready_at, EXCLUDED.github_updated_at) END,
       lines_changed = EXCLUDED.lines_changed,
       last_activity_at = GREATEST(pull_requests.last_activity_at, EXCLUDED.last_activity_at),
       github_updated_at = EXCLUDED.github_updated_at,
       mergeable = EXCLUDED.mergeable,
       behind_by = EXCLUDED.behind_by,
       base_ref = EXCLUDED.base_ref,
       merge_commit_sha = EXCLUDED.merge_commit_sha,
       merged_at = EXCLUDED.merged_at,
       is_release_blocker = EXCLUDED.is_release_blocker,
       head_sha = EXCLUDED.head_sha,
       checks_state = COALESCE($18::text, pull_requests.checks_state)
     WHERE pull_requests.github_updated_at <= EXCLUDED.github_updated_at
     RETURNING id`,
    [
      repoId, s.number, s.title, s.authorGithubId, s.state, s.isDraft, s.linesChanged,
      s.lastActivityAt, s.githubUpdatedAt, s.mergeable, s.behindBy, s.baseRef, s.mergeCommitSha, s.mergedAt,
      s.createdAt, s.isReleaseBlocker, s.headSha, s.checksState,
    ],
  )
  if (!rows[0]) return false
  const prId = Number(rows[0].id)

  // Changed files are the current list on GitHub (US-11).
  if (s.files !== null) {
    await client.query('DELETE FROM pr_files WHERE pr_id = $1 AND NOT (path = ANY($2::text[]))', [prId, s.files])
    await client.query(
      `INSERT INTO pr_files (pr_id, path)
       SELECT $1, unnest($2::text[])
       ON CONFLICT (pr_id, path) DO NOTHING`,
      [prId, s.files],
    )
  }

  // Review requests are the current set on GitHub. A reviewer who stays keeps their requested_at;
  // a new or re-requested one (e.g. after reviewing) gets a fresh one (US-02 AC1, AC2).
  await client.query(
    'DELETE FROM review_requests WHERE pr_id = $1 AND NOT (reviewer_github_id = ANY($2::bigint[]))',
    [prId, s.requestedReviewerIds],
  )
  await client.query(
    `INSERT INTO review_requests (pr_id, reviewer_github_id, requested_at)
     SELECT $1, unnest($2::bigint[]), now()
     ON CONFLICT (pr_id, reviewer_github_id) DO NOTHING`,
    [prId, s.requestedReviewerIds],
  )

  // Reviews: the submitted ones on GitHub. Pending and dismissed ones are not kept.
  const reviewIds = s.reviews.map((r) => r.githubReviewId)
  await client.query('DELETE FROM reviews WHERE pr_id = $1 AND NOT (github_review_id = ANY($2::bigint[]))', [
    prId,
    reviewIds,
  ])
  for (const r of s.reviews) {
    await client.query(
      `INSERT INTO reviews (github_review_id, pr_id, reviewer_github_id, state, submitted_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (github_review_id) DO UPDATE SET state = EXCLUDED.state, submitted_at = EXCLUDED.submitted_at`,
      [r.githubReviewId, prId, r.reviewerGithubId, r.state, r.submittedAt],
    )
  }

  // T-1: the event log only grows. GitHub's event times make each event unique, so a replayed delivery
  // or a later sync of the same history inserts nothing (design-next 5.10).
  if (s.requestEvents.length > 0) {
    await client.query(
      `INSERT INTO review_request_events (pr_id, reviewer_github_id, event, occurred_at)
       SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::timestamptz[])
       ON CONFLICT (pr_id, reviewer_github_id, event, occurred_at) DO NOTHING`,
      [
        prId,
        s.requestEvents.map((e) => e.reviewerGithubId),
        s.requestEvents.map((e) => e.event),
        s.requestEvents.map((e) => e.occurredAt),
      ],
    )
  }
  return true
}

// ---- File touches (US-11, US-15): who last changed which file on the default branch ----

export interface FileTouch {
  path: string
  authorLogin: string
  commitSha: string
  committedAt: Date
}

// Inserts touches, skipping ones already stored. Returns how many were new.
export async function insertFileTouches(repoId: number, touches: FileTouch[]): Promise<number> {
  if (touches.length === 0) return 0
  const { rowCount } = await pool.query(
    `INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::timestamptz[])
     ON CONFLICT (repo_id, path, commit_sha) DO NOTHING`,
    [
      repoId,
      touches.map((t) => t.path),
      touches.map((t) => t.authorLogin),
      touches.map((t) => t.commitSha),
      touches.map((t) => t.committedAt),
    ],
  )
  return rowCount ?? 0
}

// Where a backfill stands: distinct commits stored since `since`, and the oldest of them.
export async function getBackfillProgress(
  repoId: number,
  since: Date,
): Promise<{ commits: number; oldest: Date | null }> {
  const { rows } = await pool.query<{ commits: number; oldest: Date | null }>(
    `SELECT count(DISTINCT commit_sha)::int AS commits, min(committed_at) AS oldest
     FROM file_touches WHERE repo_id = $1 AND committed_at >= $2`,
    [repoId, since],
  )
  return rows[0]
}

// Backfill hit the rate limit: back off like the sync does (Diagram 6). PR data and sync_status stay as they are.
export async function setRetryAfter(repoId: number, retryAfter: Date): Promise<void> {
  await pool.query('UPDATE repos SET retry_after = $2 WHERE id = $1', [repoId, retryAfter])
}

// ---- Busy status (US-25): the sync's own columns on users ----

// Members of a team whose busy status wasn't checked since `checkedBefore` (or ever).
export async function listBusyRefreshUsers(
  teamId: number,
  checkedBefore: Date,
): Promise<{ userId: number; login: string }[]> {
  const { rows } = await pool.query<{ id: string; login: string }>(
    `SELECT u.id, u.login FROM users u
     JOIN members m ON m.user_id = u.id AND m.team_id = $1
     WHERE u.busy_checked_at IS NULL OR u.busy_checked_at < $2
     ORDER BY u.id`,
    [teamId, checkedBefore],
  )
  return rows.map((r) => ({ userId: Number(r.id), login: r.login }))
}

export async function saveBusyStatuses(statuses: { userId: number; busy: boolean }[], checkedAt: Date): Promise<void> {
  if (statuses.length === 0) return
  await pool.query(
    `UPDATE users u SET github_busy = s.busy, busy_checked_at = $3
     FROM unnest($1::bigint[], $2::boolean[]) AS s(user_id, busy)
     WHERE u.id = s.user_id`,
    [statuses.map((s) => s.userId), statuses.map((s) => s.busy), checkedAt],
  )
}
