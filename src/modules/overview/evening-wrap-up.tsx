import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { addDays } from '@/lib/repeat'
import { todayStr, type Task } from '@/lib/db/types'
import { taskKeys, useTaskMutations } from './api'
import { usePlanWrites, type MoveSnapshot, type PlanWriteResult } from './day-plan-api'
import { dayLabel, type DayPlanStats } from '@/lib/day-plan'
import { cn } from '@/lib/utils'

/** 一条余项的去向。默认「留在今天」——收尾是"确认"，不是"批量清空"。 */
export type Disposition = 'keep' | 'tomorrow' | 'later' | 'someday' | 'date'
interface Choice { kind: Disposition; date?: string }
const KEEP: Choice = { kind: 'keep' }

const DISPOSITIONS: Array<{ key: Exclude<Disposition, 'date'>; label: string; hint: string }> = [
  { key: 'keep', label: '留在今天', hint: '明天会变成逾期' },
  { key: 'tomorrow', label: '明天', hint: '改到明天' },
  { key: 'later', label: '待安排', hint: '清空日期，收进「以后 · 待安排」' },
  { key: 'someday', label: '将来', hint: '搁置，收进「以后 · 将来」' },
]

/** 一次已落库的调整：撤销与「统计补写」都依赖这份快照 */
interface AppliedRow {
  id: string
  title: string
  label: string
  choice: Choice
  task: Task
  before: { dueDate: string | null; status: Task['status'] }
  after: { dueDate: string | null; status: Task['status'] }
  /** 有目的日才有计划项的 from/to 两行；待安排/将来不写伪日期 */
  toDate: string | null
  snapshot?: MoveSnapshot
  failed?: boolean
  /** 任务成功、计划项失败：只提示统计未同步，不重做任务 */
  planUnsynced?: boolean
}

/**
 * 整理今日余项（v1.35 收尾，九项优化批次 1 重做）。
 *
 * 目标：晚上一次看清「今天计划了几项、完成几项、还剩几项」，逐条选去向，一次应用。
 * 关键约束：
 * - 默认全部「留在今天」；没有改动时主按钮只关闭面板。
 * - 按任务 ID 逐条 await，失败保留在面板可重试；撤销只还原成功项及其操作前快照。
 * - 任务成功但计划项失败时，只按原计划键补写，绝不重新改期。
 * - 不封账：当天可以重新打开继续整理。
 */
