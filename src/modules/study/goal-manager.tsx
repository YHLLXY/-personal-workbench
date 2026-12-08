import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, CheckCircle2, Minus, Pencil, Plus, PlusCircle, RotateCcw, Target, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useStudyGoals, useStudyGoalMutations } from './goals-api'
import { daysUntil, useExams } from './api'
import { useTaskMutations } from '@/modules/overview/api'
import { todayStr } from '@/lib/db/types'
import { celebrate } from '@/lib/celebrate'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { localDateOfISO, type StudyGoal } from '@/lib/db/types'
import { usePlanItems } from '@/modules/overview/day-plan-api'
import { calibrateBase, displayProgress, suggestedDaily } from '@/lib/study-progress'

/** 学习目标管理：进度步进（±1/+5/+10/精确设置）+ 截止速率倒推 + 里程碑庆祝 + 完成归档 + 删除 */
export default function GoalManager() {
  const { data: goals, isLoading } = useStudyGoals()
  const { update, remove } = useStudyGoalMutations()
  const { create: createTask } = useTaskMutations()
  // 账本式进度（v1.36）：展示值由「基准 + 已完成计划项之和」派生，见 lib/study-progress.ts
  const { data: planItems } = usePlanItems()
  const items = planItems ?? []
  const view = (g: StudyGoal) => displayProgress(g, items)
  const [dialogOpen, setDialogOpen] = useState(false)
  // 拆解防重复：每目标每次会话只允许生成一条今日任务
  const brokenRef = useRef(new Set<string>())
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [created, setCreated] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<StudyGoal | null>(null)
  // 精确设置进度：editingId 指向正在内联编辑的目标，draft 为输入草稿
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  /** 目标拆解到今日待办：默认用「剩余 ÷ 含当天可用天数」的建议量，用户可改。
   *  任务带 goalId + progressAmount，完成它时计划项会把这一笔量记进目标进度（不再靠"猜标题"）。 */
  function breakDown(g: StudyGoal, raw: string) {
    if (brokenRef.current.has(g.id) || createTask.isPending) return
    const remain = Math.max(g.target - view(g).value, 0)
    if (remain === 0) return
    const wanted = Math.floor(Number(raw))
    const fallback = suggestedDaily(g.target, view(g).value, g.deadline, todayStr()) ?? remain
    const step = Math.min(Math.max(Number.isFinite(wanted) && wanted > 0 ? wanted : fallback, 1), remain)
    createTask.mutate({ title: `【目标】${g.title} · 推进 ${step}`, dueDate: todayStr(), goalId: g.id, progressAmount: step }, {
      onSuccess: (task) => {
        brokenRef.current.add(g.id)
        setCreated(prev => ({ ...prev, [g.id]: task.id }))
        toast.success(`已加入今天：推进 ${step}`, { description: '去任务页就能看到这条任务' })
      },
      onError: () => toast.error('添加失败'),
    })
  }

  /** 精确设置进度：草稿转数字后按差值推进（复用 advance 的 clamp 与里程碑反馈），非法输入静默取消 */
  function commitEdit(g: StudyGoal) {
    const num = Math.floor(Number(draft))
    setEditingId(null)
    if (!Number.isFinite(num) || draft.trim() === '') return
    advance(g, num - view(g).value)
  }

  /** 推进进度（delta 可负）：clamp 到 [0, target]，跨越 25/50/75 里程碑与达成 100 时给庆祝反馈。
   *  v1.36：写回的是**基准**（calibrateBase），不是展示值——否则自动那部分会被双算一次。 */
  function advance(g: StudyGoal, delta: number) {
    const current = view(g)
    const before = Math.min(Math.round((current.value / Math.max(g.target, 1)) * 100), 100)
    const next = Math.min(Math.max(current.value + delta, 0), g.target)
    update.mutate({ id: g.id, patch: { progress: calibrateBase(g, items, next) } })
    const after = Math.min(Math.round((next / Math.max(g.target, 1)) * 100), 100)
    if (after >= 100 && before < 100) {
      void celebrate(null, 'grand')
      toast.success(`达成目标「${g.title}」🎉 去归档吧`)
    } else {
      const crossed = [25, 50, 75].find(q => before < q && after >= q)
      if (crossed) {
        void celebrate(null, 'single')
        toast.success(`「${g.title}」已过 ${crossed}%`)
      }
    }
  }

  const sorted = [...(goals ?? [])].sort((a, b) => {
    // 进行中在前（未归档优先），同状态按目标进度高的在前
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1
    return (view(b).value / Math.max(b.target, 1)) - (view(a).value / Math.max(a.target, 1))
  })

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">为目标设一个量化的终点，每天前进一点点</p>
        <Button size="sm" onClick={() => { setEditing(null); setDialogOpen(true) }}><PlusCircle className="size-4 mr-1" />新建目标</Button>
      </div>
      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">还没有学习目标，先定一个小目标吧</p>
      ) : (
        <div className="space-y-2">
          {sorted.map(g => {
            const shown = view(g)
            const pct = Math.min(100, Math.round((shown.value / Math.max(g.target, 1)) * 100))
            const done = g.status === 'done'
            const suggested = suggestedDaily(g.target, shown.value, g.deadline, todayStr())
            const amountDraft = amounts[g.id] ?? (suggested == null ? '' : String(suggested))
            return (
              <div key={g.id} className={cn('bg-card border border-border rounded-2xl p-4', done && 'opacity-60')}>
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Target className="size-4 text-primary shrink-0" strokeWidth={1.7} />
                      <span className={cn('text-sm font-semibold truncate', done && 'line-through text-muted-foreground')}>{g.title}</span>
                      {done && <span className="text-[10px] bg-primary/12 text-primary rounded-full px-2 py-0.5 shrink-0">已完成</span>}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="relative flex-1">
                        <Progress value={pct} className="h-2" />
                        {/* 25/50/75 里程碑刻度线 */}
                        {[25, 50, 75].map(q => <span key={q} className="absolute top-0 bottom-0 w-px bg-border/80" style={{ left: `${q}%` }} />)}
                      </div>
                      {editingId === g.id ? (
                        <span className="shrink-0 flex items-center gap-1">
                          <Input autoFocus type="number" min={0} max={g.target} value={draft} onChange={e => setDraft(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && commitEdit(g)} className="h-6 w-16 text-xs font-numeric" />
                          <button onClick={() => commitEdit(g)} aria-label="确认进度" className="size-6 rounded-lg border border-primary/40 text-primary flex items-center justify-center"><Check className="size-3.5" /></button>
                        </span>
                      ) : (
                        <button onClick={() => { setEditingId(g.id); setDraft(String(shown.value)) }} title="点击精确设置进度"
                          className="shrink-0 text-xs font-numeric text-muted-foreground hover:text-primary underline decoration-dotted underline-offset-2">
                          {shown.value} / {g.target}
                        </button>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
                      {g.deadline && !done && (() => {
                        const d = daysUntil(g.deadline)
                        const remain = Math.max(g.target - shown.value, 0)
                        if (d < 0) return <span className="text-destructive font-medium">已逾期 {Math.abs(d)} 天 · 请重新排期</span>
                        if (remain === 0) return <span>进度已满 · 截止 {g.deadline}</span>
                        if (d === 0) return <span className="text-amber-600 dark:text-amber-400 font-medium">今天截止 · 还差 {remain}</span>
                        return <span>截止 {g.deadline} · 剩 {d} 天，今天建议 {suggested ?? 1}</span>
                      })()}
                      {g.deadline && done && <span>截止 {g.deadline}</span>}
                      {done && g.completedAt && <span>完成于 {localDateOfISO(g.completedAt)}</span>}
                      {g.note && <span className="truncate max-w-[16rem]">备注：{g.note}</span>}
                      {/* 自动那部分要明示来源，否则用户会觉得"数字自己会动"（v1.36 学习联动） */}
                      {shown.auto > 0 && <span className="text-primary/80">自动 +{shown.auto}</span>}
                    </div>
                    {!done && shown.value < g.target && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] text-muted-foreground">今天建议</span>
                        <Input type="number" min={1} max={Math.max(g.target - shown.value, 1)} value={amountDraft}
                          onChange={e => setAmounts(prev => ({ ...prev, [g.id]: e.target.value }))}
                          aria-label={`${g.title} 本次推进量`} placeholder="本次量" className="h-7 w-16 text-xs font-numeric" />
                        <Button size="sm" variant="outline" className="h-7 text-xs"
                          disabled={!amountDraft || createTask.isPending || Boolean(created[g.id])}
                          onClick={() => breakDown(g, amountDraft)}>
                          {created[g.id] ? '已加入今天' : '生成今日任务'}
                        </Button>
                        {created[g.id] && <Link to="/tasks" className="text-[10px] text-primary hover:underline">去任务页查看</Link>}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {!done ? (
                      <div className="flex items-center gap-1">
                        <button onClick={() => advance(g, -1)} aria-label="进度 -1" className="size-7 rounded-lg border border-border text-muted-foreground hover:border-primary/40 flex items-center justify-center"><Minus className="size-3.5" /></button>
                        <button onClick={() => advance(g, 1)} aria-label="进度 +1" className="size-7 rounded-lg border border-border text-muted-foreground hover:border-primary/40 flex items-center justify-center"><Plus className="size-3.5" /></button>
                        {g.target >= 10 && <button onClick={() => advance(g, 5)} aria-label="进度 +5" className="h-7 px-1.5 rounded-lg border border-border text-[10px] font-numeric text-muted-foreground hover:border-primary/40 flex items-center justify-center">+5</button>}
                        {g.target >= 10 && <button onClick={() => advance(g, 10)} aria-label="进度 +10" className="h-7 px-1.5 rounded-lg border border-border text-[10px] font-numeric text-muted-foreground hover:border-primary/40 flex items-center justify-center">+10</button>}
                      </div>
                    ) : (
                      <button onClick={() => update.mutate({ id: g.id, patch: { status: 'active' } })} aria-label="恢复进行中" title="恢复进行中" className="size-7 rounded-lg border border-border text-muted-foreground hover:border-primary/40 flex items-center justify-center"><RotateCcw className="size-3.5" /></button>
                    )}
                    <div className="flex items-center gap-1">
                      <button onClick={() => { setEditing(g); setDialogOpen(true) }} aria-label="编辑" className="p-1.5 text-muted-foreground/60 hover:text-primary rounded-lg"><Pencil className="size-3.5" /></button>
                      <button onClick={() => remove.mutate(g.id)} aria-label="删除" className="p-1.5 text-muted-foreground/60 hover:text-destructive rounded-lg"><Trash2 className="size-3.5" /></button>
                    </div>
                  </div>
                </div>
                {!done && pct >= 100 && (
                  <Button size="sm" variant="outline" className="mt-3 w-full h-7 text-xs" onClick={() => update.mutate({ id: g.id, patch: { status: 'done' } })}>
                    <CheckCircle2 className="size-3.5 mr-1" />进度已满，归档完成
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}
      <GoalDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} />
    </div>
  )
}

export function GoalDialog({ open, onOpenChange, editing, defaultExamId }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: StudyGoal | null
  /** 从某场考试进入时预选 examId */
  defaultExamId?: string | null
}) {
  const { create, update } = useStudyGoalMutations()
  const { data: exams } = useExams()
  const [title, setTitle] = useState('')
  const [target, setTarget] = useState('100')
  const [deadline, setDeadline] = useState('')
  const [note, setNote] = useState('')
  const [examId, setExamId] = useState('none')

  useEffect(() => {
    if (open) {
      setTitle(editing?.title ?? '')
      setTarget(String(editing?.target ?? 100))
      setDeadline(editing?.deadline ?? '')
      setNote(editing?.note ?? '')
      setExamId(editing?.examId ?? defaultExamId ?? 'none')
    }
  }, [open, editing, defaultExamId])

  // 提交防连击：云端 insert 有网络往返，等待期间再点会重复创建（2026-08 线上反馈：一设一个变两个）
  const pending = create.isPending || update.isPending

  function submit() {
    if (!title.trim() || pending) return
    const num = Math.max(1, Math.floor(Number(target) || 100))
    const input = { title: title.trim(), target: num, deadline: deadline || null, note: note.trim() || null, examId: examId === 'none' ? null : examId }
    const onDone = () => onOpenChange(false)
    if (editing) update.mutate({ id: editing.id, patch: input }, { onSuccess: onDone })
    else create.mutate(input, { onSuccess: onDone })
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? '编辑目标' : '新建学习目标'}</DialogTitle></DialogHeader>
        <div className="space-y-3 pt-2">
          <div className="space-y-1.5"><Label htmlFor="goal-title">目标名称</Label><Input id="goal-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="如：刷完 100 道高数题" /></div>
          <div className="space-y-1.5"><Label htmlFor="goal-target">目标量</Label><Input id="goal-target" type="number" min={1} value={target} onChange={e => setTarget(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="goal-deadline">截止日（可选）</Label><Input id="goal-deadline" type="date" value={deadline} onChange={e => setDeadline(e.target.value)} /></div>
          <div className="space-y-1.5">
            <Label>所属考试（可选）</Label>
            <Select value={examId} onValueChange={v => setExamId(String(v))} items={{ none: '独立目标（不属于考试）', ...Object.fromEntries((exams ?? []).map(e => [e.id, e.title])) }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">独立目标（不属于考试）</SelectItem>
                {(exams ?? []).map(e => <SelectItem key={e.id} value={e.id}>{e.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="goal-note">备注（可选）</Label><Textarea id="goal-note" value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="怎么拆解？每天做多少？" /></div>
          <Button className="w-full" onClick={submit} disabled={!title.trim() || pending}>{pending ? '保存中…' : editing ? '保存' : '创建'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
