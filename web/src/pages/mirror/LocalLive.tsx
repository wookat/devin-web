import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Expand, Shrink, Monitor, Globe, Loader2, Power, CornerDownLeft, ChevronLeft, ChevronRight, RotateCw, ChevronDown, Check, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { adminKey } from '@/lib/api'

type StreamQuality = 'auto' | 'sharp' | 'saver'

const VK: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27,
  PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Insert: 45, Delete: 46,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117,
  F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
}
const BTN = ['left', 'middle', 'right'] as const
const modsOf = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) =>
  (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)

function LocalBrowser({ autoStart = false }: { autoStart?: boolean }) {
  const { t } = useTranslation()
  const [running, setRunning] = useState<boolean | null>(null)
  const [starting, setStarting] = useState(false)
  const [exeOk, setExeOk] = useState(true)
  const [frame, setFrame] = useState('')
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  const wsRef = useRef<WebSocket | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lastClickAt = useRef(0)
  const lastMoveAt = useRef(0)
  const pressed = useRef(new Set<number>())
  const autoTriedRef = useRef(false)
  const manualClosedRef = useRef(false)
  const urlRef = useRef(url)
  urlRef.current = url

  const send = useCallback((o: Record<string, unknown>) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o))
  }, [])

  const pushResize = useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.width >= 200 && r.height >= 200) {
      send({ t: 'resize', w: Math.round(r.width), h: Math.round(r.height) })
    }
  }, [send])

  const launchNow = useCallback((targetUrl?: string) => {
    manualClosedRef.current = false
    setErr('')
    setStarting(true)
    send({ t: 'open', url: (targetUrl ?? urlRef.current).trim() || 'about:blank' })
  }, [send])

  useEffect(() => {
    let dead = false
    let ws: WebSocket | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/browser${adminKey() ? `?key=${encodeURIComponent(adminKey())}` : ''}`)
      wsRef.current = ws
      ws.onmessage = (ev) => {
        let o: { t?: string; running?: boolean; exe?: boolean; url?: string; d?: string; error?: string }
        try { o = JSON.parse(String(ev.data)) } catch { return }
        if (o.t === 'status') {
          const isRun = !!o.running
          const hasExe = o.exe !== false
          setRunning(isRun)
          setExeOk(hasExe)
          if (o.url) setUrl(o.url)
          if (isRun) {
            setStarting(false)
            setErr('')
          } else if (autoStart && hasExe && !autoTriedRef.current && !manualClosedRef.current) {
            autoTriedRef.current = true
            setStarting(true)
            ws?.send(JSON.stringify({ t: 'open', url: urlRef.current.trim() || 'about:blank' }))
          }
        } else if (o.t === 'frame' && typeof o.d === 'string') {
          setFrame(`data:image/jpeg;base64,${o.d}`)
          setRunning(true)
          setStarting(false)
          setErr('')
        } else if (o.t === 'nav' && o.url) {
          setUrl(o.url)
        } else if (o.t === 'closed') {
          setRunning(false)
          setStarting(false)
          setFrame('')
        } else if (o.t === 'error' && o.error) {
          setErr(o.error)
          setStarting(false)
        }
      }
      ws.onclose = () => { if (!dead) retry = setTimeout(connect, 2500) }
    }
    connect()
    return () => { dead = true; if (retry) clearTimeout(retry); ws?.close(); wsRef.current = null }
  }, [autoStart])

  // Keep Chromium viewport matched to the live panel container (zero black letterbox bars)
  useEffect(() => {
    if (!running) return
    pushResize()
    const el = canvasRef.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(pushResize, 200)
    })
    ro.observe(el)
    return () => { clearTimeout(timer); ro.disconnect() }
  }, [running, pushResize])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const stop = (e: WheelEvent) => e.preventDefault()
    el.addEventListener('wheel', stop, { passive: false })
    return () => el.removeEventListener('wheel', stop)
  }, [running])

  useEffect(() => { if (running) inputRef.current?.focus() }, [running])

  const pos = (e: { clientX: number; clientY: number }) => {
    const img = imgRef.current
    if (!img || !img.naturalWidth) return null
    const r = img.getBoundingClientRect()
    const scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
    const w = img.naturalWidth * scale
    const h = img.naturalHeight * scale
    const u = (e.clientX - (r.left + (r.width - w) / 2)) / w
    const v = (e.clientY - (r.top + (r.height - h) / 2)) / h
    if (u < 0 || u > 1 || v < 0 || v > 1) return null
    return { u, v }
  }

  const go = (e: FormEvent) => {
    e.preventDefault()
    if (url.trim()) send({ t: 'navigate', url: url.trim() })
  }

  const navBtnCls = 'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-tint-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-35'

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <form onSubmit={go} className="flex items-center gap-1">
        <button type="button" disabled={!running} onClick={() => send({ t: 'back' })} title={t('live.back')} aria-label={t('live.back')} className={navBtnCls}><ChevronLeft size={14} /></button>
        <button type="button" disabled={!running} onClick={() => send({ t: 'forward' })} title={t('live.forward')} aria-label={t('live.forward')} className={navBtnCls}><ChevronRight size={14} /></button>
        <button type="button" disabled={!running} onClick={() => send({ t: 'reload' })} title={t('live.reload')} aria-label={t('live.reload')} className={navBtnCls}><RotateCw size={13} /></button>
        <div className="relative flex h-7 min-w-0 flex-1 items-center rounded-full border border-border-secondary bg-tint-tertiary px-3 focus-within:border-accent-primary focus-within:bg-card">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={!running}
            placeholder={t('live.urlPh')}
            className="h-full min-w-0 flex-1 bg-transparent pr-5 text-[12.5px] outline-none placeholder:text-muted-foreground/60 disabled:opacity-50"
          />
          <button type="submit" disabled={!running} title={t('live.go')} aria-label={t('live.go')} className="absolute right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-tint-secondary hover:text-foreground disabled:opacity-35">
            <CornerDownLeft size={11} />
          </button>
        </div>
        {running && (
          <button
            type="button"
            onClick={() => { manualClosedRef.current = true; send({ t: 'close' }) }}
            title={t('live.closeBrowser')}
            aria-label={t('live.closeBrowser')}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-tint-secondary hover:text-foreground"
          >
            <Power size={13} />
          </button>
        )}
      </form>
      <div ref={canvasRef} className="relative min-h-0 flex-1 overflow-hidden rounded-[8px] border border-border-secondary bg-[#0d0d0f]">
        {frame && <img ref={imgRef} src={frame} alt={t('live.browserAlt')} draggable={false} className="absolute inset-0 h-full w-full select-none object-contain" />}
        {running && (
          <textarea
            ref={inputRef}
            autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
            className="absolute inset-0 z-10 h-full w-full cursor-text resize-none bg-transparent opacity-0"
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              inputRef.current?.focus()
              const p = pos(e); if (!p) return
              const now = Date.now()
              const clickCount = now - lastClickAt.current < 400 ? 2 : 1
              lastClickAt.current = now
              send({ t: 'mouse', type: 'mousePressed', ...p, button: BTN[e.button] ?? 'left', clickCount, mods: modsOf(e) })
            }}
            onPointerUp={(e) => { const p = pos(e); if (!p) return; send({ t: 'mouse', type: 'mouseReleased', ...p, button: BTN[e.button] ?? 'left', mods: modsOf(e) }) }}
            onPointerMove={(e) => { const now = Date.now(); if (now - lastMoveAt.current < 33) return; lastMoveAt.current = now; const p = pos(e); if (!p) return; send({ t: 'mouse', type: 'mouseMoved', ...p, button: 'none', mods: modsOf(e) }) }}
            onWheel={(e) => { const p = pos(e); if (!p) return; const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1; send({ t: 'wheel', ...p, dx: e.deltaX * k, dy: e.deltaY * k, mods: modsOf(e) }) }}
            onKeyDown={(e) => {
              const vk = VK[e.key]
              const chord = (e.ctrlKey || e.metaKey) && e.key.length === 1 && e.key.toLowerCase() !== 'v'
              if (vk != null || chord) {
                e.preventDefault()
                const code = vk ?? e.key.toUpperCase().charCodeAt(0)
                pressed.current.add(code)
                send({ t: 'key', type: 'rawKeyDown', key: e.key, code: e.code, vk: code, mods: modsOf(e) })
              }
            }}
            onKeyUp={(e) => {
              const vk = VK[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : -1)
              if (vk >= 0 && pressed.current.delete(vk)) send({ t: 'key', type: 'keyUp', key: e.key, code: e.code, vk, mods: modsOf(e) })
            }}
            onInput={(e) => { const v = e.currentTarget.value; if (v) { send({ t: 'text', text: v }); e.currentTarget.value = '' } }}
            onPaste={(e) => { e.preventDefault(); const tx = e.clipboardData.getData('text'); if (tx) send({ t: 'text', text: tx }) }}
          />
        )}
        {(running === null || starting) && !err && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#0d0d0f]/80 text-[13px] text-white/75 backdrop-blur-sm">
            <Loader2 size={18} className="animate-spin text-white/70" />
            <span>{starting ? t('live.starting') : t('live.connecting')}</span>
          </div>
        )}
        {running === false && !starting && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-card p-5 text-center">
            {exeOk ? (
              <>
                <Globe size={26} className="text-muted-foreground" />
                <button type="button" onClick={() => launchNow()} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] bg-foreground px-3.5 text-[13px] font-medium text-background hover:opacity-90">
                  {err ? t('live.retry') : t('live.launch')}
                </button>
                <span className="max-w-[320px] text-[12px] leading-[18px] text-muted-foreground">{t('live.launchDesc')}</span>
              </>
            ) : (
              <span className="text-[13px] text-muted-foreground">{t('live.noBrowser')}</span>
            )}
            {err && <span className="max-w-[360px] break-all rounded-md bg-tint-red px-2.5 py-1.5 text-[12px] text-text-red">{err}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

function LocalDesktop({ quality, mon, control, onEnableControl }: { quality: StreamQuality; mon: 'primary' | 'virtual'; control: boolean; onEnableControl: () => void }) {
  const { t } = useTranslation()
  const imgRef = useRef<HTMLImageElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lastClickAt = useRef(0)
  const lastMoveAt = useRef(0)
  const pressed = useRef(new Set<number>())
  const [status, setStatus] = useState<'loading' | 'live' | 'error'>('loading')
  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => { setStatus('loading') }, [quality, mon, retryNonce])

  const post = useCallback((o: Record<string, unknown>) => {
    void fetch('/api/admin/screen/input', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(o),
    }).catch(() => {})
  }, [])

  const pos = (e: { clientX: number; clientY: number }) => {
    const img = imgRef.current
    if (!img || !img.naturalWidth) return null
    const r = img.getBoundingClientRect()
    const scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
    const w = img.naturalWidth * scale
    const h = img.naturalHeight * scale
    const u = (e.clientX - (r.left + (r.width - w) / 2)) / w
    const v = (e.clientY - (r.top + (r.height - h) / 2)) / h
    if (u < 0 || u > 1 || v < 0 || v > 1) return null
    return { u, v }
  }

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const stop = (e: WheelEvent) => e.preventDefault()
    el.addEventListener('wheel', stop, { passive: false })
    return () => el.removeEventListener('wheel', stop)
  }, [control])

  return (
    <div
      className={cn(
        'relative min-h-0 flex-1 overflow-hidden rounded-[8px] border bg-[#0d0d0f] transition-colors',
        control ? 'border-emerald-500/45' : 'border-border-secondary',
      )}
      onDoubleClick={() => { if (!control && status === 'live') onEnableControl() }}
    >
      {status !== 'error' && (
        <img
          key={`${quality}-${mon}-${retryNonce}`}
          ref={imgRef}
          src={`/api/admin/screen/live?q=${quality}&mon=${mon}&r=${retryNonce}`}
          alt={t('live.desktopAlt')}
          draggable={false}
          onLoad={() => setStatus('live')}
          onError={() => setStatus('error')}
          className={cn('absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-200', status === 'live' ? 'opacity-100' : 'opacity-0')}
        />
      )}
      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 text-[13px] text-white/70">
          <Loader2 size={18} className="animate-spin text-white/60" />
          <span>{t('live.connectingDesktop')}</span>
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-card/95 p-6 text-center">
          <AlertCircle size={26} className="text-muted-foreground" />
          <p className="max-w-[300px] text-[13px] leading-[18px] text-muted-foreground">{t('live.desktopErr')}</p>
          <button type="button" onClick={() => setRetryNonce((n) => n + 1)} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-background px-3 text-[13px] font-medium text-foreground shadow-shadow-L1 hover:bg-tint-secondary">
            <RotateCw size={13} />{t('live.retry')}
          </button>
        </div>
      )}
      {control && status === 'live' && (
        <textarea
          ref={inputRef}
          autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
          className="absolute inset-0 z-10 h-full w-full cursor-crosshair resize-none bg-transparent opacity-0"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            inputRef.current?.focus()
            const p = pos(e); if (!p) return
            const now = Date.now()
            const dbl = now - lastClickAt.current < 400
            lastClickAt.current = now
            post({ t: 'move', ...p })
            post({ t: 'button', btn: BTN[e.button]?.[0] ?? 'l', down: true })
            if (dbl) { post({ t: 'button', btn: 'l', down: false }); post({ t: 'button', btn: 'l', down: true }) }
          }}
          onPointerUp={(e) => { const p = pos(e); if (!p) return; post({ t: 'move', ...p }); post({ t: 'button', btn: BTN[e.button]?.[0] ?? 'l', down: false }) }}
          onPointerMove={(e) => { const now = Date.now(); if (now - lastMoveAt.current < 40) return; lastMoveAt.current = now; const p = pos(e); if (!p) return; post({ t: 'move', ...p }) }}
          onWheel={(e) => { const p = pos(e); if (!p) return; post({ t: 'move', ...p }); const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1; post({ t: 'wheel', dy: Math.trunc(e.deltaY * k) }) }}
          onKeyDown={(e) => {
            const vk = VK[e.key]
            const chord = (e.ctrlKey || e.metaKey) && e.key.length === 1
            if (vk != null || chord) {
              e.preventDefault()
              const code = vk ?? e.key.toUpperCase().charCodeAt(0)
              if (!pressed.current.has(code)) { pressed.current.add(code); post({ t: 'key', vk: code, down: true }) }
            }
          }}
          onKeyUp={(e) => {
            const vk = VK[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : -1)
            if (vk >= 0 && pressed.current.delete(vk)) post({ t: 'key', vk, down: false })
          }}
          onInput={(e) => { const v = e.currentTarget.value; if (v) { post({ t: 'text', text: v }); e.currentTarget.value = '' } }}
          onPaste={(e) => { e.preventDefault(); const tx = e.clipboardData.getData('text'); if (tx) post({ t: 'text', text: tx }) }}
        />
      )}
    </div>
  )
}

export function LocalLive({ quality = 'auto' }: { quality?: StreamQuality }) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'desktop' | 'browser'>('desktop')
  const [mon, setMon] = useState<'primary' | 'virtual'>('primary')
  const [control, setControl] = useState(false)
  const [q, setQ] = useState<StreamQuality>(quality)
  const [qOpen, setQOpen] = useState(false)
  const [full, setFull] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const qRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setQ(quality) }, [quality])
  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])
  useEffect(() => {
    if (!qOpen) return
    const onDown = (e: MouseEvent) => { if (qRef.current && !qRef.current.contains(e.target as Node)) setQOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [qOpen])

  const qOpts: { value: StreamQuality; label: string; desc: string }[] = [
    { value: 'auto', label: t('cp.qAuto'), desc: t('cp.qAutoD') },
    { value: 'sharp', label: t('cp.qSharp'), desc: t('cp.qSharpD') },
    { value: 'saver', label: t('cp.qSaver'), desc: t('cp.qSaverD') },
  ]
  const qLabel = qOpts.find((o) => o.value === q)?.label ?? t('cp.qAuto')

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-0 flex-1 flex-col px-2 pt-1 pb-0.5">
        {mode === 'desktop'
          ? <LocalDesktop quality={q} mon={mon} control={control} onEnableControl={() => setControl(true)} />
          : <LocalBrowser autoStart />}
      </div>

      {/* Official-aligned bottom control bar (matches app.devin.ai Computer bar) */}
      <div className="flex h-[40px] shrink-0 items-center gap-2 px-2.5 pb-1.5 pt-1 text-[13px] leading-[18px]">
        <div className="flex items-center gap-0.5 rounded-[8px] border border-border-secondary bg-wash p-0.5">
          {([['desktop', t('live.desktop'), Monitor], ['browser', t('live.browser'), Globe]] as const).map(([k, label, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={cn(
                'flex h-6 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors',
                mode === k ? 'bg-card text-foreground shadow-shadow-L1' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon size={13} />{label}
            </button>
          ))}
        </div>

        {mode === 'desktop' && (
          <button
            type="button"
            onClick={() => setControl((v) => !v)}
            title={control ? t('live.pauseCtl') : t('live.takeCtl')}
            className={cn(
              'inline-flex h-[28px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors',
              control
                ? 'border-emerald-500/40 bg-tint-green text-text-green'
                : 'border-border bg-elevated text-foreground hover:bg-tint-secondary',
            )}
          >
            <span className={cn('size-2 rounded-full', control ? 'bg-text-green' : 'bg-[#f53b3a]')} />
            {control ? t('live.controlling') : t('live.takeCtl')}
          </button>
        )}

        <div className="ml-auto flex items-center gap-1">
          {mode === 'desktop' && (
            <>
              <div ref={qRef} className="relative">
                <button type="button" onClick={() => setQOpen((v) => !v)} className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[12px] text-muted-foreground hover:bg-tint-secondary hover:text-foreground">
                  <span>{qLabel}</span><ChevronDown size={13} />
                </button>
                {qOpen && (
                  <div role="menu" className="absolute bottom-8 right-0 z-40 min-w-[200px] rounded-[10px] border border-border bg-popover p-1 shadow-shadow-L3">
                    {qOpts.map((opt) => (
                      <button key={opt.value} type="button" onClick={() => { setQ(opt.value); setQOpen(false) }} className="flex w-full cursor-pointer items-start gap-2 rounded-[6px] px-2 py-1.5 text-left hover:bg-tint-secondary">
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12.5px] leading-[18px] text-foreground">{opt.label}</span>
                          <span className="block text-[11.5px] leading-[15px] text-muted-foreground">{opt.desc}</span>
                        </span>
                        <span className="flex size-4 shrink-0 items-center justify-center">{q === opt.value && <Check size={13} className="text-muted-foreground" />}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMon((v) => (v === 'primary' ? 'virtual' : 'primary'))}
                title={mon === 'primary' ? t('live.monPrimary') : t('live.monAll')}
                className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[12px] text-muted-foreground hover:bg-tint-secondary hover:text-foreground"
              >
                <Monitor size={13} />
                <span className="hidden sm:inline">{mon === 'primary' ? t('live.monPrimary') : t('live.monAll')}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => (full ? void document.exitFullscreen() : void rootRef.current?.requestFullscreen())}
            title={full ? t('live.exitFull') : t('live.full')}
            aria-label={full ? t('live.exitFull') : t('live.full')}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-tint-secondary hover:text-foreground"
          >
            {full ? <Shrink size={14} /> : <Expand size={14} />}
          </button>
        </div>
      </div>
    </div>
  )
}
