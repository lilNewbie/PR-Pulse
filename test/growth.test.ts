import { beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import type { PracticeReview, PromotionCandidate } from 'shared'

const LEAD = 6001 // "lead-li"
const REVIEWER = 6002 // "rev-ray"
const AUTHOR = 6003 // "pat-author", the PR Author learning to review
const AUTHOR2 = 6004 // "quinn-author"
const OUTSIDER = 6005 // a GitHub user who isn't a member

let teamId: number
let repoId: number
let hiddenRepoId: number
const users = new Map<number, number>() // github id -> user id

const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 3600_000)

async function createUser(githubId: number, login: string, role: string | null) {
  const { rows } = await pool.query<{ id: string }>(
    'INSERT INTO users (github_id, login, github_token_enc) VALUES ($1, $2, $3) RETURNING id',
    [githubId, login, encrypt('test-token')],
  )
  users.set(githubId, Number(rows[0].id))
  if (role) {
    await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, rows[0].id, role])
  }
}

async function createRepo(githubRepoId: number, name: string) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status, last_synced_at)
     VALUES ($1, $2, 'acme', $3, 'secret', 'connected', 'ok', now()) RETURNING id`,
    [teamId, githubRepoId, name],
  )
  return Number(rows[0].id)
}

async function grantAccess(githubId: number, repo: number) {
  await pool.query('INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())', [
    users.get(githubId),
    repo,
  ])
}

let prNumber = 0
async function pr(
  files: string[],
  o: { lines?: number; author?: number; state?: string; draft?: boolean; repo?: number } = {},
) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO pull_requests
       (repo_id, number, title, author_github_id, state, is_draft, lines_changed,
        last_activity_at, github_updated_at, behind_by, base_ref, mergeable)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), 0, 'main', true) RETURNING id`,
    [o.repo ?? repoId, ++prNumber, `PR ${prNumber}`, o.author ?? REVIEWER, o.state ?? 'open', o.draft ?? false, o.lines ?? 120],
  )
  const prId = Number(rows[0].id)
  for (const path of files) await pool.query('INSERT INTO pr_files (pr_id, path) VALUES ($1, $2)', [prId, path])
  return prId
}

let shaCounter = 0
async function touch(login: string, path: string, repo = repoId) {
  await pool.query(
    'INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at) VALUES ($1, $2, $3, $4, $5)',
    [repo, path, login, `sha-${++shaCounter}`, daysAgo(10)],
  )
}

let reviewCounter = 0
async function review(reviewerGithubId: number, prId: number, at: Date, state = 'commented') {
  await pool.query(
    'INSERT INTO reviews (github_review_id, pr_id, reviewer_github_id, state, submitted_at) VALUES ($1, $2, $3, $4, $5)',
    [++reviewCounter, prId, reviewerGithubId, state, at],
  )
}

async function sessionFor(githubId: number) {
  const id = `session-${githubId}`
  await pool.query(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day') ON CONFLICT DO NOTHING",
    [id, users.get(githubId)],
  )
  return `session=${id}`
}

async function practiceFor(githubId: number): Promise<PracticeReview[]> {
  const res = await request(app).get('/api/practice-reviews').set('Cookie', await sessionFor(githubId))
  expect(res.status).toBe(200)
  return res.body
}

async function candidates(): Promise<PromotionCandidate[]> {
  const res = await request(app).get('/api/team/promotion-candidates').set('Cookie', await sessionFor(LEAD))
  expect(res.status).toBe(200)
  return res.body
}

async function setRole(asGithubId: number, targetUserId: number | string, role: unknown) {
  return request(app)
    .patch(`/api/members/${targetUserId}/role`)
    .set('Cookie', await sessionFor(asGithubId))
    .send({ role })
}

async function roleOf(githubId: number) {
  const { rows } = await pool.query<{ role: string }>('SELECT role FROM members WHERE user_id = $1', [users.get(githubId)])
  return rows[0]?.role
}

