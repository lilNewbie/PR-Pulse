// Owned by Kaushik. US-30 CODEOWNERS parsing and drift rules (design-next 5.9). Pure: no database or HTTP.
import ignore from 'ignore'
import type { DriftRule } from 'shared'

export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const

export interface CodeownersEntry {
  pattern: string
  /** GitHub logins without the leading "@", in file order. */
  users: string[]
  /** Team owners as written, e.g. "@org/payments". */
  teams: string[]
}

// One entry per line that has a pattern. Blank lines and comments are skipped; a "#" token starts
// an inline comment. Owners that are email addresses can't be matched to a login, so they are dropped.
export function parseCodeowners(text: string): CodeownersEntry[] {
  const entries: CodeownersEntry[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue

    const tokens = line.split(/\s+/)
    const commentAt = tokens.findIndex((token) => token.startsWith('#'))
    const [pattern, ...owners] = commentAt === -1 ? tokens : tokens.slice(0, commentAt)

    const users: string[] = []
    const teams: string[] = []
    for (const owner of owners) {
      if (!owner.startsWith('@')) continue
      if (owner.includes('/')) teams.push(owner)
      else users.push(owner.slice(1))
    }
    entries.push({ pattern, users, teams })
  }
  return entries
}

/** Latest commit per path for one author, from file_touches. */
export interface PathTouch {
  path: string
  lastTouchAt: Date
}

// One rule per pattern and user owner. Drifted when the owner has no matching touch in the window.
// Drifted rules first; otherwise CODEOWNERS order. touchesByLogin is keyed by lower-cased login.
export function computeDriftRules(
  entries: CodeownersEntry[],
  touchesByLogin: Map<string, PathTouch[]>,
  now: Date,
  windowDays: number,
): DriftRule[] {
  const cutoff = now.getTime() - windowDays * 24 * 3600_000
  const rules: DriftRule[] = []

  for (const entry of entries) {
    // Gitignore-style matching via the `ignore` package, as design-next 5.9 asks.
    const matcher = ignore().add(entry.pattern)
    for (const owner of entry.users) {
      let latest: Date | null = null
      for (const touch of touchesByLogin.get(owner.toLowerCase()) ?? []) {
        if (matcher.ignores(touch.path) && (latest === null || touch.lastTouchAt > latest)) {
          latest = touch.lastTouchAt
        }
      }
      rules.push({
        pattern: entry.pattern,
        owner,
        lastTouchAt: latest ? latest.toISOString() : null,
        drifted: latest === null || latest.getTime() < cutoff,
      })
    }
  }

  // Array.prototype.sort is stable, so file order holds within each group.
  return rules.sort((a, b) => Number(b.drifted) - Number(a.drifted))
}

/** Distinct team owners across the file, in first-seen order. */
export function teamOwners(entries: CodeownersEntry[]): string[] {
  return [...new Set(entries.flatMap((entry) => entry.teams))]
}

/** Distinct user owners across the file. */
export function userOwners(entries: CodeownersEntry[]): string[] {
  return [...new Set(entries.flatMap((entry) => entry.users))]
}
