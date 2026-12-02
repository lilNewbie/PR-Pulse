import pool from './pool'
import type { QueueRow } from './types'

export type QueueRowWithPaths = QueueRow & { pr_paths: string[] }

export async function listQueueRowsWithPaths(userId: number): Promise<QueueRowWithPaths[]> {
  const { rows } = await pool.query<QueueRowWithPaths>(
    `
    SELECT
      p.*,
      r.owner || '/' || r.name AS repo_full_name,
      rr.requested_at,
      r.sync_status,
      r.last_synced_at,
      COALESCE(
        array_agg(pf.path ORDER BY pf.path) FILTER (WHERE pf.path IS NOT NULL),
        '{}'
      ) AS pr_paths
    FROM pull_requests p
    JOIN repos r
      ON r.id = p.repo_id
    JOIN review_requests rr
      ON rr.pr_id = p.id
    JOIN users u
      ON u.github_id = rr.reviewer_github_id
    LEFT JOIN pr_files pf
      ON pf.pr_id = p.id
    WHERE u.id = $1
      AND p.state = 'open'
      AND p.is_draft = false
      AND EXISTS (
        SELECT 1
        FROM repo_access ra
        WHERE ra.user_id = $1
          AND ra.repo_id = p.repo_id
      )
    GROUP BY p.id, r.id, rr.pr_id, rr.reviewer_github_id
    ORDER BY
      rr.requested_at ASC,
      p.lines_changed ASC NULLS LAST,
      p.id ASC
    `,
    [userId],
  )

  return rows
}
