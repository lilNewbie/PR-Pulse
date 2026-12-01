// Owned by Kaushik. US-30 reads only: file_touches is written by the PR Sync Service.
import pool from './pool'

// Latest commit per (author, path) in one repo, for the given logins. Matched case-insensitively,
// because GitHub logins are. Keys of the result are lower-cased logins.
export async function getLatestTouchesByLogin(
  repoId: number,
  logins: string[],
): Promise<Map<string, { path: string; lastTouchAt: Date }[]>> {
  const result = new Map<string, { path: string; lastTouchAt: Date }[]>()
  if (logins.length === 0) return result

  const { rows } = await pool.query<{ login: string; path: string; last_touch_at: Date }>(
    `SELECT lower(author_login) AS login, path, MAX(committed_at) AS last_touch_at
     FROM file_touches
     WHERE repo_id = $1 AND lower(author_login) = ANY($2::text[])
     GROUP BY lower(author_login), path`,
    [repoId, logins.map((login) => login.toLowerCase())],
  )
  for (const row of rows) {
    const touches = result.get(row.login) ?? []
    touches.push({ path: row.path, lastTouchAt: row.last_touch_at })
    result.set(row.login, touches)
  }
  return result
}
