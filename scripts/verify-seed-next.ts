/** Read-only check of the optional next-sprint development seed overlay. */
import 'dotenv/config'
import assert from 'node:assert/strict'
import pool from '../server/src/db/pool'

async function verify(): Promise<void> {
  const value = process.env.DATABASE_URL
  assert.ok(value, 'DATABASE_URL missing')
  const url = new URL(value)
  assert.ok(
    process.env.NODE_ENV === 'development' &&
    ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '5433' && url.pathname === '/pr_pulse',
    'Only localhost:5433/pr_pulse in development may be checked',
  )
  const { rows: prs } = await pool.query<{
    number: number; lines_changed: number; checks_state: string; status: string; approved_at: Date | null
  }>(
    `SELECT p.number, p.lines_changed, p.checks_state,
       p.state AS status, MAX(rv.submitted_at) FILTER (WHERE rv.state = 'approved') AS approved_at
     FROM pull_requests p
     JOIN repos r ON r.id = p.repo_id JOIN teams t ON t.id = r.team_id
     LEFT JOIN reviews rv ON rv.pr_id = p.id
     WHERE t.name = 'PR Pulse Demo Team' AND p.number BETWEEN 1701 AND 1710
     GROUP BY p.id ORDER BY p.number`,
  )
  const map = new Map(prs.map((row) => [Number(row.number), row]))
  for (const n of [1701, 1702, 1703, 1704, 1705, 1706, 1707, 1708, 1709]) assert.ok(map.has(n), `Missing PR ${n}`)
  assert.equal(map.get(1703)?.lines_changed, 812)
  assert.equal(map.get(1704)?.lines_changed, 120)
  assert.equal(map.get(1701)?.checks_state, 'success')
  const firstAge = (Date.now() - new Date(map.get(1701)!.approved_at!).getTime()) / 3600000
  const recentAge = (Date.now() - new Date(map.get(1702)!.approved_at!).getTime()) / 3600000
  assert.ok(firstAge >= 30 && recentAge >= 10 && recentAge < 24, 'Approval ages incorrect')

  const { rows: silos } = await pool.query<{ commits: number }>(
    `SELECT COUNT(DISTINCT ft.commit_sha)::int AS commits FROM file_touches ft
     JOIN repos r ON r.id = ft.repo_id JOIN teams t ON t.id = r.team_id
     WHERE t.name = 'PR Pulse Demo Team' AND ft.path LIKE 'src/billing/%'
       AND ft.commit_sha LIKE 'next-sprint-demo-%'`,
  )
  assert.equal(Number(silos[0].commits), 12)
  const { rows: busy } = await pool.query<{ github_busy: boolean }>(
    'SELECT github_busy FROM users WHERE github_id = 900002',
  )
  assert.equal(busy[0]?.github_busy, true)
  const { rows: practice } = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM reviews rv
     JOIN pull_requests p ON p.id = rv.pr_id
     WHERE rv.reviewer_github_id = 900004 AND p.number IN (1705, 1706, 1707)`,
  )
  assert.equal(practice[0].count, 3)
  const { rows: otherReviews } = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::integer AS count FROM reviews rv
     JOIN pull_requests p ON p.id = rv.pr_id
     JOIN repos r ON r.id = p.repo_id JOIN teams t ON t.id = r.team_id
     WHERE t.name = 'PR Pulse Demo Team'
       AND rv.reviewer_github_id = 900006 AND p.number IN (1708, 1709)
       AND rv.state = 'approved'`,
  )
  assert.equal(otherReviews[0].count, 2, 'Second PR Author must have two reviews')
  const { rows: matchingTouches } = await pool.query<{ count: number }>(
    `SELECT COUNT(DISTINCT path)::integer AS count FROM file_touches ft
     JOIN repos r ON r.id = ft.repo_id JOIN teams t ON t.id = r.team_id
     WHERE t.name = 'PR Pulse Demo Team' AND ft.author_login = 'demo_author'
       AND ft.path IN ('src/auth/practice.ts', 'src/auth/oversized.ts')`,
  )
  assert.equal(matchingTouches[0].count, 2, 'Practice and oversized PRs need exact-path history')
  console.log('Next sprint demo verified: forgotten PRs 30h/10h, 812/120 lines, 12 billing commits, busy reviewer, 3/2 author reviews')
}
verify().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
  .finally(async () => { await pool.end() })
