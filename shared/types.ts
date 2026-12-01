
export type Role = 'pr_author' | 'reviewer' | 'lead'

export type PrState = 'open' | 'closed' | 'merged'

export type ReviewState = 'approved' | 'changes_requested' | 'commented'

export interface Flags {
  stale: boolean
  inactiveHours: number
  conflict: 'yes' | 'no' | 'checking'
  behindBy: number
}

export interface PrSummary {
  id: number
  repo: string
  number: number
  title: string
  url: string
  authorLogin: string
  state: PrState
  isDraft: boolean
  linesChanged: number
  flags: Flags
}

export interface PrDetail extends PrSummary {
  reviewRequests: {
    reviewerLogin: string
    requestedAt: string
  }[]
  reviews: {
    reviewerLogin: string
    state: ReviewState
    submittedAt: string
  }[]
}

export interface QueueItem extends PrSummary {
  waitingHours: number
  position: number
  isReleaseBlocker: boolean
  area: string
}

export interface QueueResponse {
  items: QueueItem[]
  lastSyncedAt: string | null
  syncWarning: boolean
}

export interface MyPrsResponse {
  items: PrSummary[]
}

export interface Me {
  id: number
  login: string
  role: Role
  repos: {
    id: number
    fullName: string
  }[]
}

export interface ApiError {
  error: string
}

export interface SuggestionReason { path: string; lastCommitAt: string; openRequests: number }
export interface SuggestionItem extends PrSummary { reasons: SuggestionReason[]; reviewRequested: boolean }
export interface ExpertiseArea { area: string; commits: number; lastCommitAt: string }
export interface ExpertiseResponse { repo: { id: number; fullName: string }; areas: ExpertiseArea[] }
export type DeploymentStatus = 'pending' | 'success' | 'failed'
export interface DeploymentSummary {
  id: number
  sha: string
  environment: 'staging' | 'production'
  status: DeploymentStatus
  source: 'manual' | 'webhook'
  createdAt: string
  prCount: number
}
export interface DeploymentDetail extends DeploymentSummary {
  previousDeploymentId: number | null
  prs: { number: number; title: string; authorLogin: string; mergedAt: string; url: string }[]
}

export interface ReviewerLoad {
  login: string
  role: Role
  openRequests: number
  oldestWaitHours: number | null
  overloaded: boolean
}
export interface BottleneckResponse {
  reviewers: ReviewerLoad[]
  stalePrs: (PrSummary & { inactiveHours: number })[]
  totals: { openPrs: number; openRequests: number; stalePrs: number }
}
export interface WaitingOnReviewer { login: string; waitingHours: number; openRequests: number; overloaded: boolean }
export interface WaitingOnItem { prId: number; noReviewerRequested: boolean; reviewers: WaitingOnReviewer[] }

// design-next section 2
export interface HotspotReason { path: string; deploymentId: number; environment: 'staging' | 'production'; failedAt: string }
export interface HotspotItem { prId: number; reasons: HotspotReason[] }
export interface SizeContext { largeThreshold: number; teamMedianLines: number | null }
export interface ReviewerCandidate {
  login: string
  filesWon: number
  reasons: { path: string; lastCommitAt: string }[]
  openRequests: number
  busy: boolean
  alreadyRequested: boolean
}
export interface ForgottenPr extends PrSummary { approvedAt: string; hoursSinceApproval: number }
export interface SiloArea { area: string; onlyContributor: string; commits: number; lastCommitAt: string }
export interface PracticeReview extends PrSummary { matchedPaths: string[] }
export interface PromotionCandidate { userId: number; login: string; reviewsInWindow: number; ready: boolean }
export interface DriftRule { pattern: string; owner: string; lastTouchAt: string | null; drifted: boolean }
export interface DriftResponse { repo: string; codeownersPath: string | null; rules: DriftRule[]; teamOwnersSkipped: string[] }
