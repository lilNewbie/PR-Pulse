import pool from './pool'
import type { HotspotItem, HotspotReason } from 'shared'
import { HOTSPOT_DAYS } from '../lib/constants'

interface HotspotRow {
  pr_id: string
  path: string
  deployment_id: string
  environment: 'staging' | 'production'
  failed_at: Date
}

export async function listHotspots(userId: number): Promise<HotspotItem[]> {
  // For each (path, repo_id), keep only the most recent failed deployment.
  // Then find open, non-draft PRs in accessible repos that share a hot file.
  const { rows } = await pool.query<HotspotRow>(
    `
    WITH hot_files AS (
      SELECT DISTINCT ON (pf.path, p.repo_id)
        pf.path,
        p.repo_id,
        d.id          AS deployment_id,
        d.environment AS environment,
        d.created_at  AS failed_at
      FROM deployments d
      JOIN deployment_prs dp ON dp.deployment_id = d.id
      JOIN pull_requests  p  ON p.id = dp.pr_id
      JOIN pr_files       pf ON pf.pr_id = p.id
      WHERE d.status = 'failed'
        AND d.created_at >= now() - ($1 * interval '1 day')
      ORDER BY pf.path, p.repo_id, d.created_at DESC
    )
    SELECT
      op.id             AS pr_id,
      hf.path           AS path,
      hf.deployment_id  AS deployment_id,
      hf.environment    AS environment,
      hf.failed_at      AS failed_at
    FROM pull_requests op
    JOIN pr_files  pf2 ON pf2.pr_id   = op.id
    JOIN hot_files hf  ON hf.path     = pf2.path
                      AND hf.repo_id  = op.repo_id
    JOIN repo_access ra ON ra.user_id = $2
                       AND ra.repo_id = op.repo_id
    WHERE op.state    = 'open'
      AND op.is_draft = false
    ORDER BY op.id ASC, hf.failed_at DESC
    `,
    [HOTSPOT_DAYS, userId],
  )

  // Group rows by pr_id; keep up to 3 reasons per PR.
  const map = new Map<number, HotspotReason[]>()
  for (const row of rows) {
    const prId = Number(row.pr_id)
    if (!map.has(prId)) map.set(prId, [])
    const reasons = map.get(prId)!
    if (reasons.length < 3) {
      reasons.push({
        path: row.path,
        deploymentId: Number(row.deployment_id),
        environment: row.environment,
        failedAt: row.failed_at.toISOString(),
      })
    }
  }

  return Array.from(map.entries()).map(([prId, reasons]) => ({ prId, reasons }))
}
