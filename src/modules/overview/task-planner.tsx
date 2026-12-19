import { lazy, Suspense, useRef, useState } from 'react'
import { ArrowUp, CalendarDays, CornerDownLeft, Plus, ListTree } from 'lucide-react'
import { genId } from '@/lib/db/types'
import { isCloudMode } from '@/lib/db'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/app/auth'
import { PendingReceipt } from './pending-receipt'
import { analyze } from './task-analysis'
import { toast } from 'sonner'
import { dayLabel } from '@/lib/day-plan'
import { cn } from '@/lib/utils'
import { useTaskMutations } from './api'
import { CaptureHints } from './capture-hints'
import { useCapture } from './use-capture'
import { TaskDialog } from './task-dialog'
import { nextWeek } from './task-planning'

const TaskReview = lazy(() => import('./task-review'))

export function QuickTask({ today, initial, onSaved }: {
  today: string; initial: string | null; onSaved: (date: string | null) => void
}) {
  const {user}=useAuth()
  const scope=isCloudMode && user?.id ? 'wb:pending:'+import.meta.env.VITE_SUPABASE_URL+':'+user.id : ''
  return <ScopedQuickTask key={scope} {...{today,initial,onSaved,scope}}/>
}

function ScopedQuickTask({today,initial,onSaved,scope}:{
  today:string; initial:string|null; onSaved:(date:string|null)=>void; scope:string
}) {
  function readPending(){
    try { return scope ? sessionStorage.getItem(scope) : null } catch { return null }
  }
  const [pending,setPending]=useState(readPending)
  const enabled=import.meta.env.MODE !== 'rollback' && !!scope && import.meta.env.TASK_AI_ENABLED === true
  const { create } = useTaskMutations()
  const s = useCapture(today, initial)
  const { raw, task } = s
  const [review, setReview] = useState(false)
  const ready = useQuery({ queryKey:['task-ai-enabled',scope], enabled, staleTime:300000,
    retry:false, queryFn:async ({signal}) => (await analyze({check:true},signal)).enabled === true })
  const lines = task.title.split(/\n/).map(l=>l.trim()).filter(Boolean)
  const [split, setSplit] = useState(false)
  const [focused, setFocused] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const locked = useRef(false)
  const long = raw.includes('\n') || raw.length > 65
  const destination = task.dueDate ? dayLabel(task.dueDate, today) : '待安排'
  async function submit() {
    if (!task.title || locked.current || create.isPending) return
    locked.current = true
    try {
      await create.mutateAsync(task)
      s.change('')
      onSaved(task.dueDate ?? null)
      toast.success('已添加到' + destination, { description: task.title })
      field.current?.focus()
    } catch { /* mutation 已提示，保留输入 */ }
    finally { locked.current = false }
  }
  return <>
    <form onSubmit={e => { e.preventDefault(); void submit() }}
      className="rounded-xl border border-primary/35 bg-card transition-shadow focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
      <div className="flex items-center gap-2 pl-3 pr-1 py-1">
        <Plus aria-hidden className="size-4 text-primary shrink-0" />
        <textarea ref={field} {...s.field} rows={1} readOnly={create.isPending} aria-label="快速添加任务"
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onKeyDown={e => {
            if (s.keyDown(e)) return
            if (e.key === 'Enter' && !e.shiftKey && !long) { e.preventDefault(); void submit() }
          }}
          placeholder={focused ? '明天 14:30 交报告#学习#重要' : '添加到' + destination + '…'} autoComplete="off"
          className="min-w-0 flex-1 resize-none bg-transparent text-base sm:text-sm leading-6 outline-none placeholder:text-foreground/60 [field-sizing:content] max-h-24" />
        <button type="submit" disabled={!task.title || create.isPending} aria-label="保存快速任务"
          className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:bg-muted disabled:text-foreground/60">
          {raw ? <ArrowUp className="size-4" /> : <CornerDownLeft className="size-4" />}
        </button>
      </div>
      {raw && <div className="px-3 pb-1">
        <CaptureHints state={s} today={today} disabled={create.isPending} />
        <div className="flex flex-wrap items-center gap-x-3 text-xs text-foreground/85 border-t mt-1">
          <button type="button" disabled={create.isPending || !task.title} className="h-11 inline-flex items-center gap-1 hover:underline disabled:opacity-50" onClick={() => setSplit(true)}>
            <ListTree className="size-4 text-primary"/>拆成子任务
          </button>
          {enabled && !pending && ready.data && !s.literal && <button type="button" className="min-h-11 font-medium" disabled={create.isPending || !raw.trim()} onClick={() => setReview(true)}>AI 整理 · DeepSeek</button>}
          {long && <button type="submit" disabled={create.isPending || !task.title} className="ml-auto h-11">保存为一条</button>}
        </div>
      </div>}
    </form>
    {pending && <PendingReceipt scope={scope} batchKey={pending} finish={()=>{
      try { if (sessionStorage.getItem(scope)===pending) sessionStorage.removeItem(scope) }
      catch { toast.error('无法清除核对记录，请检查会话存储。'); return }
      setPending(readPending())
    }}/>}
    {enabled && review && <Suspense fallback={<p role="status">正在打开整理预览…</p>}>
      <TaskReview key={raw} scope={scope} raw={raw} asTags={s.asTags} initial={initial} close={() => {setReview(false); setPending(readPending())}}
        onSaved={date => { setReview(false); s.change(''); onSaved(date) }}/>
    </Suspense>}
    <TaskDialog open={split} onOpenChange={setSplit} initialDate={task.dueDate} seed={lines.length < 2 ? task : { ...task, title:lines[0], checklist:lines.slice(1).map(text=>({id:genId(),text,done:false})) }}
      onSaved={date => { s.change(''); onSaved(date) }} />
  </>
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
