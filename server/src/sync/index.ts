// Owned by Mandaar. PR Sync Service: the only writer of PR data (design 1.1, 4.2, Diagrams 5 and 6).
import { z } from 'zod'
import { getGitHubToken } from '../modules/auth/token'
import * as gh from '../github/pulls'
import {
  getBackfillProgress,
  getSyncRepo,
  insertFileTouches,
  listBusyRefreshUsers,
  listOpenPrNumbers,
  markSyncFailed,
  markSyncOk,
  saveBusyStatuses,
  setRetryAfter,
  upsertPr,
  withTransaction,
  type ChecksState,
  type FileTouch,
  type PrSnapshot,
  type RequestEvent,
  type SyncRepo,
} from '../db/prWrites'

export interface SyncResult {
  status: 'ok' | 'rate_limited' | 'skipped' | 'failed'
  prsUpserted: number
  prsClosed: number
  lastSyncedAt: string | null
}

// PRs updated on GitHub this recently are left to their in-flight webhook.
const WEBHOOK_GRACE_MS = 2 * 60 * 1000

// US-04: the label is fixed (design-final section 6).
export const RELEASE_BLOCKER_LABEL = 'release-blocker'

const REVIEW_STATES: Record<string, string> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  COMMENTED: 'commented',
}

async function tokenFor(repo: SyncRepo): Promise<string> {
  if (repo.connectedBy === null) throw new Error(`repo ${repo.id} has no connecting user`)
  return getGitHubToken(repo.connectedBy)
}

// ---- Checks (US-27, design-next 5.6) ----

const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'])

// Pure: the head commit's checks as one state. Any failure → failure; otherwise anything still running → pending;
// otherwise any pass → success; nothing at all → none. Neutral, skipped and stale runs count as nothing.
// A combined status with no statuses says 'pending'; GitHub means "nothing reported", so it counts as nothing too.
export function checksStateOf(runs: gh.GhCheckRun[], combined: gh.GhCombinedStatus): ChecksState {
  const states: ChecksState[] = runs.map((r) => {
    if (r.status !== 'completed') return 'pending'
    if (r.conclusion && FAILED_CONCLUSIONS.has(r.conclusion)) return 'failure'
    return r.conclusion === 'success' ? 'success' : 'none'
  })
  if (combined.total_count > 0) {
    states.push(
      combined.state === 'failure' || combined.state === 'error'
        ? 'failure'
        : combined.state === 'pending'
          ? 'pending'
          : combined.state === 'success'
            ? 'success'
            : 'none',
    )
  }
  for (const state of ['failure', 'pending', 'success'] as const) if (states.includes(state)) return state
  return 'none'
}

async function fetchChecksState(token: string, repo: SyncRepo, sha: string): Promise<ChecksState> {
  const [runs, combined] = await Promise.all([
    gh.listCheckRuns(token, repo.owner, repo.name, sha),
    gh.getCombinedStatus(token, repo.owner, repo.name, sha),
  ])
  return checksStateOf(runs, combined)
}

// ---- Review-request history (T-1, design-next 5.10) ----

// Pure: the log entries GitHub's history implies. Team requests have no reviewer and are skipped;
// pending reviews have no submission time and are skipped.
export function requestEventsOf(events: gh.GhIssueEvent[], reviews: gh.GhReview[]): RequestEvent[] {
  const out: RequestEvent[] = []
  for (const e of events) {
    if (!e.requested_reviewer) continue
    if (e.event === 'review_requested' || e.event === 'review_request_removed') {
      out.push({
        reviewerGithubId: e.requested_reviewer.id,
        event: e.event === 'review_requested' ? 'requested' : 'removed',
        occurredAt: new Date(e.created_at),
      })
    }
  }
  for (const r of reviews) {
    if (r.state === 'PENDING' || !r.submitted_at || !r.user) continue
    out.push({ reviewerGithubId: r.user.id, event: 'reviewed', occurredAt: new Date(r.submitted_at) })
  }
  return out
}

const latest = (dates: (string | null | undefined)[]): Date =>
  new Date(Math.max(...dates.filter((d): d is string => !!d).map((d) => Date.parse(d))))

