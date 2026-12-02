import { beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import { KnowledgeSiloList } from '../client/src/components/KnowledgeSilos'
import type { SiloArea } from 'shared'

let lead: string
let reviewer: string
let author: string
let visible: number
let hidden: number
let separate: number
let seq = 0

async function makeUser(teamId: number, login: string, githubId: number, role: string) {
  const { rows: [u] } = await pool.query<{ id: string }>(
    'INSERT INTO users (login, github_id, github_token_enc) VALUES ($1, $2, $3) RETURNING id',
    [login, githubId, encrypt('test-token')],
  )
  await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, u.id, role])
  const session = `silo-${login}`
  await pool.query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')", [session, u.id])
  return { session, id: Number(u.id) }
}

async function repo(teamId: number, name: string, status = 'connected') {
  const { rows: [r] } = await pool.query<{ id: string }>(
    `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status)
     VALUES ($1, $2, 'silo-org', $3, 'secret', $4, 'ok') RETURNING id`,
    [teamId, 800000 + ++seq, name, status],
  )
  return Number(r.id)
}

async function touch(repoId: number, path: string, login: string, hoursAgo: number, sha?: string) {
  await pool.query(
    `INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at)
     VALUES ($1, $2, $3, $4, now() - $5::double precision * interval '1 hour')`,
    [repoId, path, login, sha ?? `silo-test-sha-${++seq}`, hoursAgo],
  )
}

async function get(repoId?: number, cookie = lead) {
  return request(app).get('/api/team/knowledge-silos')
    .query(repoId === undefined ? {} : { repoId })
    .set('Cookie', `session=${cookie}`)
}

beforeEach(async () => {
  await pool.query(`TRUNCATE TABLE webhook_events, file_touches, pr_files, reviews, review_requests,
    pull_requests, repo_access, repos, sessions, members, users, teams RESTART IDENTITY CASCADE`)
  const { rows: [t] } = await pool.query<{ id: string }>("INSERT INTO teams (name) VALUES ('US28 Test') RETURNING id")
  const l = await makeUser(Number(t.id), 'silo-lead', 777001, 'lead')
  const r = await makeUser(Number(t.id), 'silo-reviewer', 777002, 'reviewer')
  const a = await makeUser(Number(t.id), 'silo-author', 777003, 'pr_author')
  lead = l.session
  reviewer = r.session
  author = a.session
  visible = await repo(Number(t.id), 'visible')
  hidden = await repo(Number(t.id), 'hidden')
  separate = await repo(Number(t.id), 'connecting', 'connecting')
  await pool.query('INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())', [l.id, visible])
  await pool.query('INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())', [l.id, separate])
})

describe('US-28 knowledge-silo map', () => {
  it('US-28 AC1: twelve commits by one contributor show the area, person, count and last date', async () => {
    for (let i = 0; i < 12; i++) await touch(visible, `src/billing/file${i}.ts`, 'DevOne', i + 1)
    const res = await get(visible)
    expect(res.status).toBe(200)
    const items = res.body as SiloArea[]
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ area: 'src/billing', onlyContributor: 'DevOne', commits: 12 })
    expect(new Date(items[0].lastCommitAt).getTime()).toBeGreaterThan(Date.now() - 3 * 3600_000)
    const html = renderToStaticMarkup(createElement(KnowledgeSiloList, { items }))
    expect(html).toContain('Only one person has worked in')
    expect(html).toContain('src/billing')
    expect(html).toContain('DevOne')
    expect(html).toContain('12')
  })

  it('US-28 AC2: two distinct non-bot contributors do not form a silo', async () => {
    for (let i = 0; i < 6; i++) await touch(visible, 'src/shared/index.ts', 'DevOne', i + 1)
    await touch(visible, 'src/shared/other.ts', 'DevTwo', 2)
    const res = await get(visible)
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('US-28 AC3: four distinct commits do not meet the five-commit threshold', async () => {
    for (let i = 0; i < 4; i++) await touch(visible, 'src/payments/pay.ts', 'DevOne', i + 1)
    const res = await get(visible)
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('US-28 AC4: commits older than 180 days do not count', async () => {
    for (let i = 0; i < 8; i++) await touch(visible, 'src/archive/dead.ts', 'DevOne', 181 * 24 + i)
    for (let i = 0; i < 4; i++) await touch(visible, 'src/archive/recent.ts', 'DevOne', i + 1)
    const res = await get(visible)
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('US-28: 179-day commits count, while 181-day commits do not', async () => {
    for (let i = 0; i < 4; i++) await touch(visible, 'src/recent/one.ts', 'DevOne', 179 * 24)
    await touch(visible, 'src/recent/two.ts', 'DevOne', 1)
    for (let i = 0; i < 8; i++) await touch(visible, 'src/too-old/archive.ts', 'DevOne', 181 * 24)
    const response = await get(visible)
    expect(response.status).toBe(200)
    // The four 179-day commits and one recent commit meet the five-commit minimum.
    expect(response.body.map((item: SiloArea) => item.area)).toEqual(['src/recent'])
    expect(response.body[0].commits).toBe(5)
  })

  it('US-28 AC5: no session 401; Reviewer/PR Author 403; Lead 200', async () => {
    expect((await request(app).get(`/api/team/knowledge-silos?repoId=${visible}`)).status).toBe(401)
    expect((await get(visible, reviewer)).status).toBe(403)
    expect((await get(visible, author)).status).toBe(403)
    expect((await get(visible)).status).toBe(200)
  })

  it('US-28: invalid/missing repoId is 400; inaccessible and unknown repos return 403', async () => {
    for (const q of ['', '?repoId=abc', '?repoId=0', '?repoId=-1', '?repoId=9007199254740993']) {
      expect((await request(app).get(`/api/team/knowledge-silos${q}`).set('Cookie', `session=${lead}`)).status).toBe(400)
    }
    expect((await get(hidden)).status).toBe(403)
    expect((await get(999999)).status).toBe(403)
  })

  it('US-28: connected repo only, case-insensitive distinct authors, bots excluded, commits counted once', async () => {
    for (let i = 0; i < 5; i++) await touch(visible, 'src/ops/service.ts', i % 2 ? 'devone' : 'DevOne', i + 1)
    await touch(visible, 'src/ops/config.ts', 'DevOne', 1, 'silo-test-sha-reused')
    await touch(visible, 'src/ops/other.ts', 'DevOne', 2, 'silo-test-sha-reused')
    await touch(visible, 'src/ops/robot.ts', 'automation[bot]', 1)
    await touch(separate, 'src/secret/item.ts', 'DevOne', 1)
    const response = await get(visible)
    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(1)
    expect(response.body[0]).toMatchObject({ area: 'src/ops', commits: 6 })
    const disconnected = await get(separate)
    expect(disconnected.status).toBe(200)
    expect(disconnected.body).toEqual([])
  })
})
