# PR Pulse

**Group 8 — Software Engineering I (CS-GY 6063), Section I2**

Alan Jacob Anil - aj4685

Kaushik Alaguvadivel Ramya - ka3655

Mandaar Pawar - mp7848

Mallikarjun Hatti -- mh8674

Tracks which pull requests are waiting on your review, ranked by how long they have waited, and flags your own PRs that are stale, conflicting or behind main. It also knows your team: who knows which code, who is busy, which changes are risky, and which approved PRs have been forgotten.

- Staging: https://pr-pulse-443w.onrender.com
- Final slides: https://docs.google.com/presentation/d/1uP5As4MNhpzLuq3nP-5-j5XVF7qBHWKx/
- Full setup guide (OAuth apps, webhooks, staging): [docs/setup.md](docs/setup.md)

## What it does

There are three roles: **PR Author**, **Reviewer** and **Lead**. The first person to sign in becomes the Lead; everyone after that starts as a Reviewer. A Lead can promote a PR Author to Reviewer from the Team page.

### Everyone
- **My PRs:** your open PRs with stale, conflict and behind-main flags, and who each one is waiting on.
- **Who to ask:** for each PR, up to 3 teammates who know its files best. Available people come first; people with a GitHub "Busy" status are labelled and listed last.
- **Expertise:** the code areas you have committed to, per repository.
- **Team Repos:** the connected repositories and their sync status. **Insights:** charts of review load and stale PRs.

### Reviewers and Leads
- **Review Queue:** PRs waiting on your review, longest wait first.
  A **Risky area** badge marks PRs that change files shipped in a deploy that failed in the last 14 days; hover it to see which files and deploys.
- **Suggested for you:** open PRs touching code you know, even when you weren't asked. Teammates with a GitHub "Busy" status aren't suggested. You can dismiss a suggestion for a directory for 30 days.

### PR Authors
- **Practice reviews:** up to 5 small open PRs (200 lines or fewer) that change files you have worked on, smallest first. You aren't routed reviews, but reviewing these on GitHub is how you work toward becoming a Reviewer.

### Leads (Team page)
All of these describe team risk, not individual performance. Each section loads on its own and follows the repository picker.
- **Reviewer load and stale PRs:** who has the most open requests, and which PRs have gone quiet.
- **Knowledge silo map:** code areas only one person has worked in over the last 180 days (at least 5 commits).
- **Ready to merge:** PRs approved at least 24 hours ago, with passing (or no) checks and no conflicts, that nobody has merged.
- **Ownership drift:** `CODEOWNERS` rules whose owners haven't committed to that code in 180 days. It reads `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS` from GitHub with the Lead's token; team owners are listed but not checked.
- **Ready to promote:** PR Authors with their reviews in the last 60 days; at 3 or more, a **Promote to Reviewer** button changes their role.
- **Team Repos** (connecting a repo) and **Deployments** (recording deploys and tracing a regression to its PRs) are Lead-only.

### Where the data comes from
GitHub webhooks keep PRs, reviews and review requests current, and a PR's check results are re-read whenever the PR changes. A scheduled sync catches anything a webhook missed, re-reads check results and refreshes everyone's GitHub "Busy" status (at most once an hour per person). Run it with `npx tsx --env-file .env server/src/jobs/sync.ts`.

## Architecture

Layered client-server with event-driven input from GitHub. One backend codebase runs as two processes — the API server and the scheduled sync job — backed by a single Postgres database.

![Component diagram](diagrams/diagram-1-components.png)

| Component | Responsibility |
| --- | --- |
| Web Client | React + Vite SPA. No business rules or permission checks. |
| REST Routes + Auth Middleware | Checks the session and the user's role on every request before any module runs. |
| Auth Module | GitHub OAuth sign-in, sessions, encrypted token storage. |
| Team & Repo Module | Connect repos, create webhooks, change roles. |
| Queue Module | Ranks the review queue by wait time, then lines changed. |
| Flags Module | Stale, merge-conflict and behind-main flags (pure functions, no DB). |
| Suggestions Module | Load-aware reviewer suggestions based on file-touch history. |
| Waiting Module | Which reviewers each of your PRs is waiting on. |
| Hotspots Module | Risky-area badges for files shipped in a failed deploy. |
| Team Module | Silos, forgotten PRs, ownership drift, growth (Lead-only). |
| Deployments Module | Records deploys and traces a regression back to its PRs. |
| Webhook Receiver | Verifies signature, deduplicates deliveries, hands off to PR Sync Service. |
| PR Sync Service | The only writer of PR data: webhooks, initial sync, 15-minute sync. |
| Data Access Layer | All SQL, in `server/src/db/`. Filters every PR query through `repo_access`. |

**Key rules enforced by the architecture:**
- Permission checks happen only in middleware (`requireSession`, `requireRole`).
- Only `server/src/sync/` writes `pull_requests`, `reviews`, `review_requests`, and `checks_state`.
- Ranking and flag logic are pure functions — no database or HTTP calls inside them.
- GitHub tokens are AES-256-GCM encrypted at rest; never logged or returned by the API.

### Deployment

![Deployment diagram](diagrams/diagram-2-deployment.png)

Staging auto-deploys from `main` on Render (free tier). The app is configured in `render.yaml`.

### Data model

![ER diagram](diagrams/diagram-3-er.png)

## Run it locally (fresh clone)

