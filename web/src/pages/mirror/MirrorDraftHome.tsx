import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Folder as FolderIcon, MessageSquare, Terminal, Sparkles } from 'lucide-react'
import { DwWordmark } from '@/components/DwMark'
import { cn } from '@/lib/utils'
import { type ComposerMetaT } from './composerMeta'
import { DraftExplorer } from './DraftExplorer'

function splitDirParts(dir: string): { name: string; parent: string } {
  const clean = dir.replace(/[\\/]+$/, '')
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  if (idx <= 0) return { name: clean || '/', parent: '' }
  return { name: clean.slice(idx + 1), parent: clean.slice(0, idx) }
}

export function MirrorDraftHero({ draftFolder }: { draftFolder: string }) {
  const { t } = useTranslation()
  return (
    <div className="home-hero-header mx-auto mt-auto flex w-full max-w-[700px] flex-col items-center gap-2 px-6 pb-5 text-center">
      <DwWordmark height={24} className="text-foreground" />
      <p className="text-[13px] leading-[18px] text-muted-foreground">
        {t('menu.draftHint')}{draftFolder ? t('menu.draftHintFolder', { folder: draftFolder }) : ''}
      </p>
    </div>
  )
}

export function MirrorDraftBelow({
  draftCwd,
  setDraftCwd,
  recentCwds,
  composerMeta,
  setInput,
  nav,
}: {
  draftCwd: string
  setDraftCwd: (dir: string) => void
  recentCwds: string[]
  composerMeta: ComposerMetaT | null
  setInput: React.Dispatch<React.SetStateAction<string>>
  nav: (path: string) => void
}) {
  const { t } = useTranslation()

  // Filter noisy bare home roots when deeper project folders exist, and dedupe Untitled sessions
  const cleanCwds = useMemo(() => {
    const list = recentCwds.filter(Boolean)
    if (list.length <= 1) return list
    return list.filter((d) => !/^\/home\/[^/]+\/?$/.test(d) || list.length <= 2).slice(0, 5)
  }, [recentCwds])

  const cleanSessions = useMemo(() => {
    const raw = composerMeta?.sessions ?? []
    const named = raw.filter((s) => s.title && s.title !== 'Untitled session')
    return (named.length >= 3 ? named : raw).slice(0, 3)
  }, [composerMeta?.sessions])

  const cleanCommands = useMemo(
    () => (composerMeta?.commands ?? []).filter((c) => !['logout', 'login'].includes(c.command)).slice(0, 5),
    [composerMeta?.commands],
  )
  const cleanSkills = useMemo(() => (composerMeta?.skills ?? []).slice(0, 4), [composerMeta?.skills])

  return (
    <div className="mx-auto mb-auto w-full max-w-[692px] px-6 pb-8">
      {draftCwd && <DraftExplorer root={draftCwd} />}
      {cleanCwds.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-[11.5px] font-medium text-muted-foreground">{t('draft.recentProjects')}</p>
            <button onClick={() => nav('/admin/sessions')} className="cursor-pointer text-[12px] leading-[16px] text-muted-foreground transition-colors hover:text-foreground">
              {t('draft.viewAll')}
            </button>
          </div>
          <div className="overflow-hidden rounded-[10px] border border-border-secondary bg-wash/40">
            {cleanCwds.map((dir) => {
              const { name, parent } = splitDirParts(dir)
              const active = draftCwd === dir
              return (
                <button
                  key={dir}
                  onClick={() => setDraftCwd(active ? '' : dir)}
                  title={dir}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-2 border-b border-border-secondary px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-tint-secondary',
                    active && 'bg-tint-secondary',
                  )}
                >
                  <FolderIcon size={13.5} className="shrink-0 text-muted-foreground" />
                  <span className="shrink-0 text-[12.5px] font-medium leading-[18px] text-foreground">{name}</span>
                  {parent && <span className="min-w-0 flex-1 truncate font-mono text-[11px] leading-[16px] text-muted-foreground/75">{parent}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {(cleanSessions.length > 0 || cleanCommands.length > 0 || cleanSkills.length > 0) && (
        <div className="mt-4 flex w-full flex-col gap-3 text-left">
          {cleanSessions.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11.5px] font-medium text-muted-foreground">{t('draft.recent')}</p>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {cleanSessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => nav(`/admin/${s.id}`)}
                    className="flex min-w-0 cursor-pointer items-center gap-2 rounded-[8px] border border-border-secondary bg-wash/40 px-2.5 py-2 text-left transition-colors hover:bg-tint-secondary"
                  >
                    <MessageSquare size={13} className="shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate text-[12.5px] leading-[18px] text-foreground">{s.title || s.id}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {(cleanCommands.length > 0 || cleanSkills.length > 0) && (
            <div>
              <p className="mb-1.5 text-[11.5px] font-medium text-muted-foreground">{t('draft.try')}</p>
              <div className="flex flex-wrap gap-1.5">
                {cleanCommands.map((c) => (
                  <button
                    key={`c:${c.command}`}
                    title={c.description}
                    onClick={() => setInput(`/${c.command} `)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-secondary bg-wash/40 px-2.5 py-1 text-[12px] leading-[16px] text-muted-foreground transition-colors hover:bg-tint-secondary hover:text-foreground"
                  >
                    <Terminal size={11} className="opacity-70" />
                    /{c.command}
                  </button>
                ))}
                {cleanSkills.map((s) => (
                  <button
                    key={`s:${s.name}`}
                    title={s.description ?? s.name}
                    onClick={() => setInput((v) => (v ? `${v.replace(/\s+$/, '')} @${s.name} ` : `@${s.name} `))}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-secondary bg-wash/40 px-2.5 py-1 text-[12px] leading-[16px] text-muted-foreground transition-colors hover:bg-tint-secondary hover:text-foreground"
                  >
                    <Sparkles size={11} className="opacity-70" />
                    @{s.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
