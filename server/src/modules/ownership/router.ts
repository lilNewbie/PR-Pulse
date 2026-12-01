// Owned by Kaushik. GET /api/team/ownership-drift?repoId= (US-30, design-next section 3). Lead only (DR-05).
import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../../middleware/requireRole'
import { getOwnershipDrift } from '.'

const querySchema = z.object({
  repoId: z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger),
})

const router = Router()

// No session: 401; not a Lead: 403 (middleware).
router.get('/api/team/ownership-drift', requireRole('lead'), async (req, res, next) => {
  const query = querySchema.safeParse(req.query)
  if (!query.success) {
    res.status(400).json({ error: 'repoId is required' })
    return
  }

  try {
    const result = await getOwnershipDrift(req.user!.id, query.data.repoId)
    if (result.status === 'forbidden') {
      res.status(403).json({ error: "You don't have access to this repository" })
      return
    }
    if (result.status === 'github_unavailable') {
      res.status(502).json({ error: "Couldn't reach GitHub, try again" })
      return
    }
    res.json(result.body)
  } catch (err) {
    next(err)
  }
})

export default router
