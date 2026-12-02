import { beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import { ForgottenPrList } from '../client/src/components/ForgottenPrs'
import type { ForgottenPr, Role } from 'shared'

const HOUR_MS = 60 * 60 * 1000
const ago = (h: number) => new Date(Date.now() - h * HOUR_MS - 60_000)
interface User { id: number; githubId: number; cookie: string }
let teamId: number
let visible: number
let hidden: number
let users: Record<Role, User>
let reviewer2: User
let seq = 0

async function makeUser(role: Role, githubId: number, label = role): Promise<User> {
  const { rows: [user] } = await pool.query<{ id: string }>(
    `INSERT INTO users (login, github_id, github_token_enc)
     VALUES ($1, $2, $3) RETURNING id`,
    [label, githubId, encrypt('test-token')],
  )
  await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, user.id, role])
  const cookie = `forgotten-${githubId}`
  await pool.query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')", [cookie, user.id])
  return { id: Number(user.id), githubId, cookie }
}

async function makePr(o: {
  author?: number; repo?: number; draft?: boolean; state?: 'open' | 'merged' | 'closed';
  mergeable?: boolean | null; checks?: 'success' | 'failure' | 'pending' | 'none'
} = {}): Promise<number> {
  const { rows: [p] } = await pool.query<{ id: string }>(
    `INSERT INTO pull_requests
       (repo_id, number, title, author_github_id, state, is_draft, lines_changed,
        last_activity_at, github_updated_at, mergeable, behind_by, base_ref, checks_state)
     VALUES ($1, $2, $3, $4, $5, $6, 42, now(), now(), $7, 0, 'main', $8)
     RETURNING id`,
    [o.repo ?? visible, ++seq, `Forgotten PR ${seq}`, o.author ?? users.pr_author.githubId,
      o.state ?? 'open', o.draft ?? false, o.mergeable === undefined ? true : o.mergeable, o.checks ?? 'success'],
  )
  return Number(p.id)
}

async function review(prId: number, reviewerId: number, state: 'approved' | 'changes_requested' | 'commented', hours: number) {
  await pool.query('INSERT INTO reviews (pr_id, reviewer_github_id, state, submitted_at) VALUES ($1, $2, $3, $4)',
    [prId, reviewerId, state, ago(hours)])
}

async function getMine(role: Role = 'pr_author') {
  return request(app).get('/api/my-prs/forgotten').set('Cookie', `session=${users[role].cookie}`)
}
async function getTeam(role: Role = 'lead', repoId?: number) {
  return request(app).get('/api/team/forgotten')
    .query(repoId === undefined ? {} : { repoId })
    .set('Cookie', `session=${users[role].cookie}`)
}

beforeEach(async () => {
  await pool.query(`TRUNCATE TABLE webhook_events, file_touches, pr_files, reviews, review_requests,
    pull_requests, repo_access, repos, sessions, members, users, teams RESTART IDENTITY CASCADE`)
  const { rows: [team] } = await pool.query<{ id: string }>("INSERT INTO teams (name) VALUES ('US27 Test') RETURNING id")
  teamId = Number(team.id)
  users = {
    pr_author: await makeUser('pr_author', 811001),
    reviewer: await makeUser('reviewer', 811002),
    lead: await makeUser('lead', 811003),
  }
  reviewer2 = await makeUser('reviewer', 811004, 'reviewer2')
  const { rows: [v] } = await pool.query<{ id: string }>(
    `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status)
     VALUES ($1, 82301, 'forgotten-org', 'visible', 'secret', 'connected', 'ok') RETURNING id`, [teamId])
  const { rows: [h] } = await pool.query<{ id: string }>(
    `INSERT INTO repos (team_id, github_repo_id, owner, name, webhook_secret_enc, status, sync_status)
     VALUES ($1, 82302, 'forgotten-org', 'hidden', 'secret', 'connected', 'ok') RETURNING id`, [teamId])
  visible = Number(v.id)
  hidden = Number(h.id)
  for (const user of Object.values(users)) {
    await pool.query('INSERT INTO repo_access (user_id, repo_id, checked_at) VALUES ($1, $2, now())', [user.id, visible])
  }
})

