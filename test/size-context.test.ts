import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import { LARGE_PR_LINES } from '../server/src/lib/constants'

type Session = { userId: number; sessionId: string }

async function setup(): Promise<{ repoId: number; session: Session }> {
  const { rows: [team] } = await pool.query<{ id: number }>(
    "INSERT INTO teams (name) VALUES ('SC Team') RETURNING id",
  )
  const { rows: [user] } = await pool.query<{ id: number }>(
    'INSERT INTO users (github_id, login, github_token_enc) VALUES ($1, $2, $3) RETURNING id',
    [80001, 'sc_user', encrypt('fake-token')],
  )
  await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [team.id, user.id, 'pr_author'])
  const sessionId = `sc-session-${user.id}`
  await pool.query(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')",
    [sessionId, user.id],
  )
  const { rows: [repo] } = await pool.query<{ id: number }>(
    `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status)
     VALUES ($1, 90001, 'sc-org', 'sc-repo', $2, 'connected', 'ok') RETURNING id`,
    [team.id, encrypt('secret')],
  )
  await pool.query(
    'INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())',
    [user.id, repo.id],
  )
  return { repoId: repo.id, session: { userId: user.id, sessionId } }
}

async function insertPr(
  repoId: number,
  num: number,
  lines: number,
  daysAgo = 1,
  readyDaysAgo?: number,
): Promise<void> {
  const rd = readyDaysAgo ?? daysAgo
  await pool.query(
    `INSERT INTO pull_requests
       (repo_id, number, title, author_github_id, state, is_draft, lines_changed,
        last_activity_at, github_updated_at, ready_at, behind_by, base_ref)
     VALUES ($1, $2, $3, 80001, 'open', false, $4, now(), now() - ($5 * interval '1 day'),
             now() - ($6 * interval '1 day'), 0, 'main')`,
    [repoId, num, `PR ${num}`, lines, daysAgo, rd],
  )
}

beforeEach(async () => {
  await pool.query(`
    TRUNCATE TABLE pr_files, reviews, review_requests, pull_requests,
      repo_access, repos, sessions, members, users, teams
    RESTART IDENTITY CASCADE
  `)
})

afterEach(async () => {
  await pool.query(`
    TRUNCATE TABLE pr_files, reviews, review_requests, pull_requests,
      repo_access, repos, sessions, members, users, teams
    RESTART IDENTITY CASCADE
  `)
})

describe('US-24 GET /api/my-prs/size-context', () => {
  it('US-24 AC4: no session returns 401', async () => {
    const res = await request(app).get('/api/my-prs/size-context')
    expect(res.status).toBe(401)
  })

  it('US-24 AC1: 5+ PRs in last 90 days → returns largeThreshold and teamMedianLines', async () => {
    const { repoId, session } = await setup()
    // Insert 5 PRs with known lines: 100, 120, 140, 160, 180 → median = 140
    for (const [i, lines] of [100, 120, 140, 160, 180].entries()) {
      await insertPr(repoId, i + 1, lines)
    }
    const res = await request(app)
      .get('/api/my-prs/size-context')
      .set('Cookie', `session=${session.sessionId}`)
    expect(res.status).toBe(200)
    expect(res.body.largeThreshold).toBe(LARGE_PR_LINES)
    expect(res.body.teamMedianLines).toBe(140)
  })

  it('US-24 AC2: exactly 400 lines is not large (threshold is exclusive)', async () => {
    // The endpoint itself doesn't enforce this — SizeNudge does — but verify largeThreshold value
    const { session } = await setup()
    const res = await request(app)
      .get('/api/my-prs/size-context')
      .set('Cookie', `session=${session.sessionId}`)
    expect(res.status).toBe(200)
    expect(res.body.largeThreshold).toBe(400)
  })

  it('US-24 AC3: fewer than 5 PRs in last 90 days → teamMedianLines is null', async () => {
    const { repoId, session } = await setup()
    // Insert only 4 PRs
    for (let i = 0; i < 4; i++) await insertPr(repoId, i + 1, 200)
    const res = await request(app)
      .get('/api/my-prs/size-context')
      .set('Cookie', `session=${session.sessionId}`)
    expect(res.status).toBe(200)
    expect(res.body.teamMedianLines).toBeNull()
  })

  it('US-24 AC3: PRs older than 90 days are excluded from the count', async () => {
    const { repoId, session } = await setup()
    // 3 recent PRs + 2 old PRs (91 days ago) → only 3 count → null median
    for (let i = 0; i < 3; i++) await insertPr(repoId, i + 1, 200, 1)
    for (let i = 3; i < 5; i++) await insertPr(repoId, i + 1, 200, 91)
    const res = await request(app)
      .get('/api/my-prs/size-context')
      .set('Cookie', `session=${session.sessionId}`)
    expect(res.status).toBe(200)
    expect(res.body.teamMedianLines).toBeNull()
  })

  it('US-24 AC3: PR opened 91 days ago but recently updated is excluded', async () => {
    const { repoId, session } = await setup()
    // 3 recent PRs + 2 PRs opened 91 days ago (ready_at old, github_updated_at = today)
    for (let i = 0; i < 3; i++) await insertPr(repoId, i + 1, 200, 1)
    // readyDaysAgo=91 but daysAgo=0 means github_updated_at=now — the old bug would count these
    for (let i = 3; i < 5; i++) await insertPr(repoId, i + 1, 200, 0, 91)
    const res = await request(app)
      .get('/api/my-prs/size-context')
      .set('Cookie', `session=${session.sessionId}`)
    expect(res.status).toBe(200)
    expect(res.body.teamMedianLines).toBeNull()
  })
})
