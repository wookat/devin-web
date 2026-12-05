import { StrictMode, Suspense, lazy, useEffect, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import './index.css'
import './lib/migrateKeys' // side-effect: wb* → dw* localStorage rename (runs before i18n)
import { i18nReady } from './i18n'

const AdminSessionPage = lazy(() => import('./pages/AdminSession'))
const AdminMirrorPage = lazy(() => import('./pages/AdminMirror'))
const MirrorResolvePage = lazy(() => import('./pages/MirrorResolve'))
const SettingsPage = lazy(() => import('./pages/Settings'))
const SessionsPage = lazy(() => import('./pages/SessionsPage'))
const ReviewPage = lazy(() => import('./pages/ReviewPage'))
const StubPage = lazy(() => import('./pages/StubPage'))
const AutomationsPage = lazy(() => import('./pages/AutomationsPage'))
const WikiPage = lazy(() => import('./pages/WikiPage'))
const SecurityPage = lazy(() => import('./pages/SecurityPage'))
const ReplayPage = lazy(() => import('./pages/ReplayPage'))
import { initTheme } from './lib/theme'
import { initScrollReveal } from './lib/scrollReveal'
import { prefetchAdmin, prefetchShare } from './lib/api'
import { ErrorBoundary } from './components/ErrorBoundary'
import LanKeyBanner from './components/LanKeyBanner'

initTheme()
initScrollReveal()

// Kick off the session's first-paint requests in parallel with the route chunk download.
const mirrorMatch = /^\/admin\/([\w-]+)(?:\/mirror)?\/?$/.exec(location.pathname)
// 'new' is the draft sentinel, 'sessions' the management page, 'review' the
// standalone PR review — prefetching session endpoints for any would 404.
if (mirrorMatch && mirrorMatch[1] !== 'new' && mirrorMatch[1] !== 'sessions' && mirrorMatch[1] !== 'review') {
  const id = mirrorMatch[1]
  // peek=1 must match AdminMirror's first timeline fetch exactly — a non-peek
  // prefetch would start a session/load server-side and bump the session's
  // updatedAt, defeating the lazy-browse design.
  prefetchAdmin(`/api/admin/session/${id}/timeline?limit=300&peek=1&boot=1`)
  prefetchAdmin(`/api/admin/session/${id}?slim=1&boot=1`)
  prefetchAdmin(`/api/admin/session/${id}/todos`)
}
const shareMatch = /^\/s\/([\w-]+)\/?$/.exec(location.pathname)
const shareTok = new URLSearchParams(location.search).get('t')
if (shareMatch && shareTok) {
  prefetchShare(shareMatch[1], shareTok, '/meta')
  prefetchShare(shareMatch[1], shareTok, '/timeline?limit=300&boot=1')
  prefetchShare(shareMatch[1], shareTok, '/todos')
}

// Resolve the landing route's chunk before the first render: committing the
// Suspense fallback first would make React hold the real content for its
// ~300ms fallback throttle even though the chunk arrives in ~40ms.
type RouteModule = { default: ComponentType }

// Last-page memory: reopening the web lands on whatever was open when
// it closed (session, draft, settings) —底层行为, no toggle. Only '/' is
// restored from; share links and the /admin/d/ resolver never overwrite it.
function RouteTracker() {
  const loc = useLocation()
  useEffect(() => {
    const p = loc.pathname + loc.search
    if (p === '/' || p.startsWith('/s/') || p.startsWith('/admin/d/')) return
    try { localStorage.setItem('dw-last-route', p) } catch { /* unavailable */ }
  }, [loc.pathname, loc.search])
  return null
}

function LastOrNew() {
  let last: string | null = null
  try { last = localStorage.getItem('dw-last-route') } catch { /* unavailable */ }
  return <Navigate to={last || '/admin/new'} replace />
}

// The visitor share page renders the same AdminMirror component with a visitor viewer.
const bootImport: Promise<RouteModule> | null =
  (shareMatch && shareTok) || mirrorMatch || location.pathname === '/' ? import('./pages/AdminMirror')
  : null

function mount(boot: RouteModule | null) {
  const Mirror = boot && (mirrorMatch || shareMatch || location.pathname === '/') ? boot.default : AdminMirrorPage
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <ErrorBoundary>
        <Suspense fallback={<div className="flex h-screen items-center justify-center bg-background"><div className="h-5 w-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" /></div>}>
        <RouteTracker />
        <LanKeyBanner />
        <Routes>
          <Route path="/" element={<LastOrNew />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:tab" element={<SettingsPage />} />
          <Route path="/admin" element={<Navigate to="/admin/sessions" replace />} />
          <Route path="/admin/d/:hex" element={<MirrorResolvePage kind="session" />} />
          <Route path="/admin/review" element={<ReviewPage />} />
          <Route path="/admin/review/:owner/:repo/pull/:number" element={<ReviewPage />} />
          <Route path="/admin/automations" element={<AutomationsPage />} />
          <Route path="/admin/security" element={<SecurityPage />} />
          <Route path="/admin/security/:scanId" element={<SecurityPage />} />
          <Route path="/admin/wiki" element={<WikiPage />} />
          <Route path="/admin/wiki/:owner/:repo" element={<WikiPage />} />
          <Route path="/admin/sessions" element={<SessionsPage />} />
          <Route path="/admin/:id/replay" element={<ReplayPage />} />
          <Route path="/admin/:id" element={<Mirror />} />
          <Route path="/admin/:id/mirror" element={<Mirror />} />
          <Route path="/admin/:id/classic" element={<AdminSessionPage />} />
          <Route path="/s/:id" element={<Mirror />} />
          {/* No route → blank Routes outlet; land somewhere sane instead. */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
      </BrowserRouter>
    </StrictMode>,
  )
}

Promise.all([i18nReady, bootImport ?? Promise.resolve(null)])
  .then(([, boot]) => mount(boot), () => mount(null))
