import { Router } from 'express'
import { requireSession } from '../../middleware/session'
import { getSizeContext } from '../../db/size-context'

const router = Router()

router.get('/api/my-prs/size-context', requireSession, async (req, res, next) => {
  try {
    res.json(await getSizeContext(req.user!.id))
  } catch (error) {
    next(error)
  }
})

export default router
