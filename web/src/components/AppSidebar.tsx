import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { OInbox } from './officialIcons'
import { PanelAddTabIcon } from './panelTabIcons'
import ServicesRail, { type ServicesRailActive } from './ServicesRail'
import LocalDock from './LocalDock'
import { cn } from '@/lib/utils'
import { type TreePrefs, TREE_PREFS_KEY, DEFAULT_TREE_PREFS, SessionTree } from '../pages/mirror/SessionTree'
import type { MirrorTreeSession } from '../pages/mirror/treeCache'

function readTreePrefs(): TreePrefs {
  try { return { ...DEFAULT_TREE_PREFS, ...JSON.parse(localStorage.getItem(TREE_PREFS_KEY) || '{}') } } catch { return DEFAULT_TREE_PREFS }
}

/**
 * Shared two-tier sidebar (1:1 app.devin.ai) used by SessionsPage, ReviewPage,
 * WikiPage, AutomationsPage, and SecurityPage — persistent 52px Services rail
 * on md+ + collapsible 300px Sessions/TOC column + portaled Properties/More.
 */
export default function AppSidebar({ open, onToggle, active, tree, archivedTree, activeDevinId = '', onOpen, onRefresh, onLoadMore, loadingMore, folderOrder, folderTotals, onSearch, panel }: {
  open: boolean
  onToggle: (open: boolean) => void
  active: 'new' | 'sessions' | 'review' | 'automations' | 'security' | 'wiki' | ''
  tree: MirrorTreeSession[]
  archivedTree?: MirrorTreeSession[]
  activeDevinId?: string
  onOpen?: (s: MirrorTreeSession) => void
  onRefresh?: () => void
  onLoadMore?: () => void
  loadingMore?: boolean
  folderOrder?: string[]
  folderTotals?: Record<string, number>
  onSearch?: () => void
  panel?: React.ReactNode
}) {
  const { t } = useTranslation()
  const nav = useNavigate()
  const [notifOpen, setNotifOpen] = useState(false)
  const [headerActionsEl, setHeaderActionsEl] = useState<HTMLDivElement | null>(null)
  const [treePrefs, setTreePrefs] = useState<TreePrefs>(readTreePrefs)
  const updateTreePrefs = (p: Partial<TreePrefs>) => setTreePrefs((prev) => {
    const n = { ...prev, ...p }
    try { localStorage.setItem(TREE_PREFS_KEY, JSON.stringify(n)) } catch { /* unavailable */ }
    return n
  })
  const unreadSessions = useMemo(() => tree.filter((s) => s.is_unread), [tree])
  const openSession = onOpen ?? ((s: MirrorTreeSession) => nav(`/admin/${s.devin_id}`))
  const railActive: ServicesRailActive = active === 'new' ? 'home' : active

  const railBody = (
    <ServicesRail
      active={railActive}
      sidebarOpen={open}
      onToggleSidebar={() => onToggle(!open)}
      onSearch={onSearch}
    />
  )

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-scrim md:hidden" onClick={() => onToggle(false)} />}

      <nav aria-label="Services" className="relative hidden w-[52px] shrink-0 flex-col items-center gap-0.5 bg-layout-ground px-2 py-1 md:flex">
        {railBody}
      </nav>

      {open && (
        <aside aria-label="Session navigation" data-slot="sidebar" className="flex max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[320px] max-md:shadow-xl md:w-[300px] shrink-0 flex-row bg-layout-ground">
          <nav aria-label="Services mobile" className="relative flex w-[52px] shrink-0 flex-col items-center gap-0.5 bg-layout-ground px-2 py-1 md:hidden">
            {railBody}
          </nav>

          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:rounded-l-[8px] md:border-y md:border-l md:border-black/[0.06] dark:md:border-white/[0.08] border-r border-r-border-secondary">
            <div data-slot="sidebar-header" className="flex h-[44px] shrink-0 items-center justify-between px-3">
              <span className="truncate text-[14px] font-medium text-foreground">{t('sp.sessions')}</span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="relative flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-tint-secondary hover:text-foreground"
                  aria-label={t('sp.notif')}
                  title={t('sp.notif')}
                >
                  <OInbox size={16} />
                  {unreadSessions.length > 0 && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-red-500 ring-1 ring-background" />}
                </button>
                {!panel && <div ref={setHeaderActionsEl} className="flex items-center gap-0.5" />}
              </div>
              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setNotifOpen(false)} />
                  <div className="absolute left-0 right-0 top-10 z-30 mx-2 overflow-hidden rounded-[10px] bg-card/95 p-1 shadow-lg ring-1 ring-border backdrop-blur-[8px]">
                    <div className="px-2 pb-1 pt-2 text-[12px] font-medium text-muted-foreground">{t('sp.unreadSessions')}</div>
                    {unreadSessions.length === 0 && <div className="px-2 pb-2 pt-1 text-[13px] text-muted-foreground">{t('sp.noUnread')}</div>}
                    {unreadSessions.slice(0, 8).map((s) => (
                      <button
                        key={s.devin_id}
                        role="menuitem"
                        onClick={() => { setNotifOpen(false); openSession(s) }}
                        className="flex w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-[18px] text-foreground hover:bg-tint-secondary"
                      >
                        <span className="size-1.5 shrink-0 rounded-full bg-blue-500" />
                        <span className="min-w-0 flex-1 truncate">{s.title || s.devin_id}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <Link
              to="/admin/new"
              aria-current={active === 'new' ? 'page' : undefined}
              className={cn(
                'mx-2 mb-1 flex h-8 shrink-0 items-center gap-2 rounded-[7px] px-2 text-[13px] font-medium text-foreground/85 hover:bg-tint-secondary',
                active === 'new' && 'bg-tint-secondary text-foreground',
              )}
            >
              <PanelAddTabIcon size={15} className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t('sp.newSession')}</span>
            </Link>

            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {panel ?? (
                <SessionTree
                  tree={tree}
                  archivedTree={archivedTree}
                  activeDevinId={activeDevinId}
                  onOpen={openSession}
                  onRefresh={onRefresh}
                  prefs={treePrefs}
                  onPrefs={updateTreePrefs}
                  folderOrder={folderOrder}
                  folderTotals={folderTotals}
                  onLoadMore={onLoadMore}
                  loadingMore={loadingMore}
                  headerActionsEl={headerActionsEl}
                />
              )}
            </div>
            <div className="bg-background">
              <LocalDock />
            </div>
          </div>
        </aside>
      )}
    </>
  )
}
