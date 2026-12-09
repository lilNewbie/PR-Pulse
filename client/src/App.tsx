import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import MyPRs from './pages/MyPRs'
import ReviewQueue from './pages/ReviewQueue'
import TeamRepos from './pages/TeamRepos'
import Deployments from './pages/Deployments'
import DeploymentDetail from './pages/DeploymentDetail'
import Expertise from './pages/Expertise'
import Team from './pages/Team'
import PracticeReviews from './pages/PracticeReviews'
import SignIn from './pages/SignIn'
import Sidebar from './components/Sidebar'
import { useMe } from './hooks/useMe'

const Insights = lazy(() => import('./pages/Insights'))

function NoReposNotice() {
  const me = useMe()
  if (me.status !== 'ok' || me.me.repos.length > 0) return null
  return <p className="no-repos-notice">No connected repositories you can access</p>
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/signin" element={<SignIn />} />
        <Route
          path="/*"
          element={
            <div className="app-layout">
              <Sidebar />
              <div className="app-main">
                <main className="page">
                  <NoReposNotice />
                  <Routes>
                    <Route path="/" element={<MyPRs />} />
                    <Route path="/my-prs" element={<MyPRs />} />
                    <Route path="/queue" element={<ReviewQueue />} />
                    <Route path="/repos" element={<TeamRepos />} />
                    <Route path="/deployments" element={<Deployments />} />
                    <Route path="/deployments/:id" element={<DeploymentDetail />} />
                    <Route path="/expertise" element={<Expertise />} />
                    <Route path="/team" element={<Team />} />
                    <Route path="/practice-reviews" element={<PracticeReviews />} />
                    <Route
                      path="/insights"
                      element={
                        <Suspense fallback={<p className="text-muted">Loading…</p>}>
                          <Insights />
                        </Suspense>
                      }
                    />
                  </Routes>
                </main>
              </div>
            </div>
          }
        />
      </Routes>
    </BrowserRouter>
  )
}
