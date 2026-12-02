// US-28: Lead-only knowledge-silo endpoint. Directly mounted in app.ts.
import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../../middleware/requireRole'
import { canAccessBottleneckRepo } from '../../db/bottlenecks'
import { listKnowledgeSilos } from '../../db/knowledgeSilos'

const router = Router()
const querySchema = z.object({
  repoId: z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger),
})

router.get('/api/team/knowledge-silos', requireRole('lead'), async (req, res, next) => {
  const query = querySchema.safeParse(req.query)
  if (!query.success) {
    res.status(400).json({ error: 'Invalid or missing repoId' })
    return
  }
  try {
    const repoId = query.data.repoId
    if (!(await canAccessBottleneckRepo(req.user!.id, repoId))) {
      res.status(403).json({ error: "You don't have access to this repository" })
      return
    }
    res.json(await listKnowledgeSilos(req.user!.id, repoId))
  } catch (error) {
    next(error)
  }
})

export default router
