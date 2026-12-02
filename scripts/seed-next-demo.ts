/**
 * Next-sprint fixture overlay. Run ONLY on local development Postgres, and
 * ONLY after `npm run seed` and the original verify-seed-final.ts pass.
 * Unlike server/seed/dev.ts this is an opt-in overlay: it adds records and
 * intentionally changes the counts the old verifier expects.
 */
import 'dotenv/config'
import assert from 'node:assert/strict'
import pool from '../server/src/db/pool'
import { encrypt } from '../server/src/lib/crypto'

const DEMO_TEAM = 'PR Pulse Demo Team'

function assertLocal(): void {
  const value = process.env.DATABASE_URL
  assert.ok(value, 'DATABASE_URL is missing')
  const url = new URL(value)
  assert.ok(
    process.env.NODE_ENV === 'development' &&
    ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '5433' && url.pathname === '/pr_pulse',
    'Refusing to modify anything except the localhost:5433/pr_pulse DEVELOPMENT database',
  )
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000 - 60_000)

async function seed(): Promise<void> {
  assertLocal()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: teams } = await client.query<{ id: string }>(
      'SELECT id FROM teams WHERE name = $1', [DEMO_TEAM],
    )
    assert.equal(teams.length, 1, 'Run npm run seed to create the demo team first')
    const teamId = teams[0].id
    const { rows: repos } = await client.query<{ id: string }>(
      'SELECT id FROM repos WHERE team_id = $1 AND name = $2', [teamId, 'sandbox'],
    )
    assert.equal(repos.length, 1, 'Missing demo sandbox repository')
    const repoId = repos[0].id

    // Foundation PR #50 must have landed and migrations must have run.
    const { rows: schema } = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'pull_requests' AND column_name = 'checks_state'
       ) AS exists`,
    )
    assert.ok(schema[0]?.exists, 'Missing checks_state: merge PR #50 and run npm run migrate')

    // Safely replace only the next-sprint synthetic PR numbers, never user data.
    await client.query(
      'DELETE FROM pull_requests WHERE repo_id = $1 AND number BETWEEN 1701 AND 1710', [repoId],
    )
    await client.query(
      "DELETE FROM file_touches WHERE repo_id = $1 AND commit_sha LIKE 'next-sprint-demo-%'", [repoId],
    )

    const newPr = async (
      number: number,
      title: string,
      authorId: number,
      lines: number,
    ): Promise<string> => {
      const { rows: [pr] } = await client.query<{ id: string }>(
        `INSERT INTO pull_requests
          (repo_id, number, title, author_github_id, state, is_draft,
           lines_changed, last_activity_at, github_updated_at, mergeable,
           behind_by, base_ref, checks_state)
         VALUES ($1, $2, $3, $4, 'open', false, $5, now(), now(), true, 0, 'main', 'success')
         RETURNING id`,
        [repoId, number, title, authorId, lines],
      )
      return pr.id
    }
    const addReview = async (prId: string, githubId: number, hours: number) => {
      await client.query(
        `INSERT INTO reviews (pr_id, reviewer_github_id, state, submitted_at)
         VALUES ($1, $2, 'approved', $3)`,
        [prId, githubId, hoursAgo(hours)],
      )
    }
    // US-27: one forgotten approved PR (30h), one recent approval (10h).
    const forgotten = await newPr(1701, 'NEXT: Approved 30 hours ago, ready to merge', 900004, 72)
    const recent = await newPr(1702, 'NEXT: Approved 10 hours ago', 900004, 58)
    await addReview(forgotten, 900002, 30)
    await addReview(recent, 900002, 10)

    // US-24: one oversized open PR, plus the existing recent PR population.
    const oversized = await newPr(1703, 'NEXT: Large change requiring a size nudge', 900004, 812)
    await client.query(
      "INSERT INTO pr_files (pr_id, path) VALUES ($1, 'src/auth/oversized.ts')", [oversized],
    )

    // US-29: a 120-line PR that matches a PR Author's recent src/auth touch.
    const practice = await newPr(1704, 'NEXT: Small practice-review opportunity', 900002, 120)
    await client.query(
      "INSERT INTO pr_files (pr_id, path) VALUES ($1, 'src/auth/practice.ts')", [practice],
    )
    for (const number of [1705, 1706, 1707]) {
      const prId = await newPr(number, `NEXT: Historical practice review ${number}`, 900003, 38)
      await addReview(prId, 900004, 24 + number - 1704)
    }

    // US-22: connect the already-linked, failed staging deployment's merged
    // PR #14 to src/auth/session.ts, which open PR #1 already touches.
    const { rows: linked } = await client.query<{ id: string }>(
      `SELECT p.id FROM pull_requests p WHERE p.repo_id = $1 AND p.number = 14 AND p.state = 'merged'`, [repoId],
    )
    if (linked[0]) {
      await client.query(
        "INSERT INTO pr_files (pr_id, path) VALUES ($1, 'src/auth/session.ts') ON CONFLICT DO NOTHING", [linked[0].id],
      )
    }

    // US-28: 12 distinct commits by a single developer in src/billing;
    // two different people in src/shared (not a silo).
    for (let i = 0; i < 12; i++) {
      await client.query(
        `INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at)
         VALUES ($1, $2, 'demo_reviewer_2', $3, $4)`,
        [repoId, `src/billing/invoice${i}.ts`, `next-sprint-demo-billing-${i}`, hoursAgo(i + 1)],
      )
    }
    for (const [index, author] of ['demo_reviewer_1', 'demo_reviewer_2'].entries()) {
      await client.query(
        `INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [repoId, `src/shared/file${index}.ts`, author, `next-sprint-demo-shared-${index}`, hoursAgo(index + 1)],
      )
    }
    // US-29: the PR Author actually touched the exact changed path on the
    // 120-line practice PR. Also touch the oversized PR to prove it is excluded
    // because of size rather than because there is no matching file history.
    for (const path of ['src/auth/practice.ts', 'src/auth/oversized.ts']) {
      await client.query(
        `INSERT INTO file_touches (repo_id, path, author_login, commit_sha, committed_at)
         VALUES ($1, $2, 'demo_author', $3, $4)`,
        [repoId, path, `next-sprint-demo-author-${path.split('/').pop()}`, hoursAgo(1)],
      )
    }

    // US-29: a second PR Author with two recent reviews, contrasted with the
    // original demo_author's three. Idempotent for repeated overlay runs.
    const { rows: [otherAuthor] } = await client.query<{ id: string }>(
      `INSERT INTO users (github_id, login, github_token_enc)
       VALUES (900006, 'demo_author_2', $1)
       ON CONFLICT (github_id) DO UPDATE SET login = EXCLUDED.login
       RETURNING id`,
      [encrypt('seed')],
    )
    await client.query(
      `INSERT INTO members (team_id, user_id, role)
       VALUES ($1, $2, 'pr_author') ON CONFLICT DO NOTHING`,
      [teamId, otherAuthor.id],
    )
    await client.query(
      `INSERT INTO repo_access (user_id, repo_id, checked_at)
       VALUES ($1, $2, now()) ON CONFLICT DO NOTHING`,
      [otherAuthor.id, repoId],
    )
    for (const number of [1708, 1709]) {
      const prId = await newPr(number, `NEXT: Second author's practice review ${number}`, 900003, 39)
      await addReview(prId, 900006, 12)
    }

    // US-25: busy flag fixture. Real GitHub sync may overwrite it later.
    await client.query(
      `UPDATE users SET github_busy = true, busy_checked_at = now()
       WHERE github_id = 900002 AND id IN (SELECT user_id FROM members WHERE team_id = $1)`,
      [teamId],
    )

    // US-23: base seed already has reviewer queue files in src/auth and client/src/pages.
    // US-30: the CODEOWNERS sample is in test/fixtures/next-sprint/CODEOWNERS.
    await client.query('COMMIT')
    console.log('Next-sprint local overlay inserted: US-22–US-29 scenarios and CODEOWNERS fixture')
    console.log('NOTE: Original verify-seed-final.ts expects 16 PRs; run it before this overlay.')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

seed().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
  .finally(async () => { await pool.end() })
