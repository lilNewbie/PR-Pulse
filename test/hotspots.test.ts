import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import type { HotspotItem, Role } from 'shared'

// ─── helpers ─────────────────────────────────────────────────────────────────

type Session = { userId: number; sessionId: string }

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()

async function setup(): Promise<{ repoId: number; otherRepoId: number; sessions: Record<Role, Session> }> {
  const { rows: [team] } = await pool.query<{ id: number }>(
    "INSERT INTO teams (name) VALUES ('Hotspot Team') RETURNING id",
  )
  const teamId = team.id

  async function makeUser(role: Role, githubId: number, login: string): Promise<Session> {
    const { rows: [user] } = await pool.query<{ id: number }>(
      'INSERT INTO users (github_id, login, github_token_enc) VALUES ($1, $2, $3) RETURNING id',
      [githubId, login, encrypt('fake-token')],
    )
    const userId = user.id
    await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, userId, role])
    const sessionId = `hs-${login}-${userId}`
    await pool.query(
      "INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')",
      [sessionId, userId],
    )
    return { userId, sessionId }
  }

  const lead     = await makeUser('lead',      70001, 'hs_lead')
  const reviewer = await makeUser('reviewer',  70002, 'hs_reviewer')
  const prAuthor = await makeUser('pr_author', 70003, 'hs_author')

  async function makeRepo(githubRepoId: number): Promise<number> {
    const { rows: [repo] } = await pool.query<{ id: string }>(
      `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status, connected_by)
       VALUES ($1, $2, 'hs-org', $3, $4, 'connected', 'ok', $5) RETURNING id`,
      [teamId, githubRepoId, `hs-repo-${githubRepoId}`, encrypt('secret'), lead.userId],
    )
    return Number(repo.id)
  }

  const repoId      = await makeRepo(77001)
  const otherRepoId = await makeRepo(77002)

  // grant access to reviewer and lead on primary repo only
  for (const { userId } of [lead, reviewer]) {
    await pool.query(
      'INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())',
      [userId, repoId],
    )
  }
  // pr_author has no repo_access on either repo

  return { repoId, otherRepoId, sessions: { lead, reviewer, pr_author: prAuthor } }
}

async function insertPr(
  repoId: number,
  num: number,
  opts: { state?: 'open' | 'merged'; isDraft?: boolean; authorGithubId?: number },
): Promise<number> {
  const { state = 'open', isDraft = false, authorGithubId = 99999 } = opts
  const { rows: [row] } = await pool.query<{ id: string }>(
    `INSERT INTO pull_requests
       (repo_id, number, title, author_github_id, state, is_draft,
        lines_changed, last_activity_at, github_updated_at, behind_by, base_ref)
     VALUES ($1, $2, $3, $4, $5, $6, 10, now(), now(), 0, 'main')
     RETURNING id`,
    [repoId, num, `PR ${num}`, authorGithubId, state, isDraft],
  )
  return Number(row.id)
}

async function insertPrFile(prId: number, path: string): Promise<void> {
  await pool.query(
    'INSERT INTO pr_files (pr_id, path) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [prId, path],
  )
}

async function insertDeployment(
  repoId: number,
  status: 'failed' | 'success',
  createdAt: string,
): Promise<number> {
  const { rows: [row] } = await pool.query<{ id: string }>(
    `INSERT INTO deployments (repo_id, sha, environment, status, source, created_at)
     VALUES ($1, gen_random_uuid()::text, 'staging', $2, 'webhook', $3) RETURNING id`,
    [repoId, status, createdAt],
  )
  return Number(row.id)
}

