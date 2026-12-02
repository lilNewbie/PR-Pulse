// US-27: author's forgotten PRs, open to every signed-in role.
// Must be registered BEFORE the /api/my-prs/:id route.
import { Router } from 'express'
import { requireSession } from '../../middleware/session'
import { getForgottenPrs } from './forgotten'

const router = Router()
router.get('/api/my-prs/forgotten', requireSession, async (req, res, next) => {
  try {
    res.json(await getForgottenPrs(req.user!.id, { mineOnly: true }))
  } catch (error) {
    next(error)
  }
})
export default router