// Everything GitHub says about one PR. All GitHub calls happen here, before any write.
async function fetchSnapshot(token: string, repo: SyncRepo, prNumber: number): Promise<PrSnapshot> {
  const { owner, name } = repo
  const pull = await gh.getPull(token, owner, name, prNumber)
  const isOpen = pull.state === 'open'
  const [reviews, behindBy, commitDate, commentDate, files, checksState, issueEvents] = await Promise.all([
    gh.listReviews(token, owner, name, prNumber),
    isOpen ? gh.getBehindBy(token, owner, name, pull.base.ref, pull.head.sha) : Promise.resolve(0),
    gh.getCommitDate(token, owner, name, pull.head.sha),
    gh.getLatestCommentDate(token, owner, name, prNumber),
    // Only open PRs get suggestions, so a closed PR keeps the files it had.
    isOpen ? gh.listPullFiles(token, owner, name, prNumber) : Promise.resolve(null),
    // Checks only matter while a PR is open (US-27), so a closed PR keeps its stored state.
    isOpen ? fetchChecksState(token, repo, pull.head.sha) : Promise.resolve(null),
    gh.listIssueEvents(token, owner, name, prNumber),
  ])

  const submitted = reviews
    .filter((r) => REVIEW_STATES[r.state] && r.submitted_at)
    .map((r) => ({
      githubReviewId: r.id,
      reviewerGithubId: r.user?.id ?? null,
      state: REVIEW_STATES[r.state],
      submittedAt: new Date(r.submitted_at as string),
    }))

  return {
    number: pull.number,
    title: pull.title,
    authorGithubId: pull.user.id,
    state: pull.merged_at ? 'merged' : pull.state,
    isDraft: pull.draft,
    linesChanged: (pull.additions ?? 0) + (pull.deletions ?? 0),
    // Latest commit, comment or review (US-08). Creation time is the floor.
    lastActivityAt: latest([pull.created_at, commitDate, commentDate, ...submitted.map((r) => r.submittedAt.toISOString())]),
    githubUpdatedAt: new Date(pull.updated_at),
    createdAt: new Date(pull.created_at),
    mergeable: pull.mergeable ?? null, // null = GitHub still computing; shown as "Checking…" (US-09 AC4)
    behindBy,
    baseRef: pull.base.ref,
    mergeCommitSha: pull.merged_at ? pull.merge_commit_sha : null,
    mergedAt: pull.merged_at ? new Date(pull.merged_at) : null,
    requestedReviewerIds: pull.requested_reviewers.map((u) => u.id),
    reviews: submitted,
    isReleaseBlocker: (pull.labels ?? []).some((l) => l.name === RELEASE_BLOCKER_LABEL),
    files,
    headSha: pull.head.sha,
    checksState,
    requestEvents: requestEventsOf(issueEvents, reviews),
  }
}

// Called by the Webhook Receiver after the signature check and dedup.
// On any GitHub error nothing is written; the next syncRepo repairs it.
export async function applyEvent(repoId: number, prNumber: number): Promise<void> {
  const repo = await getSyncRepo(repoId)
  if (!repo) return // disconnected since the delivery arrived
  const snapshot = await fetchSnapshot(await tokenFor(repo), repo, prNumber)
  await withTransaction((client) => upsertPr(client, repoId, snapshot))
}

