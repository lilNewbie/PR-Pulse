
import express from 'express'
import cookieParser from 'cookie-parser'
import path from 'path'
import authRouter from './modules/auth/router'
import prsRouter from './modules/prs/router'
import queueRouter from './modules/queue/router'
import suggestionsRouter from './modules/suggestions/router'
import deploymentsRouter from './modules/deployments/router'
import expertiseRouter from './modules/expertise/router'
import teamRepoRouter from './modules/team-repo/router'
import waitingRouter from './modules/waiting/router'
import ownershipRouter from './modules/ownership/router'
import growthRouter from './modules/growth/router'
import hotspotsRouter from './modules/hotspots/router'
import knowledgeSilosRouter from './modules/team/knowledge-silos-router'
import forgottenMineRouter from './modules/prs/forgotten-router'
import forgottenTeamRouter from './modules/team/forgotten-router'
import sizeContextRouter from './modules/prs/size-context-router'
import webhookRouter from './webhook/router'

const app = express()

// Webhook route MUST be mounted before express.json()
// so GitHub webhook signatures can be verified using the raw body.
app.use('/webhooks', webhookRouter)

app.use(express.json())
app.use(cookieParser())

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.use(authRouter)
app.use(queueRouter)
app.use(suggestionsRouter)
app.use(deploymentsRouter)
app.use(expertiseRouter)
app.use(teamRepoRouter)
app.use(waitingRouter)
app.use(knowledgeSilosRouter)
app.use(ownershipRouter)
app.use(growthRouter)
app.use(hotspotsRouter)

// Day 3: Authenticated PR details endpoint
// GET /api/my-prs/:id
app.use(forgottenTeamRouter)
app.use(forgottenMineRouter)
app.use(sizeContextRouter)
app.use(prsRouter)

// TODO (Mandaar): mount my-prs list router at /api/my-prs

const clientDist = path.join(process.cwd(), 'client', 'dist')

app.use(express.static(clientDist))

app.get('*', (_req, res) => {
  res.sendFile(path.join(clientDist, 'index.html'))
})

export default app
