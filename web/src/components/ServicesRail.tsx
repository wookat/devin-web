import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { BookOpen, RefreshCw, RotateCcw, Zap } from 'lucide-react'
import i18n from '@/i18n'
import { adminFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import DwMark from './DwMark'
import { PanelPullRequestIcon } from './panelTabIcons'
import { OCollapse, ODots, OGlobe, OHome, ORobot, OSearch, OSettingsGear, OShieldCheck, OSlidersVer } from './officialIcons'

export type ServicesRailActive = 'home' | 'sessions' | 'security' | 'review' | 'automations' | 'wiki' | 'settings' | ''

const menuRow =
  'flex w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-[18px] text-foreground outline-none hover:bg-tint-secondary'

/**
 * Official 52px persistent left Services rail (`app.devin.ai` 1:1):
 * Brand/Collapse, Home (filled when active), Sessions (Robot), Search,
 * Security (ShieldCheck), Review (PullRequest), More (...), spacer,
 * Language (Globe), Settings (Gear).
 */
export default function ServicesRail({
  active,
  sidebarOpen = true,
  onToggleSidebar,
  onSearch,
  onWaitForRestart,
}: {
  active: ServicesRailActive
  sidebarOpen?: boolean
  onToggleSidebar?: () => void
  onSearch?: () => void
  onWaitForRestart?: () => void
}) {
  const { t } = useTranslation()
  const nav = useNavigate()
  const [moreOpen, setMoreOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 212, left: 56 })
  const moreBtnRef = useRef<HTMLButtonElement>(null)

  const railCls = (isActive: boolean) =>
    cn(
      'flex size-9 cursor-pointer items-center justify-center rounded-[10px] transition-colors',
      isActive
        ? 'bg-tint-primary text-foreground'
        : 'text-muted-foreground hover:bg-tint-secondary hover:text-foreground',
    )

  const moreActive = active === 'automations' || active === 'wiki' || moreOpen
  const toggleLabel = sidebarOpen
    ? t('sp.collapseSb')
    : t('sp.expandSb', { defaultValue: 'Expand sidebar' })

  const openMore = () => {
    if (!moreOpen && moreBtnRef.current) {
      const r = moreBtnRef.current.getBoundingClientRect()
      setMenuPos({ top: Math.max(8, Math.min(r.top, window.innerHeight - 280)), left: Math.round(r.right + 6) })
    }
    setMoreOpen((v) => !v)
  }

  const triggerRestart = async (kind: 'restart' | 'redeploy') => {
    setMoreOpen(false)
    const confirmKey = kind === 'restart' ? 'menu.restartServiceConfirm' : 'menu.redeployConfirm'
    const fallbackKey = kind === 'restart' ? 'sp.restartConfirm' : 'sp.rebuildConfirm'
    if (!confirm(t(confirmKey, { defaultValue: t(fallbackKey) }))) return
    void adminFetch('/api/admin/audit', {
      method: 'POST',
      body: JSON.stringify({ action: `${kind}-request` }),
    }).catch(() => null)
    await adminFetch(`/api/admin/${kind}`, { method: 'POST', body: JSON.stringify({}) }).catch(() => null)
    onWaitForRestart?.()
  }

  return (
    <>
      {onToggleSidebar ? (
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={toggleLabel}
          title={toggleLabel}
          className="group/brand relative mb-1 flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-foreground transition-colors hover:bg-tint-secondary"
        >
          <DwMark size={18} className={cn('transition-opacity duration-150', sidebarOpen ? 'group-hover/brand:opacity-0' : 'opacity-0')} />
          <OCollapse size={18} className={cn('absolute transition-opacity duration-150', sidebarOpen ? 'text-muted-foreground opacity-0 group-hover/brand:opacity-100' : 'text-foreground opacity-100')} />
        </button>
      ) : (
        <Link
          to="/admin/new"
          title={t('set.backToApp', { defaultValue: 'Back to app' })}
          aria-label={t('set.backToApp', { defaultValue: 'Back to app' })}
          className="mb-1 flex size-9 items-center justify-center rounded-[10px] text-foreground transition-colors hover:bg-tint-secondary"
        >
          <DwMark size={18} />
        </Link>
      )}

      <Link
        to="/admin/new"
        title={t('sp.home', { defaultValue: 'Home' })}
        aria-label={t('sp.home', { defaultValue: 'Home' })}
        className={railCls(active === 'home')}
      >
        <OHome size={18} filled={active === 'home'} />
      </Link>

      <Link
        to="/admin/sessions"
        title={t('menu.manageSessions', { defaultValue: 'Sessions' })}
        aria-label={t('menu.manageSessions', { defaultValue: 'Sessions' })}
        className={railCls(active === 'sessions')}
      >
        <ORobot size={18} />
      </Link>

      <button
        type="button"
        onClick={() => {
          if (onSearch) onSearch()
          else nav('/admin/sessions')
        }}
        title={t('sp.searchTitle', { defaultValue: t('common.search') })}
        aria-label={t('common.search')}
        className={railCls(false)}
      >
        <OSearch size={18} />
      </button>

      <Link
        to="/admin/security"
        title={t('sp.security')}
        aria-label={t('sp.security')}
        className={railCls(active === 'security')}
      >
        <OShieldCheck size={18} />
      </Link>

      <Link
        to="/admin/review"
        title={t('rv.back', { defaultValue: 'Review' })}
        aria-label={t('rv.back', { defaultValue: 'Review' })}
        className={railCls(active === 'review')}
      >
        <PanelPullRequestIcon size={17} />
      </Link>

      <div className="relative">
        <button
          ref={moreBtnRef}
          type="button"
          onClick={openMore}
          title={t('sp.more', { defaultValue: 'More' })}
          aria-label={t('sp.more', { defaultValue: 'More' })}
          className={railCls(moreActive)}
        >
          <ODots size={17} />
        </button>
        {moreOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMoreOpen(false)} />
            <div
              role="menu"
              style={{ top: menuPos.top, left: menuPos.left }}
              className="fixed z-40 w-[216px] overflow-hidden rounded-[10px] bg-card/95 p-1 shadow-lg ring-1 ring-border backdrop-blur-[8px]"
            >
              <Link role="menuitem" to="/admin/automations" onClick={() => setMoreOpen(false)} className={menuRow}>
                <Zap size={14} className="text-muted-foreground" /> {t('sp.automations')}
              </Link>
              <Link role="menuitem" to="/admin/wiki" onClick={() => setMoreOpen(false)} className={menuRow}>
                <BookOpen size={14} className="text-muted-foreground" /> {t('sp.wiki')}
              </Link>
              <div role="separator" className="mx-2 h-[9px] bg-border bg-clip-content py-1" />
              <Link role="menuitem" to="/settings/preferences" onClick={() => setMoreOpen(false)} className={menuRow}>
                <OSlidersVer size={14} className="text-muted-foreground" /> {t('menu.preferences', { defaultValue: t('sp.prefs') })}
              </Link>
              <div role="separator" className="mx-2 h-[9px] bg-border bg-clip-content py-1" />
              <button role="menuitem" type="button" onClick={() => void triggerRestart('restart')} className={menuRow}>
                <RotateCcw size={14} className="text-muted-foreground" /> {t('menu.restartService', { defaultValue: t('sp.restart') })}
              </button>
              <button role="menuitem" type="button" onClick={() => void triggerRestart('redeploy')} className={menuRow}>
                <RefreshCw size={14} className="text-muted-foreground" /> {t('menu.redeploy', { defaultValue: t('sp.rebuild') })}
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
        className={railCls(false)}
      >
        <OGlobe size={18} />
      </button>

      <Link
        to="/settings"
        title={t('sp.settings', { defaultValue: 'Settings' })}
        aria-label={t('sp.settings', { defaultValue: 'Settings' })}
        className={railCls(active === 'settings')}
      >
        <OSettingsGear size={18} />
      </Link>
    </>
  )
}
