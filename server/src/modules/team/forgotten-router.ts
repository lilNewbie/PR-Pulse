// US-27: Lead-only team-wide forgotten PR list, optionally filtered to one repo.
import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../../middleware/requireRole'
import { canAccessBottleneckRepo } from '../../db/bottlenecks'
import { getForgottenPrs } from '../prs/forgotten'

const router = Router()
const querySchema = z.object({
  repoId: z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger).optional(),
})
router.get('/api/team/forgotten', requireRole('lead'), async (req, res, next) => {
  const parsed = querySchema.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid repoId' })
    return
  }
  try {
    const repoId = parsed.data.repoId
    if (repoId !== undefined && !(await canAccessBottleneckRepo(req.user!.id, repoId))) {
      res.status(403).json({ error: "You don't have access to this repository" })
      return
    }
    res.json(await getForgottenPrs(req.user!.id, { mineOnly: false, repoId }))
  } catch (error) {
    next(error)
  }
})
export default router
