// US-28: read-only knowledge-silo query. No personal performance ranking.
import pool from './pool'
import type { SiloArea } from 'shared'
import { SILO_MIN_COMMITS, SILO_WINDOW_DAYS } from '../lib/constants'

interface SiloRow {
  area: string
  only_contributor: string
  commits: number
  last_commit_at: Date
}

/**
 * Count distinct commits rather than file touches. The same commit can touch
 * several files in an area without inflating the count. GitHub logins are
 * case-insensitive; ignore GitHub's [bot] accounts entirely.
 *
 * Only a repository both connected and visible through caller repo_access
 * is eligible, even when the endpoint's explicit repoId is supplied.
 */
export async function listKnowledgeSilos(
  userId: number,
  repoId: number,
  now: Date = new Date(),
): Promise<SiloArea[]> {
  const cutoff = new Date(now.getTime() - SILO_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const { rows } = await pool.query<SiloRow>(
    `WITH touch_areas AS (
       SELECT
         CASE
           WHEN strpos(ft.path, '/') = 0 THEN '/'
           WHEN strpos(substr(ft.path, strpos(ft.path, '/') + 1), '/') = 0
             THEN split_part(ft.path, '/', 1)
           ELSE split_part(ft.path, '/', 1) || '/' || split_part(ft.path, '/', 2)
         END AS area,
         ft.author_login,
         lower(ft.author_login) AS normalized_author,
         ft.commit_sha,
         ft.committed_at
       FROM file_touches ft
       JOIN repos r ON r.id = ft.repo_id AND r.status = 'connected'
       JOIN repo_access ra ON ra.repo_id = r.id AND ra.user_id = $1
       WHERE ft.repo_id = $2
         AND ft.committed_at >= $3
         AND ft.committed_at <= $4
         AND lower(ft.author_login) NOT LIKE '%[bot]'
     )
     SELECT
       area,
       MIN(author_login) AS only_contributor,
       COUNT(DISTINCT commit_sha)::integer AS commits,
       MAX(committed_at) AS last_commit_at
     FROM touch_areas
     GROUP BY area
     HAVING COUNT(DISTINCT normalized_author) = 1
       AND COUNT(DISTINCT commit_sha) >= $5
     ORDER BY commits DESC, area ASC`,
    [userId, repoId, cutoff, now, SILO_MIN_COMMITS],
  )
  return rows.map((row) => ({
    area: row.area,
    onlyContributor: row.only_contributor,
    commits: Number(row.commits),
    lastCommitAt: new Date(row.last_commit_at).toISOString(),
  }))
}
