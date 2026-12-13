import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useUiStore } from './store'
import { repository } from '@/lib/db'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { todayStr } from '@/lib/db/types'
import { cn } from '@/lib/utils'
import { useCapture } from '@/modules/overview/use-capture'
import { CaptureHints } from '@/modules/overview/capture-hints'
import { taskKeys } from '@/modules/overview/api'
import { noteKeys } from '@/modules/news/api'
import { habitLogKeys } from '@/modules/health/api'
import { growthBoundHabitIds } from '@/modules/health/derive'

const TABS = [
  { id: 'task', label: '任务' },
  { id: 'note', label: '速记' },
  { id: 'habit', label: '打卡' },
] as const

export function QuickCapture() {
  const open = useUiStore(s => s.captureOpen)
  const setOpen = useUiStore(s => s.setCaptureOpen)
  const tab = useUiStore(s => s.captureTab)
  const setTab = useUiStore(s => s.setCaptureTab)
  const [ignoreDate, setIgnoreDate] = useState('')
  const [content, setContent] = useState('')
  const [toSomeday, setToSomeday] = useState(false) // v1.24 G：存入将来收件箱
  const qc = useQueryClient()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useUiStore.getState().paletteOpen) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  const today = todayStr()
  const s = useCapture(today, null)
  const draft = { ...s.task, dueDate: s.task.dueDate ?? today }
  const conflict = toSomeday && s.task.dueDate && ignoreDate !== s.raw
  const submitLock = useRef(false)
  const addTask = useMutation({
    onSettled: () => { submitLock.current = false },
    mutationFn: () => repository.createTask(toSomeday ? { ...draft, status: 'someday', dueDate: null, dueTime: null } : draft),
    onSuccess: () => { qc.invalidateQueries({ queryKey: taskKeys.all }); toast.success(toSomeday ? '已存入将来收件箱' : '任务已添加'); reset() },
    onError: () => toast.error('添加失败'),
  })
  const addNote = useMutation({ mutationFn: () => repository.createNote(content), onSuccess: () => { qc.invalidateQueries({ queryKey: noteKeys.all }); toast.success('已记下'); reset() }, onError: () => toast.error('保存失败') })
  const addLog = useMutation({
    mutationFn: async () => {
      // 日志列表只查一次；行动绑定的习惯打卡归「自我提升」，一键打卡只覆盖健康自有习惯
      const actions = await repository.listGrowthActions().catch(() => [])
      const bound = growthBoundHabitIds(actions)
      const habits = (await repository.listHabits()).filter(h => h.active && !bound.has(h.id))
      const logs = await repository.listHabitLogs()
      const today = todayStr()
      await Promise.all(habits.map(h => {
        const hit = logs.find(l => l.habitId === h.id && l.logDate === today)
        if (hit) return repository.setHabitLog(h.id, today, Math.min(h.targetPerDay, hit.count + 1))
        return repository.setHabitLog(h.id, today, 1)
      }))
      return habits.length
    },
    onSuccess: n => { qc.invalidateQueries({ queryKey: habitLogKeys.all }); if (n === 0) toast.info('没有可打卡的个人习惯'); else toast.success('今日习惯已打卡'); reset() },
    onError: () => toast.error('打卡失败'),
  })

  function reset() { s.change(''); setContent(''); setToSomeday(false); setIgnoreDate(''); setOpen(false) }
  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={() => setOpen(false)}>
      {/* v1.34：浮层自下而上 180ms（.sheet-enter），reduced-motion 下自动降级为无动画 */}
      <div className="sheet-enter max-h-[92dvh] overflow-y-auto w-full sm:max-w-md bg-card rounded-t-2xl sm:rounded-2xl border border-border shadow-xl p-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]" onClick={e => e.stopPropagation()}>
        <div className="flex items-center mb-4">
          <div className="flex gap-1 bg-muted rounded-lg p-1">
            {TABS.map(t => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={cn('px-3 py-1.5 text-xs rounded-md', tab === t.id ? 'bg-card shadow-sm font-medium' : 'text-muted-foreground')}>{t.label}</button>
            ))}
          </div>
          <button onClick={() => setOpen(false)} aria-label="关闭快速捕获" className="ml-auto p-1.5 text-muted-foreground hover:bg-muted rounded-lg"><X className="size-4" /></button>
        </div>
        {tab === 'task' && (
          <form onSubmit={e => { e.preventDefault(); if (draft.title && !conflict && !submitLock.current && !addTask.isPending) { submitLock.current = true; addTask.mutate() } }} className="space-y-3">
            <Input autoFocus {...s.field} readOnly={addTask.isPending} placeholder={toSomeday ? '要做什么？先存进将来' : '要做什么？今天到期'} />
            <CaptureHints state={{ ...s, task: draft }} today={today} someday={toSomeday && !conflict} disabled={addTask.isPending} />
            {conflict && <div className="text-sm">识别到日期，将来不保留排期。
              <Button type="button" variant="outline" onClick={() => setToSomeday(false)}>按日期安排</Button>
              <Button type="button" variant="ghost" onClick={() => setIgnoreDate(s.raw)}>仍放将来</Button>
            </div>}
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <Checkbox checked={toSomeday} onCheckedChange={v => { setIgnoreDate(''); setToSomeday(v === true) }} />
              存入将来收件箱（不占今日，任务页「以后」区可见）
            </label>
            <Button type="submit" className="w-full" disabled={!draft.title || !!conflict || addTask.isPending}>添加任务</Button>
          </form>
        )}
        {tab === 'note' && (
          <form onSubmit={e => { e.preventDefault(); if (content.trim()) addNote.mutate() }} className="space-y-3">
            <Textarea autoFocus value={content} onChange={e => setContent(e.target.value)} placeholder="记下这个想法…" rows={4} />
            <Button type="submit" className="w-full" disabled={!content.trim() || addNote.isPending}>保存速记</Button>
          </form>
        )}
        {tab === 'habit' && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">给今天的个人习惯打一次卡（行动打卡去「自我提升」）</p>
            <Button className="w-full" onClick={() => addLog.mutate()} disabled={addLog.isPending}>全部打卡</Button>
          </div>
        )}
      </div>
    </div>
  )
}