describe('US-27 forgotten approved PRs', () => {
  it('US-27 AC1: 30h old green approved PR appears with hours and ISO approval time', async () => {
    const prId = await makePr()
    await review(prId, users.reviewer.githubId, 'approved', 30)
    const response = await getMine()
    expect(response.status).toBe(200)
    const items = response.body as ForgottenPr[]
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: prId, authorLogin: 'pr_author', hoursSinceApproval: 30 })
    expect(items[0].approvedAt).toMatch(/Z$/)
    const html = renderToStaticMarkup(createElement(ForgottenPrList, { items }))
    expect(html).toContain('Forgotten PR')
    expect(html).toContain('30h')
  })

  it('US-27 AC2: approval only 10 hours ago does not qualify', async () => {
    const prId = await makePr()
    await review(prId, users.reviewer.githubId, 'approved', 10)
    const response = await getMine()
    expect(response.status).toBe(200)
    expect(response.body).toEqual([])
  })

  it('US-27: the 24-hour approval boundary includes 24h plus a minute, excludes 23h', async () => {
    const older = await makePr()
    const newer = await makePr()
    await review(older, users.reviewer.githubId, 'approved', 24)
    await review(newer, users.reviewer.githubId, 'approved', 23)
    const response = await getMine()
    expect(response.status).toBe(200)
    expect(response.body.map((item: ForgottenPr) => item.id)).toEqual([older])
    expect(response.body[0].hoursSinceApproval).toBe(24)
  })

  it('US-27 AC3: a second reviewer with outstanding changes prevents listing', async () => {
    const prId = await makePr()
    await review(prId, users.reviewer.githubId, 'approved', 30)
    await review(prId, reviewer2.githubId, 'changes_requested', 25)
    expect((await getMine()).body).toEqual([])
  })

  it('US-27 AC4: failed/pending checks, conflict, draft or closed PR do not qualify', async () => {
    for (const options of [
      { checks: 'failure' as const }, { checks: 'pending' as const },
      { mergeable: false }, { mergeable: null }, { draft: true },
      { state: 'merged' as const }, { state: 'closed' as const },
    ]) {
      const id = await makePr(options)
      await review(id, users.reviewer.githubId, 'approved', 50)
    }
    expect((await getMine()).body).toEqual([])
  })

  it('US-27 AC5: Reviewer and PR Author get 403 for team endpoint', async () => {
    expect((await getTeam('reviewer')).status).toBe(403)
    expect((await getTeam('pr_author')).status).toBe(403)
    expect((await getTeam('lead')).status).toBe(200)
  })

  it('US-27: latest decision wins: change-request followed by same-reviewer approval is listed', async () => {
    const prId = await makePr({ checks: 'none' })
    await review(prId, users.reviewer.githubId, 'changes_requested', 50)
    await review(prId, users.reviewer.githubId, 'approved', 30)
    await review(prId, users.reviewer.githubId, 'commented', 1)
    const response = await getMine()
    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(1)
    expect(response.body[0].hoursSinceApproval).toBe(30)
  })

  it('US-27: reviewer later requests changes after approval, so PR does not qualify', async () => {
    const prId = await makePr()
    await review(prId, users.reviewer.githubId, 'approved', 40)
    await review(prId, users.reviewer.githubId, 'changes_requested', 25)
    expect((await getMine()).body).toEqual([])
  })

  it('US-27: My PRs is author-only; Lead team endpoint requires repo access', async () => {
    const mine = await makePr()
    const other = await makePr({ author: users.reviewer.githubId })
    const secret = await makePr({ repo: hidden })
    for (const id of [mine, other, secret]) await review(id, reviewer2.githubId, 'approved', 30)
    expect((await getMine()).body.map((x: ForgottenPr) => x.id)).toEqual([mine])
    const all = await getTeam()
    expect(all.status).toBe(200)
    expect(all.body.map((x: ForgottenPr) => x.id).sort()).toEqual([mine, other].sort())
    expect((await getTeam('lead', hidden)).status).toBe(403)
    expect((await getTeam('lead', visible)).body).toHaveLength(2)
  })

  it('US-27: no session gets 401 for both endpoints; malformed repoId returns 400', async () => {
    expect((await request(app).get('/api/my-prs/forgotten')).status).toBe(401)
    expect((await request(app).get('/api/team/forgotten')).status).toBe(401)
    for (const suffix of ['?repoId=abc','?repoId=0','?repoId=-1','?repoId=9007199254740993']) {
      const res = await request(app).get('/api/team/forgotten'+suffix)
        .set('Cookie', `session=${users.lead.cookie}`)
      expect(res.status).toBe(400)
    }
  })
})