// Called when a repo is connected ('initial') and by the 15-minute job ('scheduled').
export async function syncRepo(repoId: number, mode: 'initial' | 'scheduled'): Promise<SyncResult> {
  const repo = await getSyncRepo(repoId)
  if (!repo) return { status: 'failed', prsUpserted: 0, prsClosed: 0, lastSyncedAt: null }

  // Backing off after a rate limit: no GitHub calls at all (Diagram 6, step 4).
  if (repo.retryAfter && repo.retryAfter > new Date()) {
    return { status: 'skipped', prsUpserted: 0, prsClosed: 0, lastSyncedAt: repo.lastSyncedAt?.toISOString() ?? null }
  }

  try {
    const token = await tokenFor(repo)
    const open = await gh.listOpenPulls(token, repo.owner, repo.name)
    const cutoff = Date.now() - WEBHOOK_GRACE_MS
    const toRefresh = open.filter((p) => Date.parse(p.updated_at) <= cutoff).map((p) => p.number)

    // Stored as open but no longer open on GitHub: a missed close or merge (US-10 AC1).
    const listed = new Set(open.map((p) => p.number))
    const missing = (await listOpenPrNumbers(repoId)).filter((n) => !listed.has(n))

    const fresh: PrSnapshot[] = []
    for (const n of toRefresh) fresh.push(await fetchSnapshot(token, repo, n))
    const gone: PrSnapshot[] = []
    for (const n of missing) gone.push(await fetchSnapshot(token, repo, n))

    // All writes in one transaction, only after every GitHub call succeeded.
    const result = await withTransaction(async (client) => {
      let prsUpserted = 0
      let prsClosed = 0
      for (const s of fresh) if (await upsertPr(client, repoId, s)) prsUpserted++
      for (const s of gone) if (await upsertPr(client, repoId, s)) prsClosed++
      const lastSyncedAt = await markSyncOk(client, repoId, mode === 'initial')
      return { status: 'ok' as const, prsUpserted, prsClosed, lastSyncedAt: lastSyncedAt.toISOString() }
    })

    // Who is busy on GitHub (US-25). A failed lookup keeps the stored values and doesn't fail the sync.
    if (mode === 'scheduled') {
      await refreshBusyStatuses(repo, token).catch((err: unknown) => {
        console.error(`busy status: repo ${repoId} failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }

    // A new repo gets its commit history for suggestions and expertise (US-11, US-15).
    // The PRs are already committed, so a backfill problem doesn't fail the sync.
    if (mode === 'initial') {
      await backfillFileTouches(repoId).catch((err: unknown) => {
        console.error(`backfill: repo ${repoId} failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }
    return result
  } catch (err) {
    const rateLimitedUntil = err instanceof gh.GitHubApiError ? err.rateLimitResetAt : null
    await markSyncFailed(repoId, rateLimitedUntil ? 'rate_limited' : 'failed', rateLimitedUntil)
    if (!rateLimitedUntil) {
      console.error(`sync: repo ${repoId} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    return {
      status: rateLimitedUntil ? 'rate_limited' : 'failed',
      prsUpserted: 0,
      prsClosed: 0,
      lastSyncedAt: repo.lastSyncedAt?.toISOString() ?? null,
    }
  }
}

// ---- Busy status (US-25, design-next 5.4) ----

export const BUSY_REFRESH_MS = 3600_000 // at most once an hour per user

// Refreshes github_busy for the repo's team members not checked in the last hour, with the token the sync uses.
// Several repos of one team share the refresh: whoever runs first updates busy_checked_at.
async function refreshBusyStatuses(repo: SyncRepo, token: string): Promise<void> {
  const now = new Date()
  const due = await listBusyRefreshUsers(repo.teamId, new Date(now.getTime() - BUSY_REFRESH_MS))
  if (due.length === 0) return
  const busy = await gh.getBusyStatuses(token, due.map((u) => u.login))
  await saveBusyStatuses(
    due.filter((u) => busy.has(u.login)).map((u) => ({ userId: u.userId, busy: busy.get(u.login) as boolean })),
    now,
  )
}

// ---- File touches (US-11, US-15; design-final sections 2 and 4) ----

const isBot = (login: string) => login.endsWith('[bot]')

const pushPayload = z.object({
  ref: z.string(),
  deleted: z.boolean().optional(),
  repository: z.object({ default_branch: z.string() }),
  commits: z
    .array(
      z.object({
        id: z.string(),
        timestamp: z.string(),
        author: z.object({ username: z.string().optional() }).optional(),
        added: z.array(z.string()).default([]),
        modified: z.array(z.string()).default([]),
      }),
    )
    .default([]),
})

// Pure: the touches a push records. Only pushes to the default branch count; commits without a
// GitHub username and bot commits are skipped. The payload lists the files, so no API calls.
export function touchesFromPush(payload: unknown): FileTouch[] {
  const p = pushPayload.safeParse(payload)
  if (!p.success || p.data.deleted || p.data.ref !== `refs/heads/${p.data.repository.default_branch}`) return []
  return p.data.commits.flatMap((c) => {
    const login = c.author?.username
    if (!login || isBot(login)) return []
    const paths = [...new Set([...c.added, ...c.modified])]
    return paths.map((path) => ({ path, authorLogin: login, commitSha: c.id, committedAt: new Date(c.timestamp) }))
  })
}

// Called by the Webhook Receiver for a verified `push`. Returns how many touches were new.
export async function recordPushTouches(repoId: number, payload: unknown): Promise<number> {
  return insertFileTouches(repoId, touchesFromPush(payload))
}

// Files a commit added or changed. A push payload lists a renamed or copied file's new path under `added`,
// so the backfill counts those too and both sources agree (US-11, US-15). Removed files are never touches.
const BACKFILL_FILE_STATUSES = new Set(['added', 'modified', 'renamed', 'copied', 'changed'])

export const BACKFILL_DAYS = 180
export const BACKFILL_MAX_COMMITS = 500

// Default-branch history from the last 180 days, newest first, at most 500 commits in total across runs.
// On a rate limit it keeps what it stored, sets retry_after, and the next run resumes from the oldest
// stored commit. Inserts skip touches already stored, so re-running never duplicates.
export async function backfillFileTouches(repoId: number): Promise<{ commits: number; files: number }> {
  const done = { commits: 0, files: 0 }
  const repo = await getSyncRepo(repoId)
  if (!repo) return done
  if (repo.retryAfter && repo.retryAfter > new Date()) return done // backing off, no GitHub calls

  const since = new Date(Date.now() - BACKFILL_DAYS * 24 * 3600_000)
  const progress = await getBackfillProgress(repoId, since)
  const remaining = BACKFILL_MAX_COMMITS - progress.commits
  if (remaining <= 0) return done

  const token = await tokenFor(repo)
  try {
    const commits = await gh.listCommits(token, repo.owner, repo.name, since, progress.oldest, remaining)
    for (const c of commits) {
      const login = c.author?.login
      if (!login || isBot(login)) continue
      const files = await gh.getCommitFiles(token, repo.owner, repo.name, c.sha)
      const touches = files
        .filter((f) => BACKFILL_FILE_STATUSES.has(f.status))
        .map((f) => ({
          path: f.filename,
          authorLogin: login,
          commitSha: c.sha,
          committedAt: new Date(c.commit.committer.date),
        }))
      done.files += await insertFileTouches(repoId, touches)
      done.commits++
    }
  } catch (err) {
    if (err instanceof gh.GitHubApiError && err.rateLimitResetAt) {
      await setRetryAfter(repoId, err.rateLimitResetAt)
      return done
    }
    throw err
  }
  return done
}
