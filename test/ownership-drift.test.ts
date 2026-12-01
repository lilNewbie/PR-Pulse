import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import nock from 'nock'
import app from '../server/src/app'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'
import { clearOwnershipCache } from '../server/src/modules/ownership'
import { computeDriftRules, parseCodeowners, teamOwners } from '../server/src/modules/ownership/codeowners'
import type { DriftResponse } from 'shared'

const GITHUB_API = 'https://api.github.com'
const TOKEN = 'lead-token'

const LEAD = 5001
const REVIEWER = 5002

let teamId: number
let repoId: number
let hiddenRepoId: number
const users = new Map<number, number>() // github id -> user id

const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 3600_000)

async function createUser(githubId: number, login: string, role: string) {
  const { rows } = await pool.query<{ id: string }>(
    'INSERT INTO users (github_id, login, github_token_enc) VALUES ($1, $2, $3) RETURNING id',
    [githubId, login, encrypt(TOKEN)],
  )
  users.set(githubId, Number(rows[0].id))
  await pool.query('INSERT INTO members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, rows[0].id, role])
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

async function touch(login: string, path: string, at: Date, sha = `${login}-${path}-${at.getTime()}`) {
  await pool.query(
    'INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at) VALUES ($1, $2, $3, $4, $5)',
    [repoId, path, login, sha, at],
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

function getDrift(cookie: string | null, query = `?repoId=${repoId}`) {
  const req = request(app).get(`/api/team/ownership-drift${query}`)
  return cookie ? req.set('Cookie', cookie) : req
}

function contents(path: string) {
  return nock(GITHUB_API, { reqheaders: { authorization: `Bearer ${TOKEN}` } }).get(`/repos/acme/api/contents/${path}`)
}

// GitHub's contents API returns the file base64-encoded.
function serveCodeowners(text: string, path = '.github/CODEOWNERS') {
  return contents(path).reply(200, {
    type: 'file',
    path,
    encoding: 'base64',
    content: Buffer.from(text).toString('base64'),
  })
}

async function driftAsLead(): Promise<DriftResponse> {
  const res = await getDrift(await sessionFor(LEAD))
  expect(res.status).toBe(200)
  return res.body
}

describe('US-30 CODEOWNERS parser', () => {
  it('skips comments and blank lines, keeps every owner, separates team owners', () => {
    const entries = parseCodeowners(
      [
        '# Global owners',
        '',
        '*   @lead-li',
        'src/billing/   @sam @Priya   # payments code',
        '/docs/ @org/writers @dana',
        'scripts/ ops@example.com',
        '   ',
      ].join('\n'),
    )
    expect(entries).toEqual([
      { pattern: '*', users: ['lead-li'], teams: [] },
      { pattern: 'src/billing/', users: ['sam', 'Priya'], teams: [] },
      { pattern: '/docs/', users: ['dana'], teams: ['@org/writers'] },
      { pattern: 'scripts/', users: [], teams: [] },
    ])
    expect(teamOwners(entries)).toEqual(['@org/writers'])
  })

  it('handles Windows line endings', () => {
    expect(parseCodeowners('a/ @x\r\nb/ @y\r\n')).toEqual([
      { pattern: 'a/', users: ['x'], teams: [] },
      { pattern: 'b/', users: ['y'], teams: [] },
    ])
  })

  it('matches gitignore-style, case-insensitively by login, and lists drifted rules first', () => {
    const now = new Date('2026-12-01T00:00:00Z')
    const touches = new Map([
      ['sam', [{ path: 'src/billing/invoice.ts', lastTouchAt: new Date('2026-11-01T00:00:00Z') }]],
      ['dana', [{ path: 'other/src/billing/x.ts', lastTouchAt: new Date('2026-11-20T00:00:00Z') }]],
    ])
    const rules = computeDriftRules(parseCodeowners('src/billing/ @Sam @dana\n*.md @sam'), touches, now, 180)
    expect(rules).toEqual([
      // "src/billing/" is anchored: other/src/billing doesn't match.
      { pattern: 'src/billing/', owner: 'dana', lastTouchAt: null, drifted: true },
      // Sam never touched a .md file.
      { pattern: '*.md', owner: 'sam', lastTouchAt: null, drifted: true },
      { pattern: 'src/billing/', owner: 'Sam', lastTouchAt: '2026-11-01T00:00:00.000Z', drifted: false },
    ])
  })
})

describe('US-30 GET /api/team/ownership-drift', () => {
  beforeEach(async () => {
    await pool.query(
      'TRUNCATE TABLE file_touches, repo_access, repos, sessions, members, users, teams RESTART IDENTITY CASCADE',
    )
    users.clear()
    clearOwnershipCache()
    nock.disableNetConnect()
    nock.enableNetConnect(/127\.0\.0\.1|localhost/)

    const { rows } = await pool.query<{ id: number }>("INSERT INTO teams (name) VALUES ('Acme') RETURNING id")
    teamId = rows[0].id
    await createUser(LEAD, 'lead-li', 'lead')
    await createUser(REVIEWER, 'rev-ray', 'reviewer')
    repoId = await createRepo(101, 'api')
    hiddenRepoId = await createRepo(102, 'secret')
    await grantAccess(LEAD, repoId)
    await grantAccess(REVIEWER, repoId)
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  it("US-30 AC1: an owner who last touched the code 200 days ago is drifted, with the date", async () => {
    const lastTouch = daysAgo(200)
    await touch('sam', 'src/billing/invoice.ts', lastTouch)
    serveCodeowners('src/billing/ @sam\n')

    const body = await driftAsLead()
    expect(body).toEqual({
      repo: 'acme/api',
      codeownersPath: '.github/CODEOWNERS',
      rules: [{ pattern: 'src/billing/', owner: 'sam', lastTouchAt: lastTouch.toISOString(), drifted: true }],
      teamOwnersSkipped: [],
    })
  })

  it('US-30 AC2: an owner who touched a matching file last month is not drifted', async () => {
    await touch('sam', 'src/billing/invoice.ts', daysAgo(200), 'old')
    const recent = daysAgo(30)
    await touch('Sam', 'src/billing/tax/rates.ts', recent, 'new')
    serveCodeowners('src/billing/ @sam\n')

    const body = await driftAsLead()
    expect(body.rules).toEqual([
      { pattern: 'src/billing/', owner: 'sam', lastTouchAt: recent.toISOString(), drifted: false },
    ])
  })

  it('US-30 AC3: a team owner is listed under team owners skipped, not checked', async () => {
    serveCodeowners('src/payments/ @org/payments\nsrc/billing/ @sam @org/payments\n')

    const body = await driftAsLead()
    expect(body.teamOwnersSkipped).toEqual(['@org/payments'])
    expect(body.rules.map((rule) => rule.owner)).toEqual(['sam'])
  })

  it('US-30 AC4: no CODEOWNERS in any of the three locations returns a null path and no rules', async () => {
    const scopes = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'].map((path) =>
      contents(path).reply(404, { message: 'Not Found' }),
    )

    const body = await driftAsLead()
    expect(body).toEqual({ repo: 'acme/api', codeownersPath: null, rules: [], teamOwnersSkipped: [] })
    scopes.forEach((scope) => expect(scope.isDone()).toBe(true))
  })

  it('reads the first CODEOWNERS found, in design order', async () => {
    contents('.github/CODEOWNERS').reply(404, { message: 'Not Found' })
    serveCodeowners('* @sam\n', 'CODEOWNERS')
    const docs = contents('docs/CODEOWNERS').reply(200, {})

    const body = await driftAsLead()
    expect(body.codeownersPath).toBe('CODEOWNERS')
    expect(docs.isDone()).toBe(false)
  })

  it('caches the CODEOWNERS read per repo, but recomputes drift from new touches', async () => {
    const scope = serveCodeowners('src/billing/ @sam\n')
    expect((await driftAsLead()).rules[0].drifted).toBe(true)

    await touch('sam', 'src/billing/invoice.ts', daysAgo(1))
    // nock would fail the request if GitHub were called again.
    expect((await driftAsLead()).rules[0].drifted).toBe(false)
    expect(scope.isDone()).toBe(true)
  })

  it('US-30 AC5: GitHub unreachable returns 502', async () => {
    contents('.github/CODEOWNERS').replyWithError('connect ETIMEDOUT')

    const res = await getDrift(await sessionFor(LEAD))
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ error: "Couldn't reach GitHub, try again" })
  })

  it('US-30 AC5: a GitHub server error returns 502 and is not cached', async () => {
    contents('.github/CODEOWNERS').reply(503)
    expect((await getDrift(await sessionFor(LEAD))).status).toBe(502)

    serveCodeowners('* @sam\n')
    expect((await getDrift(await sessionFor(LEAD))).status).toBe(200)
  })

  it('US-30 AC5: a non-Lead gets 403', async () => {
    const res = await getDrift(await sessionFor(REVIEWER))
    expect(res.status).toBe(403)
  })

  it('returns 401 without a session', async () => {
    expect((await getDrift(null)).status).toBe(401)
  })

  it('returns 400 without a repoId', async () => {
    const res = await getDrift(await sessionFor(LEAD), '')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'repoId is required' })
  })

  it('returns 403 for a repo the Lead has no access to, without calling GitHub', async () => {
    const res = await getDrift(await sessionFor(LEAD), `?repoId=${hiddenRepoId}`)
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: "You don't have access to this repository" })
  })
})
