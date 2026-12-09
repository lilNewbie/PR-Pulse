import { useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useMe } from '../hooks/useMe'
import { apiFetch } from '../api/client'

// ── SVG icons ──────────────────────────────────────────────────────────────

function IconDashboard() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" />
    </svg>
  )
}

function IconMyPRs() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" />
      <path d="M13 6h3a2 2 0 0 1 2 2v7" /><line x1="6" y1="9" x2="6" y2="21" />
    </svg>
  )
}

function IconQueue() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  )
}

function IconSuggested() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2a7 7 0 0 1 7 7c0 2.38-1.19 4.47-3 5.74V17a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-2.26C6.19 13.47 5 11.38 5 9a7 7 0 0 1 7-7z" />
      <line x1="10" y1="21" x2="14" y2="21" />
    </svg>
  )
}

function IconPractice() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" />
    </svg>
  )
}

function IconExpertise() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="3 11 22 2 13 21 11 13 3 11" />
    </svg>
  )
}

function IconTeam() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function IconSilos() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  )
}

function IconDrift() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  )
}

function IconWorkload() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  )
}

function IconMerge() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" />
      <path d="M6 21V9a9 9 0 0 0 9 9" />
    </svg>
  )
}

function IconRepos() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  )
}

function IconDeploy() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" />
      <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" />
      <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
      <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
    </svg>
  )
}

function IconMenu() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  )
}

function IconClose() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}

function IconSignOut() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  )
}

// ── Sidebar link ───────────────────────────────────────────────────────────

function SidebarLink({
  to,
  icon,
  label,
  onClick,
}: {
  to: string
  icon: React.ReactNode
  label: string
  onClick?: () => void
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) => 'sidebar-link' + (isActive ? ' sidebar-link--active' : '')}
      onClick={onClick}
    >
      <span className="sidebar-link-icon">{icon}</span>
      <span className="sidebar-link-label">{label}</span>
    </NavLink>
  )
}

// ── Main Sidebar ────────────────────────────────────────────────────────────

export default function Sidebar() {
  const me = useMe()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  const isLead = me.status === 'ok' && me.me.role === 'lead'
  const isReviewer = me.status === 'ok' && me.me.role === 'reviewer'
  const isPrAuthor = me.status === 'ok' && me.me.role === 'pr_author'

  async function signOut() {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => {})
    navigate('/signin')
  }

  function close() { setOpen(false) }

  const roleLabel =
    me.status === 'ok'
      ? me.me.role === 'lead' ? 'Lead'
        : me.me.role === 'reviewer' ? 'Reviewer'
        : 'PR Author'
      : ''

  const nav = (
    <div className="sidebar-inner">
      {/* Logo */}
      <a href="/my-prs" className="sidebar-logo" onClick={close}>
        <span className="sidebar-logo-dot" />
        <span className="sidebar-logo-text">PR Pulse</span>
      </a>

      {/* Overview */}
      <div className="sidebar-section-label">Overview</div>
      <SidebarLink to="/insights" icon={<IconDashboard />} label="Dashboard" onClick={close} />
      <SidebarLink to="/my-prs" icon={<IconMyPRs />} label="My PRs" onClick={close} />
      <SidebarLink to="/queue" icon={<IconQueue />} label="Review Queue" onClick={close} />

      {/* Code Review */}
      <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>Code Review</div>
      {(isReviewer || isLead) && (
        <SidebarLink to="/queue" icon={<IconSuggested />} label="Suggested PRs" onClick={close} />
      )}
      {isPrAuthor && (
        <SidebarLink to="/practice-reviews" icon={<IconPractice />} label="Practice Reviews" onClick={close} />
      )}
      <SidebarLink to="/expertise" icon={<IconExpertise />} label="Reviewer Expertise" onClick={close} />

      {/* Team Management — Lead only */}
      {isLead && (
        <>
          <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>Team Management</div>
          <SidebarLink to="/team" icon={<IconTeam />} label="Team Overview" onClick={close} />
          <SidebarLink to="/team" icon={<IconSilos />} label="Knowledge Silos" onClick={close} />
          <SidebarLink to="/team" icon={<IconDrift />} label="Ownership Drift" onClick={close} />
          <SidebarLink to="/team" icon={<IconWorkload />} label="Reviewer Workload" onClick={close} />
          <SidebarLink to="/my-prs" icon={<IconMerge />} label="Ready to Merge" onClick={close} />
        </>
      )}

      {/* Repositories & Deployments */}
      <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>Repositories</div>
      <SidebarLink to="/repos" icon={<IconRepos />} label="Team Repositories" onClick={close} />
      {isLead && (
        <SidebarLink to="/deployments" icon={<IconDeploy />} label="Deployment History" onClick={close} />
      )}

      {/* User info at bottom */}
      {me.status === 'ok' && (
        <div className="sidebar-user">
          <div className="sidebar-user-info">
            <span className="sidebar-user-login">{me.me.login}</span>
            <span className="sidebar-user-role">{roleLabel}</span>
          </div>
          <button className="sidebar-signout" onClick={signOut} title="Sign out">
            <IconSignOut />
          </button>
        </div>
      )}
    </div>
  )

  return (
    <>
      {/* Mobile toggle */}
      <button
        className="sidebar-mobile-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? 'Close menu' : 'Open menu'}
      >
        {open ? <IconClose /> : <IconMenu />}
      </button>

      {/* Overlay on mobile */}
      {open && <div className="sidebar-overlay" onClick={close} />}

      {/* Sidebar panel */}
      <aside className={`sidebar${open ? ' sidebar--open' : ''}`}>{nav}</aside>
    </>
  )
}