beforeEach(async () => {
  await pool.query(
    `TRUNCATE TABLE reviews, pr_files, pull_requests, file_touches, repo_access, repos, sessions, members, users, teams
     RESTART IDENTITY CASCADE`,
  )
  users.clear()
  const { rows } = await pool.query<{ id: number }>("INSERT INTO teams (name) VALUES ('Acme') RETURNING id")
  teamId = rows[0].id
  await createUser(LEAD, 'lead-li', 'lead')
  await createUser(REVIEWER, 'rev-ray', 'reviewer')
  await createUser(AUTHOR, 'pat-author', 'pr_author')
  await createUser(AUTHOR2, 'quinn-author', 'pr_author')
  repoId = await createRepo(201, 'api')
  hiddenRepoId = await createRepo(202, 'secret')
  for (const id of [LEAD, REVIEWER, AUTHOR, AUTHOR2]) await grantAccess(id, repoId)
})

describe('US-29 GET /api/practice-reviews', () => {
  it('US-29 AC1: a 120-line PR changing a file I touched in src/auth appears with the matched path', async () => {
    await touch('Pat-Author', 'src/auth/session.ts')
    const prId = await pr(['src/auth/session.ts', 'src/billing/invoice.ts'], { lines: 120 })

    const items = await practiceFor(AUTHOR)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: prId,
      repo: 'acme/api',
      url: `https://github.com/acme/api/pull/${prNumber}`,
      authorLogin: 'rev-ray',
      linesChanged: 120,
      matchedPaths: ['src/auth/session.ts'],
    })
  })

  it('US-29 AC2: a 350-line PR in an area I know is not included; exactly 200 lines is', async () => {
    await touch('pat-author', 'src/auth/session.ts')
    await pr(['src/auth/session.ts'], { lines: 350 })
    const atLimit = await pr(['src/auth/session.ts'], { lines: 200 })

    expect((await practiceFor(AUTHOR)).map((item) => item.id)).toEqual([atLimit])
  })

  it('leaves out my own, draft, closed, untouched-file and inaccessible PRs', async () => {
    await touch('pat-author', 'src/auth/session.ts')
    await touch('pat-author', 'src/auth/session.ts', hiddenRepoId)
    await pr(['src/auth/session.ts'], { author: AUTHOR })
    await pr(['src/auth/session.ts'], { draft: true })
    await pr(['src/auth/session.ts'], { state: 'merged' })
    await pr(['src/auth/other.ts'])
    await pr(['src/auth/session.ts'], { repo: hiddenRepoId })
    // Someone else touched this file; that doesn't make it mine.
    await touch('quinn-author', 'src/ui/button.ts')
    await pr(['src/ui/button.ts'])

    expect(await practiceFor(AUTHOR)).toEqual([])
  })

  it('sorts smallest first and returns at most 5', async () => {
    await touch('pat-author', 'src/auth/session.ts')
    for (const lines of [90, 10, 150, 40, 60, 20, 200]) await pr(['src/auth/session.ts'], { lines })

    const items = await practiceFor(AUTHOR)
    expect(items.map((item) => item.linesChanged)).toEqual([10, 20, 40, 60, 90])
  })

  it('US-29 AC3: a Reviewer or Lead gets 403', async () => {
    for (const id of [REVIEWER, LEAD]) {
      const res = await request(app).get('/api/practice-reviews').set('Cookie', await sessionFor(id))
      expect(res.status).toBe(403)
      expect(res.body).toEqual({ error: 'Practice reviews are for PR Authors' })
    }
  })

  it('returns 401 without a session', async () => {
    expect((await request(app).get('/api/practice-reviews')).status).toBe(401)
  })
})

