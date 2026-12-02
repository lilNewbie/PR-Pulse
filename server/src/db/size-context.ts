import pool from './pool'
import { LARGE_PR_LINES } from '../lib/constants'

interface SizeContextRow {
  pr_count: string
  median: number | null
}

export async function getSizeContext(
  userId: number,
): Promise<{ largeThreshold: number; teamMedianLines: number | null }> {
  const { rows } = await pool.query<SizeContextRow>(
    `SELECT
       COUNT(*)::text AS pr_count,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY p.lines_changed) AS median
     FROM pull_requests p
     JOIN repo_access ra
       ON ra.repo_id = p.repo_id
      AND ra.user_id = $1
     WHERE COALESCE(p.ready_at, p.github_updated_at) >= now() - interval '90 days'
       AND p.state IN ('open', 'merged')`,
    [userId],
  )

  const row = rows[0]
  const count = Number(row?.pr_count ?? 0)
  const teamMedianLines = count >= 5 && row?.median != null
    ? Math.round(Number(row.median))
    : null

  return { largeThreshold: LARGE_PR_LINES, teamMedianLines }
}