You need Node.js and npm, Docker Desktop (running), a GitHub account with access to `pr-pulse-test/sandbox`, and the local OAuth app credentials from the team password manager.

1. Install:
   ```sh
   git clone https://github.com/lilNewbie/PR-Pulse.git
   cd PR-Pulse
   npm install
   cp .env.example .env
   ```
2. Fill in `.env` (details in [docs/setup.md](docs/setup.md#run-it-locally)):
   - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`: the local OAuth app, from the password manager
   - `TOKEN_KEY`, `SESSION_SECRET`: run `openssl rand -base64 32` once for each
   - `WEBHOOK_URL`: your own channel from https://smee.io/new
3. Start the database, create the schema and load demo data:
   ```sh
   docker compose up -d db
   npm run migrate
   npm run seed
   ```
4. Run the app, and forward GitHub webhooks to it in a second terminal:
   ```sh
   npm run dev
   npx smee-client --url <WEBHOOK_URL> --target http://localhost:3001/webhooks/github
   ```
   Open http://localhost:5173 and sign in with GitHub. The API runs on port 3001.
5. Connect a repo: as a Lead, open **Team Repos**, then connect `pr-pulse-test/sandbox` (or your own test repo).
   New connections subscribe to every webhook event and load commit history automatically.
6. Only for a database whose repos were connected **before** the final sprint, run these once:
   ```sh
   npm run hooks:update   # adds deployment_status to existing repo webhooks (US-12)
   npm run backfill       # loads 180 days / max 500 commits of history into file_touches (US-11, US-15)
   ```
   Both are safe to run again. Each logs one line per repo and keeps going if one repo fails.

`npm run seed` loads demo data (a team, users in each role, repos and PRs) so the pages have something to show before real GitHub data arrives.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Server and client with reload |
| `npm run migrate` | Applies every migration in `migrations/` (also runs before `npm start`) |
| `npm run seed` | Loads demo data; safe to re-run |
| `npm run hooks:update` | Patches every connected repo's webhook to the full event list |
| `npm run backfill` | Loads commit history into `file_touches` for every connected repo |
| `npx tsx --env-file .env server/src/jobs/sync.ts` | One scheduled sync of every connected repo (PRs, check results, busy status) |
| `npm run lint && npm run typecheck && npm test` | The checks CI runs; run them before every commit |

## Tests

Tests use a separate `pr_pulse_test` database in the same Docker container. Create and migrate it once:

```sh
docker compose exec db createdb -U postgres pr_pulse_test
DATABASE_URL=postgres://postgres:postgres@localhost:5433/pr_pulse_test npm run migrate
```

Then:

```sh
npm run lint && npm run typecheck && npm test
```

Tests run against the Docker Postgres database and mock GitHub with nock.

## Product backlog

Stories from all sprints. **Done** means the feature is live at the staging URL; **Not done** lists the reason.

| ID | Story | Status |
| --- | --- | --- |
| US-01 | Sign in with GitHub | ✅ Done |
| US-02 | Keep queue current after a review (webhooks) | ✅ Done |
| US-03 | Disconnect a repository | ❌ Not done |
| US-04 | Release-blocker label and queue badge | ✅ Done |
| US-05 | Connect a repository | ✅ Done |
| US-06 | Manage team roles | ✅ Done |
| US-07 | Ranked review queue (wait time + lines changed) | ✅ Done |
| US-08 | Stale PR flag | ✅ Done |
| US-09 | Conflict and behind-main flags | ✅ Done |
| US-10 | Recover from missed webhooks (scheduled sync) | ❌ Not done — code is complete; cron job is not scheduled on Render |
| US-11 | Reviewer suggestions (who to ask for review) | ✅ Done |
| US-12 | Subscribe to deploy events and trace a regression to its PRs | ✅ Done |
| US-13 | Deployment history | ✅ Done |
| US-14 | Export bottleneck data (JSON) | ❌ Not done |
| US-15 | Explain reviewer expertise per code area | ✅ Done |
| US-16 | Record a manual deployment | ❌ Not done — API complete; no UI page |
| US-18 | Team bottleneck view | ✅ Done |
| US-19 | Load-aware reviewer suggestions | ✅ Done |
| US-20 | Dismiss a suggestion | ✅ Done |
| US-21 | See who my PR is waiting on | ✅ Done |
| US-22 | Regression hotspots badge | ✅ Done |
| US-23 | Batch related reviews (group by area) | ✅ Done |
| US-24 | PR size nudge | ❌ Not done — component built; not mounted on My PRs page |
| US-25 | Busy-status awareness in suggestions | ✅ Done |
| US-26 | Who to ask, before you request a reviewer | ✅ Done |
| US-27 | Forgotten approved PRs | ❌ Not done — Lead view works; My PRs section not shown |
| US-28 | Knowledge-silo map | ✅ Done |
| US-29 | Grow PR Authors into Reviewers (practice reviews + promote) | ✅ Done |
| US-30 | Ownership drift | ✅ Done |
| T-1 | Review-request event log (no UI, technical) | ✅ Done |
| US-31 | `prpulse next` CLI (stretch) | ❌ Not done |

23 user stories delivered (70 of 90 planned points across Sprints 3–5).

## AI use

Claude Code (Anthropic) was used as a coding assistant throughout the project. All feature requirements, architecture decisions, and design choices were made solely by the team. Claude was used to help implement features, write tests, and debug within the design we specified.

## License

MIT
