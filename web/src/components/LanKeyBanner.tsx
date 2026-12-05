import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ShieldAlert, X } from 'lucide-react'

const DISMISS_KEY = 'dw-lan-open-dismissed'

/** Amber nudge shown once when the UI is reached over a non-loopback host
 *  while the backend has no DEVIN_WEB_ADMIN_KEY — anyone on the LAN can
 *  then drive sessions. Localhost access stays silent (that's the normal
 *  single-user case). */
export default function LanKeyBanner() {
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  useEffect(() => {
    try { if (localStorage.getItem(DISMISS_KEY) === '1') return } catch { /* private mode */ }
    const h = location.hostname
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return
    fetch('/api/health').then((r) => r.json())
      .then((j) => { if (!j.keyRequired) setShow(true) })
      .catch(() => {})
  }, [])
  if (!show) return null
  return (
    <div className="fixed left-1/2 top-[52px] z-[70] flex max-w-[min(92vw,540px)] -translate-x-1/2 items-center gap-2 rounded-full border border-amber-500/35 bg-card/95 px-3 py-1 text-[12px] leading-[18px] shadow-md backdrop-blur-md">
      <ShieldAlert size={14} className="shrink-0 text-amber-500" />
      <span className="truncate text-muted-foreground" title={`${t('lanOpen.title')} — ${t('lanOpen.body')}`}>
        <span className="font-medium text-amber-600 dark:text-amber-400">{t('lanOpen.title')}</span>
        <span className="hidden sm:inline">{' · '}{t('lanOpen.body')}</span>
      </span>
      <Link to="/settings/service" className="shrink-0 font-medium text-amber-600 underline underline-offset-2 hover:opacity-80 dark:text-amber-400">
        {t('lanOpen.fix')}
      </Link>
      <button
        type="button"
        aria-label={t('lanOpen.dismiss')}
        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => { try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* ignore */ } setShow(false) }}
      >
        <X size={13} />
      </button>
    </div>
  )
}
