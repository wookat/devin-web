import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '@/i18n'
import { Link } from 'react-router-dom'
import { Settings2, Globe, RotateCcw, RefreshCw, Rows3, Zap, Shield, GitPullRequest, BookOpen, Home, MoreHorizontal, Settings, Plus } from 'lucide-react'
import { OBell, OCollapse, OSearch } from '../../components/officialIcons'
import { adminFetch, type AdminSession } from '@/lib/api'
import { subscribeWs } from '@/lib/ws'
import { StatusDot } from '@/components/ui'
import LocalDock from '@/components/LocalDock'
import DwMark from '@/components/DwMark'
import { cn } from '@/lib/utils'
import { type MirrorTreeSession } from './treeCache'
import { type TreePrefs, SessionTree } from './SessionTree'

/** Two-tier official-style left shell (1:1 app.devin.ai):
 *  - Persistent 52px Services icon rail (`nav[aria-label="Services"]`) stays
 *    mounted on md+ even when the Sessions column collapses.
 *  - Top-left 36x36 Devin mark crossfades to Official sidebar toggle icon and
 *    collapses/expands only the 300px Sessions column (`aside[aria-label="Session navigation"]`).
 *  - Sessions 44px header hosts Bell + portaled Properties & More buttons.
 */
function SidebarRail({ isVisitor, sidebar, peek, setSidebar, setPeek, isDraft, nav, onOpenPalette, waitForRestart, unreadSessions, tree, archTree, activeDevinId, onOpen, onPrefetch, onRefresh, prefs, onPrefs, folderOrder, folderTotals, onLoadMore, loadingMore, sessions, id }: {
  isVisitor: boolean
  sidebar: boolean
  peek: boolean
  setSidebar: (v: boolean | ((p: boolean) => boolean)) => void
  setPeek: (v: boolean) => void
  isDraft: boolean
  nav: (path: string) => void
  onOpenPalette: () => void
  waitForRestart: () => void
  unreadSessions: MirrorTreeSession[]
  tree: MirrorTreeSession[]
  archTree: MirrorTreeSession[]
  activeDevinId: string
  onOpen: (s: MirrorTreeSession) => void
  onPrefetch: (s: MirrorTreeSession) => void
  onRefresh: () => void
  prefs: TreePrefs
  onPrefs: (p: Partial<TreePrefs>) => void
  folderOrder: string[]
  folderTotals: Record<string, number>
  onLoadMore?: () => void
  loadingMore: boolean
  sessions: AdminSession[]
  id: string
}) {
  const { t } = useTranslation()
  const [moreMenu, setMoreMenu] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [headerActionsEl, setHeaderActionsEl] = useState<HTMLDivElement | null>(null)

  interface NItem { id: string; ts: number; type: string; sessionId?: string; title: string; body?: string }
  const [notifs, setNotifs] = useState<NItem[]>([])
  const [readAt, setReadAt] = useState(0)
  useEffect(() => {
    void adminFetch<{ items: NItem[]; readAt: number }>('/api/admin/notifications')
      .then((r) => { setNotifs(r.items ?? []); setReadAt(r.readAt ?? 0) })
      .catch(() => {})
    const off = subscribeWs((ev) => {
      if (ev.type === 'notification' && ev.item) {
        const it = ev.item as NItem
        setNotifs((cur) => [it, ...cur].slice(0, 60))
        if (document.hidden && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            try { new Notification(`${it.title}`, { body: it.body ?? it.type, tag: it.id }) } catch { /* unsupported */ }
          } else if (Notification.permission === 'default') {
            void Notification.requestPermission().catch(() => {})
          }
        }
      }
    })
    return off
  }, [])
  const notifUnread = notifs.filter((n) => n.ts > readAt).length
  const unreadCount = unreadSessions.length + notifUnread
  const markNotifsRead = () => {
    setReadAt(Date.now())
    void adminFetch('/api/admin/notifications/read', { method: 'POST', body: JSON.stringify({}) }).catch(() => {})
  }

  const treeScrollRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const [dockH, setDockH] = useState(44)
  useEffect(() => {
    const d = dockRef.current
    if (!d) return
    const ro = new ResizeObserver(() => setDockH(d.offsetHeight))
    ro.observe(d)
    return () => ro.disconnect()
  }, [sidebar, peek])
  useEffect(() => {
    const el = treeScrollRef.current
    if (!el) return
    try { el.scrollTop = Number(localStorage.getItem('dw-tree-scroll') || 0) || 0 } catch { /* unavailable */ }
    let tm = 0
    const onScroll = () => {
      window.clearTimeout(tm)
      tm = window.setTimeout(() => {
        try { localStorage.setItem('dw-tree-scroll', String(Math.round(el.scrollTop))) } catch { /* quota */ }
      }, 150)
    }
    el.addEventListener('scroll', onScroll)
    return () => { window.clearTimeout(tm); el.removeEventListener('scroll', onScroll) }
  }, [sidebar, peek])

  if (isVisitor) return null

  const railBtn = 'flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-tint-secondary hover:text-foreground'
  const menuRow = 'flex w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-[18px] text-foreground outline-none hover:bg-tint-secondary'

  const toggleSidebar = () => { setPeek(false); setSidebar((v) => !v) }
  const toggleLabel = sidebar ? t('sp.collapseSb') : t('sp.expandSb', { defaultValue: 'Expand sidebar' })

  const railBody = (
    <>
      <button
        type="button"
        onClick={toggleSidebar}
        aria-label={toggleLabel}
        title={toggleLabel}
        className="group/brand relative mb-1 flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-foreground transition-colors hover:bg-tint-secondary"
      >
        <DwMark size={18} className={cn('transition-opacity duration-150', sidebar ? 'group-hover/brand:opacity-0' : 'opacity-0')} />
        <OCollapse size={18} className={cn('absolute transition-opacity duration-150', sidebar ? 'text-muted-foreground opacity-0 group-hover/brand:opacity-100' : 'text-foreground opacity-100')} />
      </button>

      <Link
        to="/admin/new"
        title={t('sp.home', { defaultValue: 'Home' })}
        aria-label={t('sp.home', { defaultValue: 'Home' })}
        className="flex size-9 items-center justify-center rounded-[10px] bg-tint-primary text-foreground"
      >
        <Home size={18} />
      </Link>
      <Link to="/admin/sessions" title={t('menu.manageSessions')} aria-label={t('menu.manageSessions')} className={railBtn}>
        <Rows3 size={16} />
      </Link>
      <button type="button" onClick={onOpenPalette} title={t('sp.searchTitle')} aria-label={t('common.search')} className={railBtn}>
        <OSearch size={16} />
      </button>
      <Link to="/admin/review" title={t('rv.back')} aria-label={t('rv.back')} className={railBtn}>
        <GitPullRequest size={16} />
      </Link>
      <div className="relative">
        <button
          type="button"
          onClick={() => setMoreMenu((v) => !v)}
          title={t('sp.more', { defaultValue: 'More' })}
          aria-label={t('sp.more', { defaultValue: 'More' })}
          className={cn(railBtn, moreMenu && 'bg-tint-secondary text-foreground')}
        >
          <MoreHorizontal size={16} />
        </button>
        {moreMenu && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMoreMenu(false)} />
            <div role="menu" className="fixed left-[52px] top-[172px] z-40 w-[216px] overflow-hidden rounded-[10px] bg-card/95 p-1 shadow-lg ring-1 ring-border backdrop-blur-[8px]">
              <Link role="menuitem" to="/admin/automations" onClick={() => setMoreMenu(false)} className={menuRow}>
                <Zap size={14} className="text-muted-foreground" /> {t('sp.automations')}
              </Link>
              <Link role="menuitem" to="/admin/security" onClick={() => setMoreMenu(false)} className={menuRow}>
                <Shield size={14} className="text-muted-foreground" /> {t('sp.security')}
              </Link>
              <Link role="menuitem" to="/admin/wiki" onClick={() => setMoreMenu(false)} className={menuRow}>
                <BookOpen size={14} className="text-muted-foreground" /> {t('sp.wiki')}
              </Link>
              <div role="separator" className="mx-2 h-[9px] bg-border bg-clip-content py-1" />
              <Link role="menuitem" to="/settings" onClick={() => setMoreMenu(false)} className={menuRow}>
                <Settings2 size={14} className="text-muted-foreground" /> {t('menu.preferences')}
              </Link>
              <div role="separator" className="mx-2 h-[9px] bg-border bg-clip-content py-1" />
              <button role="menuitem" onClick={async () => { setMoreMenu(false); if (!confirm(t('menu.restartServiceConfirm'))) return; void adminFetch('/api/admin/audit', { method: 'POST', body: JSON.stringify({ action: 'restart-request' }) }).catch(() => null); await adminFetch('/api/admin/restart', { method: 'POST', body: JSON.stringify({}) }).catch(() => null); waitForRestart() }} className={menuRow}>
                <RotateCcw size={14} className="text-muted-foreground" /> {t('menu.restartService')}
              </button>
              <button role="menuitem" onClick={async () => { setMoreMenu(false); if (!confirm(t('menu.redeployConfirm'))) return; void adminFetch('/api/admin/audit', { method: 'POST', body: JSON.stringify({ action: 'redeploy-request' }) }).catch(() => null); await adminFetch('/api/admin/redeploy', { method: 'POST', body: JSON.stringify({}) }).catch(() => null); waitForRestart() }} className={menuRow}>
                <RefreshCw size={14} className="text-muted-foreground" /> {t('menu.redeploy')}
              </button>
            </div>
          </>
        )}
      </div>

      <div className="flex-1" />

      <button
        type="button"
        onClick={() => void i18n.changeLanguage(i18n.language.startsWith('zh') ? 'en' : 'zh')}
        title={i18n.language.startsWith('zh') ? 'Switch to English' : '切换为中文'}
        aria-label={t('menu.language')}
        className={railBtn}
      >
        <Globe size={16} />
      </button>
      <Link to="/settings" title={t('sp.settings', { defaultValue: 'Settings' })} aria-label={t('sp.settings', { defaultValue: 'Settings' })} className={railBtn}>
        <Settings size={16} />
      </Link>
    </>
  )

  return (
    <>
      {sidebar && (
        <button type="button" aria-label={t('sp.closeSb')} className="fixed inset-0 z-40 cursor-default before:absolute before:inset-0 before:bg-black/50 before:content-[''] md:hidden motion-safe:transition-opacity" onClick={() => setSidebar(false)} />
      )}

      {/* Tier 1: persistent 52px desktop Services rail (never hides on md+) */}
      <nav aria-label="Services" className="relative hidden w-[52px] shrink-0 flex-col items-center gap-0.5 bg-layout-ground px-2 py-1 md:flex">
        {railBody}
      </nav>

      {/* Hover edge right beside the 52px rail to peek collapsed Sessions */}
      {!sidebar && (
        <div className="hidden md:block absolute inset-y-0 left-[52px] z-30 w-2" onMouseEnter={() => setPeek(true)} />
      )}

      {/* Tier 2: Sessions column (300px on md+; slide-over with rail on mobile) */}
      <aside
        aria-label="Session navigation"
        data-slot="sidebar"
        data-state={sidebar ? 'expanded' : 'collapsed'}
        onMouseLeave={() => { if (!sidebar) setPeek(false) }}
        className={cn(
          'group/sidebar relative flex shrink-0 flex-row max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[320px] max-md:bg-layout-ground max-md:duration-150 max-md:ease-out motion-safe:max-md:transition-transform md:w-[300px]',
          !sidebar && 'max-md:-translate-x-full',
          !sidebar && !peek && 'md:hidden',
          !sidebar && peek && 'md:absolute md:bottom-1.5 md:left-[52px] md:top-1.5 md:z-40 md:overflow-hidden md:rounded-[8px] md:border md:border-border md:bg-background md:shadow-shadow-L3',
        )}
      >
        <nav aria-label="Services mobile" className="relative flex w-[52px] shrink-0 flex-col items-center gap-0.5 bg-layout-ground px-2 py-1 md:hidden">
          {railBody}
        </nav>

        <div className={cn(
          'relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background',
          sidebar && 'md:rounded-l-[8px] md:border-y md:border-l md:border-black/[0.06] dark:md:border-white/[0.08] md:border-r md:border-r-border-secondary',
        )}>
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
                <OBell size={15} />
                {unreadCount > 0 && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-red-500" />}
              </button>
              <div ref={setHeaderActionsEl} className="flex items-center gap-0.5" />
            </div>
            {notifOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setNotifOpen(false)} />
                <div className="absolute left-0 right-0 top-10 z-30 mx-2 max-h-[60vh] overflow-y-auto overflow-x-hidden rounded-[10px] bg-card/95 p-1 shadow-lg ring-1 ring-border backdrop-blur-[8px]">
                  <div className="flex items-center justify-between px-2 pb-1 pt-2">
                    <span className="text-[12px] font-medium text-muted-foreground">{t('menu.notifications')}</span>
                    {notifUnread > 0 && <button onClick={markNotifsRead} className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">{t('menu.markAllRead')}</button>}
                  </div>
                  {notifs.length === 0 && <div className="px-2 pb-2 pt-1 text-[13px] text-muted-foreground">{t('menu.noNotifs')}</div>}
                  {notifs.slice(0, 15).map((n) => (
                    <button
                      key={n.id}
                      role="menuitem"
                      onClick={() => { setNotifOpen(false); if (n.sessionId) nav(`/admin/${n.sessionId}`) }}
                      className="flex w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-[18px] text-foreground hover:bg-tint-secondary"
                    >
                      <span className={`size-1.5 shrink-0 rounded-full ${n.ts > readAt ? 'bg-amber-500' : 'bg-border'}`} />
                      <span className="min-w-0 flex-1 truncate">
                        {n.type === 'permission' ? t('menu.ntPerm') : n.type === 'account' ? t('menu.ntAcct') : n.type === 'rewind' ? t('menu.ntRewind') : n.type === 'mcp_auth' ? t('menu.ntMcp') : t('menu.ntDone')}
                        {' '}{n.title}
                      </span>
                    </button>
                  ))}
                  <div className="px-2 pb-1 pt-2 text-[12px] font-medium text-muted-foreground">{t('menu.unreadSessions')}</div>
                  {unreadSessions.length === 0 && <div className="px-2 pb-2 pt-1 text-[13px] text-muted-foreground">{t('menu.noUnread')}</div>}
                  {unreadSessions.slice(0, 8).map((s) => (
                    <button
                      key={s.devin_id}
                      role="menuitem"
                      onClick={() => { setNotifOpen(false); nav(`/admin/${s.devin_id}`) }}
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
            aria-current={isDraft ? 'page' : undefined}
            className={cn(
              'mx-2 mb-1 flex h-8 shrink-0 items-center gap-2 rounded-[7px] px-2 text-[13px] font-medium text-foreground/85 hover:bg-tint-secondary',
              isDraft && 'bg-tint-secondary text-foreground',
            )}
          >
            <Plus size={15} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t('menu.newSession')}</span>
          </Link>

          <div ref={treeScrollRef} className="min-h-0 flex-1 overflow-y-auto py-1" style={{ paddingBottom: dockH }}>
            {tree.length > 0 ? (
              <SessionTree tree={tree} archivedTree={archTree} activeDevinId={activeDevinId} onOpen={onOpen} onPrefetch={onPrefetch} onRefresh={onRefresh} prefs={prefs} onPrefs={onPrefs} folderOrder={folderOrder} folderTotals={folderTotals} onLoadMore={onLoadMore} loadingMore={loadingMore} headerActionsEl={headerActionsEl} />
            ) : sessions.map((s) => (
              <Link
                key={s.id}
                to={`/admin/${s.id}`}
                onClick={() => { if (window.innerWidth < 768) setSidebar(false) }}
                className={cn('flex items-center gap-2 px-3 py-2 hover:bg-muted', s.id === id && 'bg-muted')}
              >
                <StatusDot status={s.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] leading-[18px] font-medium">{s.title || s.devin_title || s.devin_session_id}</span>
                  <span className="block truncate text-[12px] leading-[16px] text-muted-foreground">{s.last_message}</span>
                </span>
              </Link>
            ))}
          </div>

          <div ref={dockRef} className="absolute inset-x-0 bottom-0 z-10 bg-background">
            <LocalDock />
          </div>
        </div>
      </aside>
    </>
  )
}

export { SidebarRail };