async function linkPrToDeployment(deploymentId: number, prId: number): Promise<void> {
  await pool.query(
    'INSERT INTO deployment_prs (deployment_id, pr_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [deploymentId, prId],
  )
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe('US-22 Regression hotspots', () => {
  let repoId: number
  let otherRepoId: number
  let sessions: Record<Role, Session>

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE TABLE deployment_prs, deployments, file_touches, pr_files,
        reviews, review_requests, pull_requests, repo_access, repos,
        sessions, members, users, teams
      RESTART IDENTITY CASCADE
    `)
    ;({ repoId, otherRepoId, sessions } = await setup())
  })

  afterEach(async () => {
    await pool.query(`
      TRUNCATE TABLE deployment_prs, deployments, file_touches, pr_files,
        reviews, review_requests, pull_requests, repo_access, repos,
        sessions, members, users, teams
      RESTART IDENTITY CASCADE
    `)
  })

  it('US-22 AC1: failed deploy 3 days ago → open PR touching that file is flagged', async () => {
    // A merged PR shipped src/auth/session.ts, linked to a failed deploy 3 days ago
    const shippedPrId = await insertPr(repoId, 1, { state: 'merged' })
    await insertPrFile(shippedPrId, 'src/auth/session.ts')
    const deployId = await insertDeployment(repoId, 'failed', daysAgo(3))
    await linkPrToDeployment(deployId, shippedPrId)

    // An open PR that also changes that file
    const openPrId = await insertPr(repoId, 2, { state: 'open' })
    await insertPrFile(openPrId, 'src/auth/session.ts')

    const res = await request(app)
      .get('/api/hotspots')
      .set('Cookie', `session=${sessions.reviewer.sessionId}`)

    expect(res.status).toBe(200)
    const items: HotspotItem[] = res.body
    const item = items.find((i) => i.prId === openPrId)
    expect(item).toBeDefined()
    expect(item!.reasons.length).toBeGreaterThanOrEqual(1)
    expect(item!.reasons[0].path).toBe('src/auth/session.ts')
    expect(item!.reasons[0].deploymentId).toBe(deployId)
    expect(item!.reasons[0].environment).toBe('staging')
  })

  it('US-22 AC2: failed deploy 15 days ago → PR is not flagged', async () => {
    const shippedPrId = await insertPr(repoId, 3, { state: 'merged' })
    await insertPrFile(shippedPrId, 'src/auth/session.ts')
    const deployId = await insertDeployment(repoId, 'failed', daysAgo(15))
    await linkPrToDeployment(deployId, shippedPrId)

    const openPrId = await insertPr(repoId, 4, { state: 'open' })
    await insertPrFile(openPrId, 'src/auth/session.ts')

    const res = await request(app)
      .get('/api/hotspots')
      .set('Cookie', `session=${sessions.reviewer.sessionId}`)

    expect(res.status).toBe(200)
    const items: HotspotItem[] = res.body
    expect(items.find((i) => i.prId === openPrId)).toBeUndefined()
  })

  it('US-22 AC3: PR that changes no hot file has no badge', async () => {
    // Hot file setup
    const shippedPrId = await insertPr(repoId, 5, { state: 'merged' })
    await insertPrFile(shippedPrId, 'src/auth/session.ts')
    const deployId = await insertDeployment(repoId, 'failed', daysAgo(3))
    await linkPrToDeployment(deployId, shippedPrId)

    // Open PR that touches a completely different file
    const openPrId = await insertPr(repoId, 6, { state: 'open' })
    await insertPrFile(openPrId, 'src/unrelated/other.ts')

    const res = await request(app)
      .get('/api/hotspots')
      .set('Cookie', `session=${sessions.reviewer.sessionId}`)

    expect(res.status).toBe(200)
    const items: HotspotItem[] = res.body
    expect(items.find((i) => i.prId === openPrId)).toBeUndefined()
  })

  it('US-22 AC4: hot file in an inaccessible repo is not returned', async () => {
    // otherRepoId — the reviewer has NO repo_access to it
    const shippedPrId = await insertPr(otherRepoId, 7, { state: 'merged' })
    await insertPrFile(shippedPrId, 'src/secret/file.ts')
    const deployId = await insertDeployment(otherRepoId, 'failed', daysAgo(3))
    await linkPrToDeployment(deployId, shippedPrId)

    const openPrId = await insertPr(otherRepoId, 8, { state: 'open' })
    await insertPrFile(openPrId, 'src/secret/file.ts')

    const res = await request(app)
      .get('/api/hotspots')
      .set('Cookie', `session=${sessions.reviewer.sessionId}`)

    expect(res.status).toBe(200)
    const items: HotspotItem[] = res.body
    expect(items.find((i) => i.prId === openPrId)).toBeUndefined()
  })

  it('US-22 AC5: draft PR touching a hot file is not returned', async () => {
    const shippedPrId = await insertPr(repoId, 9, { state: 'merged' })
    await insertPrFile(shippedPrId, 'src/auth/session.ts')
    const deployId = await insertDeployment(repoId, 'failed', daysAgo(3))
    await linkPrToDeployment(deployId, shippedPrId)

    const draftPrId = await insertPr(repoId, 10, { state: 'open', isDraft: true })
    await insertPrFile(draftPrId, 'src/auth/session.ts')

    const res = await request(app)
      .get('/api/hotspots')
      .set('Cookie', `session=${sessions.reviewer.sessionId}`)

    expect(res.status).toBe(200)
    const items: HotspotItem[] = res.body
    expect(items.find((i) => i.prId === draftPrId)).toBeUndefined()
  })

  it('US-22 AC1 (401): no session returns 401', async () => {
    const res = await request(app).get('/api/hotspots')
    expect(res.status).toBe(401)
  })
})
