import { useRef, useState } from 'react'
import { ArrowUp, CalendarDays, CornerDownLeft, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { dayLabel } from '@/lib/day-plan'
import { cn } from '@/lib/utils'
import { useTaskMutations } from './api'
import { nextWeek, parseQuickTask } from './task-planning'

export function QuickTask({ today, initial, onSaved }: {
  today: string; initial: string | null; onSaved: (date: string | null) => void
}) {
  const { create } = useTaskMutations()
  const [raw, setRaw] = useState('')
  const [literal, setLiteral] = useState(false)
  const [focused, setFocused] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const locked = useRef(false)
  const task = parseQuickTask(raw, today, initial, literal)
  const destination = task.dueDate ? dayLabel(task.dueDate, today) : '待安排'
  async function submit() {
    if (!task.title || locked.current || create.isPending) return
    locked.current = true
    try {
      await create.mutateAsync(task)
      setRaw('')
      setLiteral(false)
      onSaved(task.dueDate ?? null)
      toast.success('已添加到' + destination, { description: task.title })
      field.current?.focus()
    } catch { /* mutation 已提示，保留输入 */ }
    finally { locked.current = false }
  }
  const parsed = task.title !== raw.trim()
  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }}
      className="rounded-xl border border-primary/30 bg-card focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
      <div className="flex items-center gap-2 pl-3 pr-1 py-1">
        <Plus aria-hidden className="size-4 text-primary shrink-0" />
        <input ref={field} value={raw} readOnly={create.isPending} aria-label="快速添加任务"
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={e => { setRaw(e.target.value); if (!e.target.value) setLiteral(false) }}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
          }}
          placeholder={focused ? '明天 14:30 交报告 #学习' : '添加到' + destination + '…'} autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base sm:text-sm outline-none placeholder:text-foreground/60" />
        <button type="submit" disabled={!task.title || create.isPending} aria-label="保存快速任务"
          className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground disabled:bg-muted disabled:text-foreground/60">
          {raw ? <ArrowUp className="size-4" /> : <CornerDownLeft className="size-4" />}
        </button>
      </div>
      {raw && <div className="px-3 pb-2.5 flex flex-wrap items-center gap-2 text-xs text-foreground/80">
          <span aria-live="polite" className="break-all">{[destination, task.dueTime, ...(task.tags ?? []).map(t => '#' + t)].filter(Boolean).join(' · ')}</span>
          {(parsed || literal) && <button type="button" disabled={create.isPending} onClick={() => setLiteral(!literal)}
            className="ml-auto underline underline-offset-4">{literal ? '识别日期和标签' : '按原文保存'}</button>}
      </div>}
    </form>
  )
}

export function WeekPicker({ days, selected, onSelect, mobile }: {
  days: ReturnType<typeof nextWeek>; selected?: string; onSelect: (date?: string) => void; mobile?: boolean
}) {
  const max = Math.max(1, ...days.map(d => d.count))
  return (
    <aside className={mobile ? 'xl:hidden' : 'hidden xl:block rounded-2xl bg-card border border-border p-4 self-start'}>
      <div className="flex items-center justify-between text-sm font-semibold mb-2">
        <span className="inline-flex items-center gap-2"><CalendarDays className="size-4 text-primary" />未来七天</span>
        <button type="button" className="text-xs font-normal text-foreground/75 hover:underline" onClick={() => onSelect()}>
          {selected ? '查看整周' : '共 ' + days.reduce((sum, d) => sum + d.count, 0) + ' 项'}
        </button>
      </div>
      <div className={mobile ? 'grid grid-cols-7 gap-0.5' : 'space-y-1'}>
        {days.map(({ date, weekday, count }, i) => {
          const current = selected === date
          const label = i === 0 ? '明天' : '周' + weekday
          const [, m, d] = date.split('-').map(Number)
          return <button type="button" key={date} aria-pressed={current} aria-label={m + '月' + d + '日 ' + label + ' ' + count + ' 项'}
            onClick={() => onSelect(current ? undefined : date)}
            className={cn('w-full rounded-lg flex items-center text-xs tabular-nums transition-colors',
              mobile ? 'flex-col py-1.5 gap-0.5' : 'gap-3 h-11 px-2',
              current ? 'bg-primary/15 text-foreground ring-1 ring-primary/40' : 'hover:bg-muted')}>
            <span className="text-foreground/75">{label}</span>
            <span className={mobile ? 'text-sm font-medium' : 'w-9 text-left'}>{mobile ? d : m + '/' + d}</span>
            {!mobile && <span className="flex-1 h-1.5 rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary" style={{ width: (count / max * 100) + '%' }} />
            </span>}
            <span className={cn('min-w-4', count ? 'font-semibold' : 'text-muted-foreground')}>{count || '–'}</span>
          </button>
        })}
      </div>
      {!mobile && <p className="pt-3 border-t border-border mt-2 text-xs text-foreground/70">选择日期，查看或添加当天任务</p>}
    </aside>
  )
}
