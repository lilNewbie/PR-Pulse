// US-27: map approved unmerged PR database rows to the shared response shape.
import type { ForgottenPr } from 'shared'
import { computeFlags } from '../../flags'
import { listForgottenPrRows } from '../../db/forgotten'

const HOUR_MS = 60 * 60 * 1000

export async function getForgottenPrs(
  callerUserId: number,
  options: { mineOnly: boolean; repoId?: number; now?: Date },
): Promise<ForgottenPr[]> {
  const now = options.now ?? new Date()
  const rows = await listForgottenPrRows(callerUserId, { ...options, now })
  return rows.map((pr): ForgottenPr => ({
    id: Number(pr.id),
    repo: pr.repo_full_name,
    number: pr.number,
    title: pr.title,
    url: `https://github.com/${pr.repo_full_name}/pull/${pr.number}`,
    authorLogin: pr.author_login,
    state: pr.state,
    isDraft: pr.is_draft,
    linesChanged: pr.lines_changed,
    flags: computeFlags(pr, now),
    approvedAt: new Date(pr.approved_at).toISOString(),
    hoursSinceApproval: Math.max(0, Math.floor(
      (now.getTime() - new Date(pr.approved_at).getTime()) / HOUR_MS,
    )),
  }))
}