describe('US-29 GET /api/team/promotion-candidates', () => {
  it('US-29 AC4: a PR Author with 3 reviews in 60 days is ready, and Promote makes them a Reviewer', async () => {
    const prId = await pr(['src/a.ts'])
    for (const days of [1, 20, 59]) await review(AUTHOR, prId, daysAgo(days))

    expect((await candidates()).find((c) => c.login === 'pat-author')).toEqual({
      userId: users.get(AUTHOR),
      login: 'pat-author',
      reviewsInWindow: 3,
      ready: true,
    })

    const res = await setRole(LEAD, users.get(AUTHOR)!, 'reviewer')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ id: users.get(AUTHOR), login: 'pat-author', role: 'reviewer' })
    expect(await roleOf(AUTHOR)).toBe('reviewer')
    // No longer a PR Author, so no longer a candidate.
    expect((await candidates()).map((c) => c.login)).toEqual(['quinn-author'])
  })

  it('US-29 AC5: a PR Author with 2 reviews is listed without "ready"; older reviews and other repos do not count', async () => {
    const prId = await pr(['src/a.ts'])
    const hiddenPr = await pr(['src/a.ts'], { repo: hiddenRepoId })
    await review(AUTHOR2, prId, daysAgo(2))
    await review(AUTHOR2, prId, daysAgo(30), 'approved')
    await review(AUTHOR2, prId, daysAgo(61))
    await review(AUTHOR2, hiddenPr, daysAgo(3))
    for (const days of [1, 2, 3]) await review(AUTHOR, prId, daysAgo(days))

    expect(await candidates()).toEqual([
      { userId: users.get(AUTHOR), login: 'pat-author', reviewsInWindow: 3, ready: true },
      { userId: users.get(AUTHOR2), login: 'quinn-author', reviewsInWindow: 2, ready: false },
    ])
  })

  it('lists only PR Authors, with 0 when they have no reviews', async () => {
    const prId = await pr(['src/a.ts'])
    for (const days of [1, 2, 3]) await review(REVIEWER, prId, daysAgo(days))

    expect(await candidates()).toEqual([
      { userId: users.get(AUTHOR), login: 'pat-author', reviewsInWindow: 0, ready: false },
      { userId: users.get(AUTHOR2), login: 'quinn-author', reviewsInWindow: 0, ready: false },
    ])
  })

  it('US-29 AC6: a non-Lead gets 403', async () => {
    for (const id of [REVIEWER, AUTHOR]) {
      const res = await request(app).get('/api/team/promotion-candidates').set('Cookie', await sessionFor(id))
      expect(res.status).toBe(403)
    }
  })

  it('returns 401 without a session', async () => {
    expect((await request(app).get('/api/team/promotion-candidates')).status).toBe(401)
  })
})

describe('US-06 PATCH /api/members/:id/role', () => {
  it('returns 400 for an invalid role', async () => {
    const res = await setRole(LEAD, users.get(AUTHOR)!, 'admin')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Invalid role' })
    expect(await roleOf(AUTHOR)).toBe('pr_author')
  })

  it('returns 401 without a session and 403 for a non-Lead', async () => {
    expect((await request(app).patch(`/api/members/${users.get(AUTHOR)}/role`).send({ role: 'reviewer' })).status).toBe(401)
    expect((await setRole(REVIEWER, users.get(AUTHOR)!, 'reviewer')).status).toBe(403)
    expect(await roleOf(AUTHOR)).toBe('pr_author')
  })

  it('returns 404 for an unknown member, a non-member user and a malformed id', async () => {
    await createUser(OUTSIDER, 'outsider', null)
    for (const id of [99999, users.get(OUTSIDER)!, 'abc']) {
      const res = await setRole(LEAD, id, 'reviewer')
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ error: 'Member not found' })
    }
  })

  it('returns 409 when the change would remove the last Lead', async () => {
    const res = await setRole(LEAD, users.get(LEAD)!, 'reviewer')
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'A team needs at least one Lead' })
    expect(await roleOf(LEAD)).toBe('lead')
  })

  it('lets a Lead step down once there is another Lead', async () => {
    expect((await setRole(LEAD, users.get(REVIEWER)!, 'lead')).status).toBe(200)
    expect((await setRole(LEAD, users.get(LEAD)!, 'reviewer')).status).toBe(200)
    expect(await roleOf(LEAD)).toBe('reviewer')
  })
})
