// Owned by Kaushik. US-30 Ownership drift (design-next 5.9).
import type { DriftResponse } from 'shared'
import { findAccessibleRepo } from '../../db/expertise'
import { getLatestTouchesByLogin } from '../../db/ownership'
import { getFileText, GitHubError } from '../../github/client'
import { SILO_WINDOW_DAYS } from '../../lib/constants'
import { getGitHubToken } from '../auth/token'
import { CODEOWNERS_PATHS, computeDriftRules, parseCodeowners, teamOwners, userOwners } from './codeowners'

export type DriftResult =
  | { status: 'forbidden' }
  | { status: 'github_unavailable' }
  | { status: 'ok'; body: DriftResponse }

const CACHE_TTL_MS = 60 * 60 * 1000

// Per repo: which CODEOWNERS file was found (null: none) and its text. Only the GitHub read is
// cached; drift is recomputed from file_touches on every call, so new commits show up at once.
const cache = new Map<number, { fetchedAt: number; codeowners: { path: string; text: string } | null }>()

/** For tests. */
export function clearOwnershipCache(): void {
  cache.clear()
}

async function readCodeowners(
  userId: number,
  repoId: number,
  owner: string,
  name: string,
  now: Date,
): Promise<{ path: string; text: string } | null> {
  const cached = cache.get(repoId)
  if (cached && now.getTime() - cached.fetchedAt < CACHE_TTL_MS) return cached.codeowners

  const token = await getGitHubToken(userId)
  let codeowners: { path: string; text: string } | null = null
  // First found wins, in the order design-next 5.9 lists.
  for (const path of CODEOWNERS_PATHS) {
    const text = await getFileText(token, owner, name, path)
    if (text !== null) {
      codeowners = { path, text }
      break
    }
  }
  cache.set(repoId, { fetchedAt: now.getTime(), codeowners })
  return codeowners
}

export async function getOwnershipDrift(userId: number, repoId: number, now = new Date()): Promise<DriftResult> {
  const repo = await findAccessibleRepo(userId, repoId)
  if (!repo) return { status: 'forbidden' }

  const [owner, name] = repo.fullName.split('/')
  let codeowners
  try {
    codeowners = await readCodeowners(userId, repo.id, owner, name, now)
  } catch (err) {
    if (err instanceof GitHubError) return { status: 'github_unavailable' }
    throw err
  }

  if (!codeowners) {
    return { status: 'ok', body: { repo: repo.fullName, codeownersPath: null, rules: [], teamOwnersSkipped: [] } }
  }

  const entries = parseCodeowners(codeowners.text)
  const touches = await getLatestTouchesByLogin(repo.id, userOwners(entries))
  return {
    status: 'ok',
    body: {
      repo: repo.fullName,
      codeownersPath: codeowners.path,
      rules: computeDriftRules(entries, touches, now, SILO_WINDOW_DAYS),
      teamOwnersSkipped: teamOwners(entries),
    },
  }
}
