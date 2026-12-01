// Owned by Kaushik. US-29 endpoints (design-next section 3).
import { Router, type RequestHandler } from 'express'
import { requireRole } from '../../middleware/requireRole'
import { requireSession } from '../../middleware/session'
import { getPracticeReviews, getPromotionCandidates } from '.'

// Practice reviews are for PR Authors only: Reviewers and Leads already get routed reviews (DR-03).
// requireRole sets a minimum role, so this is the "exactly PR Author" check, run after requireSession.
// TODO (Alan): move into middleware/ as a requireExactRole if another endpoint needs it.
const requirePrAuthor: RequestHandler = (req, res, next) => {
  if (req.user?.role !== 'pr_author') {
    res.status(403).json({ error: 'Practice reviews are for PR Authors' })
    return
  }
  next()
}

const router = Router()

router.get('/api/practice-reviews', requireSession, requirePrAuthor, (req, res, next) => {
  getPracticeReviews(req.user!.id)
    .then((items) => res.json(items))
    .catch(next)
})

// Lead only (DR-05).
router.get('/api/team/promotion-candidates', requireRole('lead'), (req, res, next) => {
  getPromotionCandidates(req.user!.id)
    .then((items) => res.json(items))
    .catch(next)
})

export default router
