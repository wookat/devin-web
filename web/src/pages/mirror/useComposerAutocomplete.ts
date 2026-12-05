import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { adminFetch } from '@/lib/api'
import { type ComposerEditorHandle } from '@/components/ComposerEditor'
import { type ComposerMetaT, type SuggestItem, AT_CATEGORIES } from './composerMeta'
import { type LocalCfg } from './pageBits'

/** Composer autocomplete (`/`, `@`, `!`), Devin Coach precheck, and queued-prompt
 *  operations extracted out of AdminMirror for clean modular separation. */
export function useComposerAutocomplete({
  id,
  isDraft,
  isVisitor,
  draftCwd,
  input,
  setInput,
  mode,
  localCfg,
  editorRef,
  composerMeta,
  setComposerMeta,
}: {
  id: string
  isDraft: boolean
  isVisitor: boolean
  draftCwd: string
  input: string
  setInput: React.Dispatch<React.SetStateAction<string>>
  mode: string
  localCfg: LocalCfg | null
  editorRef: RefObject<ComposerEditorHandle | null>
  composerMeta: ComposerMetaT | null
  setComposerMeta: React.Dispatch<React.SetStateAction<ComposerMetaT | null>>
}) {
  const { t } = useTranslation()
  const [queued, setQueued] = useState<{ id: string; text: string }[]>([])
  const [editingQ, setEditingQ] = useState<string | null>(null)
  const editingQRef = useRef<string | null>(null)
  useEffect(() => { editingQRef.current = editingQ }, [editingQ])
  useEffect(() => { setQueued([]); setEditingQ(null) }, [id])

  const draftIdRef = useRef<string>(
    crypto.randomUUID?.() ?? `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
  )
  const [findings, setFindings] = useState<{ finding_type: string; explanation: string }[]>([])
  const [scanState, setScanState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle')
  const coachMode = localStorage.getItem('dw-coach-precheck-mode') || 'warning_only'
  const [confirmSendOpen, setConfirmSendOpen] = useState(false)
  const findingsSinceRef = useRef<number | null>(null)
  const confirmedDraftRef = useRef<string | null>(null)
  const hasFindings = findings.length > 0
  useEffect(() => { findingsSinceRef.current = hasFindings ? Date.now() : null }, [hasFindings])
  const autoSendRef = useRef<string | null>(null)
  const [autoSendTick, setAutoSendTick] = useState(0)

  useEffect(() => {
    if (!input.trim() || isVisitor) { setFindings([]); return }
    const text = input
    const tm = window.setTimeout(() => {
      void adminFetch<{ findings: { finding_type: string; explanation: string }[] }>('/api/admin/mirror/precheck', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          draft_id: draftIdRef.current,
          devin_mode: mode === 'SWE-1.7' ? 'swe' : mode.toLowerCase().startsWith('fusion') ? 'fusion' : mode.toLowerCase(),
          session_id: id,
        }),
      }).then((r) => setFindings(r.findings || [])).catch(() => {})
    }, 2500)
    return () => window.clearTimeout(tm)
  }, [input, mode, id, isVisitor])

  const [sugIdx, setSugIdx] = useState(0)
  const [atCat, setAtCat] = useState<string | null>(null)
  const [indexedPaths, setIndexedPaths] = useState<string[] | null>(null)
  useEffect(() => setIndexedPaths(null), [id])
  useEffect(() => {
    if (atCat !== 'files' || indexedPaths || isVisitor) return
    void adminFetch<{ paths: string[] }>(`/api/admin/mirror/indexed-paths?${isDraft ? `cwd=${encodeURIComponent(draftCwd || '')}` : `session=${encodeURIComponent(id)}`}`)
      .then((r) => setIndexedPaths(r.paths || []))
      .catch(() => setIndexedPaths([]))
  }, [atCat, indexedPaths, isVisitor, isDraft, id, draftCwd])
  useEffect(() => { if (isDraft) setIndexedPaths(null) }, [isDraft, draftCwd])

  const trigger = useMemo(() => {
    const m = /(^|\s)([/@!])([\w\u4e00-\u9fff./-]*)$/.exec(input)
    return m ? { char: m[2] as '/' | '@' | '!', query: m[3].toLowerCase() } : null
  }, [input])

  useEffect(() => {
    if (!trigger || trigger.char !== '@') setAtCat(null)
  }, [trigger])

  useEffect(() => {
    if ((!trigger && !isDraft) || composerMeta || isVisitor) return
    void adminFetch<ComposerMetaT>('/api/admin/composer-meta').then(setComposerMeta).catch(() => {})
  }, [trigger, composerMeta, isVisitor, isDraft, setComposerMeta])

  const suggestions = useMemo((): SuggestItem[] => {
    if (!trigger || !composerMeta) return []
    const q = trigger.query
    if (trigger.char === '/') {
      const src = localCfg?.commands?.length
        ? localCfg.commands.map((c) => ({ command: c.name, description: c.description ?? '', hint: c.input?.hint }))
        : composerMeta.commands
      const cmds = src
        .filter((c) => c.command !== 'btw' && c.command.toLowerCase().includes(q))
        .map((c) => ({ key: `cmd-${c.command}`, title: `/${c.command}${c.hint ? ` ${c.hint}` : ''}`, sub: c.description, insert: `/${c.command} ` }))
      const cmdNames = new Set(src.map((c) => c.command))
      const skills = composerMeta.skills
        .filter((s) => !cmdNames.has(s.name) && (s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)))
        .slice(0, 8)
        .map((s) => ({ key: `skill-${s.repo}-${s.name}`, title: s.name, sub: s.description, insert: `${s.name} ` }))
      return [...cmds, ...skills]
    }
    if (trigger.char === '!') {
      return (composerMeta.playbooks ?? [])
        .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.shortcut ?? '').toLowerCase().includes(q))
        .slice(0, 12)
        .map((p) => ({
          key: `pb-${p.name}`,
          title: p.shortcut ? `!${p.shortcut}` : p.name,
          sub: p.name,
          insert: p.prompt ? `${p.prompt} ` : `!${p.shortcut ?? p.name} `,
        }))
    }
    if (trigger.char === '@') {
      if (!atCat) {
        return AT_CATEGORIES.map((c) => ({ ...c, title: t(c.title), sub: t(c.sub) }))
          .filter((c) => c.title.toLowerCase().includes(q))
          .map((c) => ({ key: `cat-${c.cat}`, title: c.title, sub: c.sub, insert: '', cat: c.cat }))
      }
      if (atCat === 'skills') {
        return composerMeta.skills
          .filter((s) => s.name.toLowerCase().includes(q))
          .slice(0, 10)
          .map((s) => ({ key: `skill-${s.repo}-${s.name}`, title: s.name, sub: s.description, insert: `${s.name} ` }))
      }
      if (atCat === 'files') {
        if (!q) return []
        return (indexedPaths || [])
          .filter((p) => p.toLowerCase().includes(q))
          .slice(0, 10)
          .map((p) => {
            const i = p.lastIndexOf('/')
            return { key: `file-${p}`, title: i >= 0 ? p.slice(i + 1) : p, sub: i >= 0 ? p.slice(0, i) : '', insert: `${p} ` }
          })
      }
      if (atCat === 'repos') {
        return composerMeta.repos
          .filter((r) => r.name.toLowerCase().includes(q))
          .slice(0, 10)
          .map((r) => ({ key: `repo-${r.org}`, title: r.name, sub: r.org, insert: `${r.org} ` }))
      }
      if (atCat === 'sessions') {
        return composerMeta.sessions
          .filter((s) => s.title.toLowerCase().includes(q))
          .slice(0, 10)
          .map((s) => ({ key: `ses-${s.id}`, title: s.title, sub: s.snippet, insert: `${s.id} ` }))
      }
      if (atCat === 'secrets') {
        return (composerMeta.secrets ?? [])
          .filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
          .slice(0, 12)
          .map((s) => ({ key: `sec-${s.name}`, title: s.name, sub: s.description, insert: `@secrets:${s.name} ` }))
      }
    }
    return []
  }, [trigger, composerMeta, atCat, indexedPaths, localCfg, t])

  useEffect(() => { setSugIdx(0) }, [input, atCat])

  const openMention = useCallback((cat: string) => {
    setAtCat(cat)
    setInput((v) => (v && !/\s$/.test(v) ? `${v} @` : `${v}@`))
    editorRef.current?.focus()
    if (!composerMeta && !isVisitor) void adminFetch<ComposerMetaT>('/api/admin/composer-meta').then(setComposerMeta).catch(() => {})
  }, [composerMeta, isVisitor, editorRef, setInput, setComposerMeta])

  const applySuggestion = useCallback((s: SuggestItem) => {
    if (s.cat) {
      setAtCat(s.cat)
      setInput((v) => v.replace(/(^|\s)@[\w\u4e00-\u9fff./-]*$/, '$1@'))
      return
    }
    if (editorRef.current) {
      const icon = s.key.startsWith('sec-') ? 'lock'
        : s.key.startsWith('repo-') ? 'repo'
          : s.key.startsWith('file-') ? 'file'
            : s.key.startsWith('ses-') ? 'session'
              : null
      if (icon) {
        const tooltip = icon === 'repo'
          ? (s.sub ? `${s.sub} (repo)` : '(repo)')
          : icon === 'file'
            ? (s.sub ? `${s.sub}/${s.title}` : s.title)
            : s.sub || s.title
        editorRef.current.insertPill(s.insert.trimEnd(), s.title, icon, tooltip)
        return
      }
    }
    setInput((v) => v.replace(/(^|\s)([/!@$])[\w\u4e00-\u9fff./-]*$/, `$1${s.insert}`))
  }, [editorRef, setInput])

  const queueOpReq = useCallback(async (payload: { op: string; id?: string; ids?: string[]; held?: boolean; message?: string }) => {
    if (isVisitor) return false
    const r = await adminFetch<{ ok: boolean }>(`/api/admin/session/${id}/queue-op`, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    }).catch(() => null)
    return r?.ok === true
  }, [id, isVisitor])

  const queueOp = useCallback(async (op: 'remove' | 'send_now', qid: string) => {
    if (await queueOpReq({ op, id: qid })) setQueued((q) => q.filter((m) => m.id !== qid))
  }, [queueOpReq])

  const queueEditStart = useCallback(async (qid: string, text: string) => {
    setEditingQ(qid)
    setInput(text)
    void queueOpReq({ op: 'hold', id: qid, held: true })
  }, [queueOpReq, setInput])

  const queueEditSubmit = useCallback(async (qid: string, text: string) => {
    const ok = await queueOpReq({ op: 'edit', id: qid, message: text })
    if (ok) {
      await queueOpReq({ op: 'send_now', id: qid })
      void queueOpReq({ op: 'hold', id: qid, held: false })
      setQueued((q) => q.filter((m) => m.id !== qid))
    }
    setEditingQ(null)
  }, [queueOpReq])

  const queueReorder = useCallback(async (fromId: string, toId: string) => {
    setQueued((q) => {
      const from = q.findIndex((m) => m.id === fromId)
      const to = q.findIndex((m) => m.id === toId)
      if (from < 0 || to < 0 || from === to) return q
      const next = [...q]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      void queueOpReq({ op: 'reorder', ids: next.map((m) => m.id) })
      return next
    })
  }, [queueOpReq])

  const queueSend = useCallback(async (text: string) => {
    if (isVisitor) return
    const r = await adminFetch<{ ok: boolean; id?: string }>(`/api/admin/session/${id}/queue`, {
      method: 'POST',
      body: JSON.stringify({ message: text }),
      headers: { 'content-type': 'application/json' },
    }).catch(() => null)
    if (r?.ok && r.id) {
      const qid = r.id
      setQueued((q) => [...q, { id: qid, text }])
    }
  }, [id, isVisitor])

  return {
    queued, setQueued, editingQ, editingQRef,
    queueOpReq, queueOp, queueEditStart, queueEditSubmit, queueReorder, queueSend,
    coachMode, findings, setFindings, findingsSinceRef,
    scanState, setScanState,
    confirmSendOpen, setConfirmSendOpen, confirmedDraftRef,
    autoSendRef, autoSendTick, setAutoSendTick,
    sugIdx, setSugIdx, atCat, setAtCat,
    trigger, suggestions, openMention, applySuggestion,
  }
}