export function EveningWrapUp({ open, onOpenChange, tasks, stats, planError }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tasks: Task[]
  stats: DayPlanStats | null
  planError: boolean
}) {
  const { update } = useTaskMutations()
  const plan = usePlanWrites()
  const today = todayStr()
  const tomorrow = addDays(today, 1)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [phase, setPhase] = useState<'edit' | 'done'>('edit')
  const [applied, setApplied] = useState<AppliedRow[]>([])
  const [busy, setBusy] = useState(false)
  // 改期成功后任务已离开今日列表，从全量任务缓存核对撤销前状态。
  const qc = useQueryClient()

  useEffect(() => {
    if (!open) return
    setChoices({})
    setApplied([])
    setPhase('edit')
    setBusy(false)
  }, [open])

  const choiceOf = (t: Task): Choice => choices[t.id] ?? KEEP
  const labelFor = (c: Choice): string => {
    if (c.kind === 'tomorrow') return '明天'
    if (c.kind === 'date' && c.date) return dayLabel(c.date, today)
    if (c.kind === 'later') return '待安排'
    if (c.kind === 'someday') return '将来'
    return '留在今天'
  }
  const patchFor = (c: Choice): Partial<Task> => {
    if (c.kind === 'tomorrow') return { dueDate: tomorrow }
    if (c.kind === 'date' && c.date) return { dueDate: c.date }
    if (c.kind === 'later') return { dueDate: null }
    if (c.kind === 'someday') return { status: 'someday', dueDate: null }
    return {}
  }

  const rows = tasks
    .map(t => ({ t, choice: choiceOf(t) }))
    .filter(({ choice }) => choice.kind !== 'keep' && (choice.kind !== 'date' || Boolean(choice.date)))
  const hasIncompleteDate = tasks.some(t => { const c = choiceOf(t); return c.kind === 'date' && !c.date })
  const tally = tasks.reduce((acc, t) => {
    const k = choiceOf(t).kind
    acc[k] = (acc[k] ?? 0) + 1
    return acc
  }, {} as Record<Disposition, number>)
  const changes = rows.length

  const statsLine = planError
    ? '计划统计暂不可用'
    : stats
      ? `计划 ${stats.planned} · 完成 ${stats.done} · 剩余 ${stats.unfinished}${stats.moved > 0 ? ` · 已改期 ${stats.moved}` : ''}`
      : '计划统计加载中…'

  /** 逐条落库：任务成功才写计划项；计划项失败不回滚任务，只标记统计未同步 */
  async function applyRows(list: Array<{ t: Task; choice: Choice }>): Promise<AppliedRow[] | null> {
    if (busy) return null
    setBusy(true)
    const out: AppliedRow[] = []
    for (const { t, choice } of list) {
      const before = { dueDate: t.dueDate, status: t.status }
      const patch = patchFor(choice)
      const toDate = choice.kind === 'tomorrow' ? tomorrow : choice.kind === 'date' ? (choice.date ?? null) : null
      const snapshot = toDate ? plan.moveSnapshot(t, toDate) : undefined
      try {
        await update.mutateAsync({ id: t.id, patch })
        let planResult: PlanWriteResult = { ok: true }
        if (toDate) planResult = await plan.move(t, toDate, today)
        out.push({
          id: t.id, title: t.title, label: labelFor(choice), choice, task: t,
          before,
          after: { dueDate: patch.dueDate !== undefined ? patch.dueDate : t.dueDate, status: patch.status ?? t.status },
          toDate, snapshot,
          planUnsynced: !planResult.ok,
        })
      } catch {
        out.push({ id: t.id, title: t.title, label: labelFor(choice), choice, task: t, before, after: before, toDate, failed: true })
      }
    }
    setBusy(false)
    return out
  }

  /** 撤销：只还原成功项；任务已在别处改过时拒绝，避免覆盖后续操作 */
  async function undoRows(list: AppliedRow[]) {
    for (const row of list) {
      const cur = qc.getQueryData<Task[]>(taskKeys.all)?.find(t => t.id === row.id)
      if (!cur || cur.dueDate !== row.after.dueDate || cur.status !== row.after.status || cur.completedAt !== row.task.completedAt) {
        toast.error('「' + row.title + '」已变更，无法撤销')
        continue
      }
      try {
        await update.mutateAsync({ id: row.id, patch: { ...row.before } })
        if (row.toDate && !(await plan.unmove(row.task, row.toDate, row.snapshot)).ok) toast.warning('已撤销，统计未同步')
      } catch { /* 更新失败由任务 mutation 提示 */ }
    }
  }

  async function apply() {
    if (busy) return
    if (changes === 0) { onOpenChange(false); return }
    const out = await applyRows(rows)
    if (!out) return
    setApplied(out)
    setPhase('done')
    const ok = out.filter(r => !r.failed)
    if (ok.length === 0) { toast.error('没有调整成功，可在面板内重试失败项'); return }
    toast.success(`已应用 ${ok.length} 项调整`, {
      description: out.filter(r => !r.failed).map(r => `${r.title} → ${r.label}`).join(' · '),
      action: { label: '撤销', onClick: () => void undoRows(ok) },
      duration: 8000,
    })
  }

  async function retryFailed() {
    const failed = applied.filter(r => r.failed)
    if (failed.length === 0) return
    const out = await applyRows(failed.map(r => ({ t: r.task, choice: r.choice })))
    if (!out) return
    setApplied(prev => [...prev.filter(r => !r.failed), ...out])
    const ok = out.filter(r => !r.failed)
    if (ok.length > 0) toast.success(`重试成功 ${ok.length} 项`)
    if (out.some(r => r.failed)) toast.error('仍有失败项，可稍后再试')
  }

  /** 只补写计划项，绝不重新改期 */
  async function retryPlan(row: AppliedRow) {
    if (!row.toDate || busy) return
    setBusy(true)
    const result = await plan.move(row.task, row.toDate, today)
    setBusy(false)
    if (!result.ok) { toast.error('统计仍未同步，请稍后重试'); return }
    setApplied(prev => prev.map(r => r.id === row.id ? { ...r, planUnsynced: false } : r))
    toast.success('今日统计已补写')
  }

  const failedCount = applied.filter(r => r.failed).length
  const successCount = applied.filter(r => !r.failed).length
  // 待安排/将来没有目的日：只在本次回执里说「移出」，历史计划行仍保持未完成
  const movedOut = applied.filter(r => !r.failed && (r.choice.kind === 'later' || r.choice.kind === 'someday')).length

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[88dvh] gap-0 pb-[env(safe-area-inset-bottom)]">
        <SheetHeader>
          <SheetTitle>整理今日余项{tasks.length > 0 && phase === 'edit' ? ` · 还有 ${tasks.length} 项` : ''}</SheetTitle>
          <SheetDescription>{statsLine} · 逐条选去向，默认留在今天</SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2 space-y-2">
          {phase === 'done' ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                已应用 {successCount} 项调整{movedOut > 0 ? `，其中移出 ${movedOut} 项（待安排/将来）` : ''}{failedCount > 0 ? `，${failedCount} 项失败` : ''}。下面是本次去向：
              </p>
              {applied.map(row => (
                <div key={row.id} className={cn('rounded-xl border px-3 py-2', row.failed ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card')}>
                  <div className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 text-sm break-words">{row.title}</span>
                    <span className={cn('shrink-0 text-xs', row.failed ? 'text-destructive' : 'text-muted-foreground')}>
                      {row.failed ? '失败，未改动' : `→ ${row.label}`}
                    </span>
                  </div>
                  {row.planUnsynced && (
                    <button type="button" onClick={() => void retryPlan(row)}
                      className="mt-1 text-[11px] text-destructive hover:underline">
                      任务已改，今日统计未同步 · 补写
                    </button>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {failedCount > 0 && (
                  <Button variant="outline" className="h-10 text-xs" disabled={busy} onClick={() => void retryFailed()}>
                    重试失败项（{failedCount}）
                  </Button>
                )}
                <Link to="/review" onClick={() => onOpenChange(false)}
                  className="inline-flex h-10 items-center rounded-lg border border-border px-3 text-xs text-muted-foreground transition-colors hover:text-foreground">
                  写今日复盘
                </Link>
              </div>
            </div>
          ) : tasks.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted-foreground">
                {stats && stats.planned > 0 && stats.unfinished === 0 ? '今日计划已全部完成' : '今日暂无待整理任务'}
              </p>
              <Link to="/review" onClick={() => onOpenChange(false)} className="mt-2 inline-block text-xs text-primary hover:underline">写今日复盘</Link>
            </div>
          ) : tasks.map(t => {
            const c = choiceOf(t)
            return (
              <div key={t.id} className="rounded-xl border border-border bg-card p-2.5">
                <p className="text-sm leading-snug break-words line-clamp-2">{t.title}</p>
                <div className="mt-2 grid grid-cols-4 gap-1">
                  {DISPOSITIONS.map(d => (
                    <button key={d.key} type="button" title={d.hint} aria-pressed={c.kind === d.key}
                      onClick={() => setChoices(prev => ({ ...prev, [t.id]: { kind: d.key } }))}
                      className={cn('h-11 rounded-lg border text-[11px] transition-colors',
                        c.kind === d.key ? 'border-primary bg-primary/10 text-primary font-medium' : 'border-border text-muted-foreground hover:text-foreground')}>
                      {d.label}
                    </button>
                  ))}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button type="button" aria-pressed={c.kind === 'date'}
                    onClick={() => setChoices(prev => ({ ...prev, [t.id]: { kind: 'date', date: c.kind === 'date' ? c.date : (t.dueDate ?? today) } }))}
                    className={cn('h-9 shrink-0 rounded-lg border px-2 text-[11px] transition-colors',
                      c.kind === 'date' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground')}>
                    选日期
                  </button>
                  {c.kind === 'date' && (
                    <input type="date" min={today} value={c.date ?? ''} aria-label="选择日期"
                      onChange={e => setChoices(prev => ({ ...prev, [t.id]: { kind: 'date', date: e.target.value } }))}
                      className="h-9 flex-1 min-w-0 rounded-lg border border-border bg-transparent px-2 text-xs" />
                  )}
                  {c.kind !== 'keep' && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{labelFor(c)}</span>}
                </div>
              </div>
            )
          })}
        </div>

        <SheetFooter className="border-t border-border">
          {phase === 'edit' && (
            <>
              <p className="text-xs text-muted-foreground">
                明天 {tally.tomorrow ?? 0} · 其他日期 {tally.date ?? 0} · 待安排 {tally.later ?? 0} · 将来 {tally.someday ?? 0} · 保持 {tally.keep ?? 0}
                {hasIncompleteDate && ' · 请为「选日期」补上日期'}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1" disabled={busy || tasks.length === 0}
                  onClick={() => setChoices(Object.fromEntries(tasks.map(t => [t.id, { kind: 'tomorrow' } as Choice])))}>
                  全部设为明天
                </Button>
                {changes === 0 ? (
                  <Button className="h-11 flex-1" onClick={() => onOpenChange(false)}>完成整理</Button>
                ) : (
                  <Button className="h-11 flex-1" disabled={busy || hasIncompleteDate} onClick={() => void apply()}>
                    {busy ? '应用中…' : `应用 ${changes} 项调整`}
                  </Button>
                )}
              </div>
            </>
          )}
          <Button variant="ghost" className="h-9" onClick={() => onOpenChange(false)}>{phase === 'done' ? '关闭' : '取消'}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
