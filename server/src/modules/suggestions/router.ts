// Owned by Mandaar. GET /api/suggestions (US-11, US-19), POST /api/suggestions/:prId/dismiss (US-20)
// and GET /api/my-prs/:id/reviewer-candidates (US-25, US-26).
import { Router } from 'express'
import { z } from 'zod'
import type { SuggestionItem } from 'shared'
import { requireRole } from '../../middleware/requireRole'
import { requireSession } from '../../middleware/session'
import { dismissSuggestion, getReviewerCandidates, getSuggestions } from '.'

const router = Router()

// Reviewer or Lead. A PR Author gets 403 from the middleware (US-11 AC7).
router.get('/api/suggestions', requireRole('reviewer'), (req, res, next) => {
  getSuggestions(req.user!.id)
    .then((items: SuggestionItem[]) => {
      res.json(items)
    })
    .catch(next)
})

const prIdSchema = z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger)
const bodySchema = z.object({ path: z.string().min(1) })

// Reviewer or Lead; a PR Author gets 403 and no session 401 from the middleware (US-20 AC5).
// 404 unknown PR, 403 no access to its repo, 400 path missing or not one of its changed files, else 204.
router.post('/api/suggestions/:prId/dismiss', requireRole('reviewer'), async (req, res, next) => {
  const prId = prIdSchema.safeParse(req.params.prId)
  if (!prId.success) {
    res.status(404).json({ error: 'Pull request not found' })
    return
  }
  const body = bodySchema.safeParse(req.body)
  if (!body.success) {
    res.status(400).json({ error: 'path is required' })
    return
  }

  try {
    const result = await dismissSuggestion(req.user!.id, prId.data, body.data.path)
    if (result === 'not_found') {
      res.status(404).json({ error: 'Pull request not found' })
    } else if (result === 'forbidden') {
      res.status(403).json({ error: "You don't have access to this repository" })
    } else if (result === 'bad_path') {
      res.status(400).json({ error: 'path is not a changed file of this pull request' })
    } else {
      res.status(204).end()
    }
  } catch (err) {
    next(err)
  }
})

// Any signed-in user; the module checks the caller is the PR's author or a Lead (design-next section 3).
// 404 unknown PR, 403 not the author and not a Lead, 403 no access to the repo, else up to 3 candidates.
router.get('/api/my-prs/:id/reviewer-candidates', requireSession, async (req, res, next) => {
  const prId = prIdSchema.safeParse(req.params.id)
  if (!prId.success) {
    res.status(404).json({ error: 'PR not found' })
    return
  }
  try {
    const result = await getReviewerCandidates(req.user!, prId.data)
    if (result.status === 'ok') {
      res.json(result.candidates)
    } else if (result.status === 'not_found') {
      res.status(404).json({ error: 'PR not found' })
    } else if (result.status === 'not_author') {
      res.status(403).json({ error: "Only the PR's author or a Lead can see reviewer candidates" })
    } else {
      res.status(403).json({ error: "You don't have access to this repository" })
    }
  } catch (err) {
    next(err)
  }
})

export default router
