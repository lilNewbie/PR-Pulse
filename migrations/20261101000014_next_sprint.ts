import { MigrationBuilder } from 'node-pg-migrate'

export const up = (pgm: MigrationBuilder): void => {
  // pull_requests: head_sha and checks_state (US-27 / T-1)
  pgm.addColumn('pull_requests', {
    head_sha: { type: 'text' },
  })
  pgm.addColumn('pull_requests', {
    checks_state: {
      type: 'text',
      notNull: true,
      default: 'none',
      check: "checks_state IN ('success','failure','pending','none')",
    },
  })

  // users: github_busy and busy_checked_at (US-25)
  pgm.addColumn('users', {
    github_busy: { type: 'boolean', notNull: true, default: false },
  })
  pgm.addColumn('users', {
    busy_checked_at: { type: 'timestamptz' },
  })

  // review_request_events (T-1)
  pgm.createTable('review_request_events', {
    id: { type: 'bigserial', primaryKey: true },
    pr_id: { type: 'bigint', notNull: true, references: '"pull_requests"', onDelete: 'CASCADE' },
    reviewer_github_id: { type: 'bigint', notNull: true },
    event: {
      type: 'text',
      notNull: true,
      check: "event IN ('requested','removed','reviewed')",
    },
    occurred_at: { type: 'timestamptz', notNull: true },
  })
  pgm.addConstraint(
    'review_request_events',
    'review_request_events_unique',
    'UNIQUE (pr_id, reviewer_github_id, event, occurred_at)',
  )
  pgm.createIndex('review_request_events', ['pr_id'])
  pgm.createIndex('review_request_events', ['reviewer_github_id'])
}

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable('review_request_events')
  pgm.dropColumn('users', 'busy_checked_at')
  pgm.dropColumn('users', 'github_busy')
  pgm.dropColumn('pull_requests', 'checks_state')
  pgm.dropColumn('pull_requests', 'head_sha')
}
