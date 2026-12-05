import { useEffect, useState, type MutableRefObject } from 'react'
import { adminFetch } from '@/lib/api'
import { sessionFetch } from '@/lib/viewer'
import { type ComposerMetaT } from './composerMeta'
import { type LocalCfg, type SessionDetail, EFFORT_SUFFIX_RE, modeOfVersion } from './pageBits'

let lastSeenLocalCfg: LocalCfg | null = null
/** cfg cache per agent — switching the draft picker must show THAT
 *  agent's models/modes, not whatever the last session echoed. */
const lastCfgByAgent = new Map<string, LocalCfg>()
/** Per-session cfg cache — session A's config must never warm-start session B
 *  (module-level sharing was the "previous model / Ultra" flash on navigation). */
const lastSeenCfgBySid = new Map<string, LocalCfg>()

export function useLocalSessionConfig({
  id,
  isDraft,
  isVisitor,
  draftAgent,
  draftPicks,
  detail,
  graduateTl,
  setComposerMeta,
}: {
  id: string
  isDraft: boolean
  isVisitor: boolean
  draftAgent: string
  draftPicks: MutableRefObject<{ configId: string; value: string }[]>
  detail: SessionDetail | null
  graduateTl: MutableRefObject<(() => void) | null>
  setComposerMeta: React.Dispatch<React.SetStateAction<ComposerMetaT | null>>
}) {
  const [modeOpen, setModeOpen] = useState(false)
  const [sModeOpen, setSModeOpen] = useState(false)
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null)
  const [optimisticVersion, setOptimisticVersion] = useState<string | null>(null)
  const [localCfgState, setLocalCfgState] = useState<{ cfg: LocalCfg | null; sid: string | null }>(
    () => ({ cfg: isDraft ? lastSeenLocalCfg : null, sid: isDraft ? 'draft' : (id || null) }),
  )

  const setLocalCfg = (cfgOrFn: LocalCfg | null | ((p: LocalCfg | null) => LocalCfg | null), sid?: string | null) => {
    const cur = isDraft ? 'draft' : (id || null)
    setLocalCfgState((prev) => {
      const base = prev.sid === cur ? prev.cfg : null
      return { cfg: typeof cfgOrFn === 'function' ? cfgOrFn(base) : cfgOrFn, sid: sid === undefined ? cur : sid }
    })
  }

  const localCfg = localCfgState.sid === (isDraft ? 'draft' : (id || null)) ? localCfgState.cfg : null
  const [cfgFetched, setCfgFetched] = useState(false)
  const [cfgTick, setCfgTick] = useState(0)

  useEffect(() => {
    let alive = true
    if (isVisitor || !id) { setLocalCfg(null, id || null); setCfgFetched(false); return }
    if (isDraft) {
      const c = lastCfgByAgent.get(draftAgent) ?? null
      setLocalCfg(c)
      setCfgFetched(c?.model != null)
      return
    }
    setLocalCfg(lastSeenCfgBySid.get(id) ?? null, id)
    setCfgFetched(false)
    sessionFetch<LocalCfg>('/config')
      .then((c) => {
        if (alive) {
          lastSeenCfgBySid.set(id, c)
          lastSeenLocalCfg = c
          setLocalCfg(c, id)
          setCfgFetched(true)
        }
      })
      .catch(() => { if (alive) setCfgFetched(true) })
    return () => { alive = false }
  }, [id, isVisitor, cfgTick, isDraft, draftAgent]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isDraft || isVisitor) return
    const cachedCfg = lastCfgByAgent.get(draftAgent)
    if (cachedCfg && (cachedCfg.model != null || (!!draftAgent && draftAgent !== 'devin'))) {
      setLocalCfg(cachedCfg)
      setCfgFetched(true)
      return
    }
    void adminFetch<ComposerMetaT>(`/api/admin/composer-meta?agent=${draftAgent ?? ''}`)
      .then((m) => {
        setComposerMeta((prev) => prev ?? m)
        if (!m.cfg) return
        const cfg: LocalCfg = { ...m.cfg }
        const lc = m.last_config ?? {}
        if (lc.mode ?? lc._mode) cfg.mode = lc.mode ?? lc._mode ?? cfg.mode
        if (Object.keys(lc).length) {
          cfg.options = (cfg.options ?? []).map((o) => {
            const v = o.id ? lc[o.id] : undefined
            if (v == null) return o
            const leaves = (o.options ?? []).flatMap((x) => ((x as { options?: { value: string }[] }).options ?? [x]))
            return leaves.some((l) => l.value === v) ? { ...o, currentValue: v } : o
          })
          if (cfg.model && lc[cfg.model.id]) {
            const v = lc[cfg.model.id]
            if (cfg.model.options.some((o) => o.value === v)) {
              cfg.model = { ...cfg.model, current: v, currentName: cfg.model.options.find((o) => o.value === v)?.name ?? v }
            }
          }
        }
        lastSeenLocalCfg = cfg
        if (cfg.model != null || (!!draftAgent && draftAgent !== 'devin')) {
          lastCfgByAgent.set(draftAgent, cfg)
        }
        setLocalCfg(cfg)
        setCfgFetched(true)
      })
      .catch(() => {})
  }, [isDraft, isVisitor, draftAgent, setComposerMeta]) // eslint-disable-line react-hooks/exhaustive-deps

  const chooseLocalOptions = (pairs: { configId: string; value: string }[]) => {
    setModeOpen(false)
    setSModeOpen(false)
    graduateTl.current?.()
    setLocalCfg((prev) => {
      if (!prev) return prev
      const options = (prev.options ?? []).map((o) => {
        const hit = pairs.find((p) => p.configId === o.id)
        return hit ? { ...o, currentValue: hit.value } : o
      })
      const modeHit = pairs.find((p) => configIdIsMode(p.configId))
      const modelHit = prev.model ? pairs.find((p) => p.configId === prev.model!.id) : undefined
      const model = prev.model && modelHit
        ? { ...prev.model, current: modelHit.value, currentName: prev.model.options.find((o) => o.value === modelHit.value)?.name ?? modelHit.value }
        : prev.model
      const next = { ...prev, options, model, ...(modeHit ? { mode: modeHit.value } : {}) }
      if (isDraft) {
        lastSeenLocalCfg = next
        lastCfgByAgent.set(draftAgent, next)
      }
      return next
    })
    if (isDraft) {
      draftPicks.current = [...draftPicks.current.filter((p) => !pairs.some((q) => q.configId === p.configId)), ...pairs]
      return
    }
    void Promise.all(pairs.map((p) => sessionFetch('/config', { method: 'POST', body: JSON.stringify(p) }).catch(() => null)))
      .then(() => sessionFetch<LocalCfg>('/config'))
      .then((c) => {
        lastSeenLocalCfg = c
        if (id) lastSeenCfgBySid.set(id, c)
        setLocalCfg(c)
      })
      .catch(() => {})
  }

  const chooseLocalOption = (configId: string, value: string) => chooseLocalOptions([{ configId, value }])

  const localGroups = localCfg?.options ?? []
  const localModeGroup = localGroups.find((o) => o.id === 'mode' || o.id === '_mode' || o.category === 'mode')
  const effortGroup = localGroups.find((o) => o.id === 'thought_level')
  const speedGroup = localGroups.find((o) => o.id === 'speed' || o.category === 'model_config')
  const extraGroups = localGroups.filter((o) => o !== localModeGroup && o !== effortGroup && o !== speedGroup && o.id !== 'model' && (o.options?.length ?? 0) > 0)
  const localModeCurrent = localCfg?.mode ?? localModeGroup?.currentValue
  const localModeOpt = localModeGroup?.options?.find((o) => o.value === localModeCurrent)
  const effortCurName = effortGroup?.options?.find((o) => o.value === effortGroup.currentValue)?.name
  const speedCurName = speedGroup?.options?.find((o) => o.value === speedGroup.currentValue)?.name
  const modelPillLabel = localCfg?.model
    ? (localCfg.model.currentName || 'Model')
      + (EFFORT_SUFFIX_RE.test(localCfg.model.current) && effortCurName ? ` · ${effortCurName}` : '')
      + (speedCurName && speedCurName !== 'Standard' ? ` · ${speedCurName}` : '')
    : null
  const currentVersion = detail?.session.current_devin_version ?? null
  const pillVersion = selectedVersion ?? optimisticVersion ?? currentVersion ?? 'devin-ultra'
  const mode = modeOfVersion(pillVersion)

  useEffect(() => {
    if (optimisticVersion && currentVersion === optimisticVersion) setOptimisticVersion(null)
  }, [currentVersion, optimisticVersion])

  return {
    modeOpen, setModeOpen,
    sModeOpen, setSModeOpen,
    selectedVersion, setSelectedVersion,
    optimisticVersion, setOptimisticVersion,
    localCfg, cfgFetched, setCfgTick,
    chooseLocalOption, chooseLocalOptions,
    localModeGroup, localModeOpt, localModeCurrent,
    effortGroup, speedGroup, extraGroups,
    modelPillLabel, currentVersion, pillVersion, mode,
  }
}

function configIdIsMode(id: string) {
  return id === 'mode' || id === '_mode'
}
