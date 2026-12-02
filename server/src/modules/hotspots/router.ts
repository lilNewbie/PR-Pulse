import { Router } from 'express'
import { requireSession } from '../../middleware/session'
import { listHotspots } from '../../db/hotspots'

const router = Router()

router.get('/api/hotspots', requireSession, (req, res, next) => {
  listHotspots(req.user!.id)
    .then((items) => res.json(items))
    .catch(next)
})

export default router
