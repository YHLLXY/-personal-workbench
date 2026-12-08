import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarClock, Plus, Target } from 'lucide-react'
import { toast } from 'sonner'
import { useExams, daysUntil } from './api'
import { useStudyGoals } from './goals-api'
import { GoalDialog } from './goal-manager'
import { ExamDialog } from './exam-dialog'
import { usePlanItems } from '@/modules/overview/day-plan-api'
import { useTasks, useTaskMutations } from '@/modules/overview/api'
import { useTaskActions } from '@/modules/overview/use-task-actions'
import { displayProgress, suggestedDaily } from '@/lib/study-progress'
import { todayStr, type StudyGoal } from '@/lib/db/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * 学习页首屏（九项优化批次 2）：先回答「下一场考试、还差多少、今天做什么」。
 * 考试/目标的增删改仍走下方「考试与目标管理」，这里只做今日决策与生成任务。
 */
export function StudyToday() {
  const today = todayStr()
  const { data: exams, isLoading: examsLoading } = useExams()
  const { data: goals, isLoading: goalsLoading } = useStudyGoals()
  const { data: planItems } = usePlanItems()
  const { data: tasks } = useTasks()
  const { create } = useTaskMutations()
  const { toggle } = useTaskActions()

  const [goalOpen, setGoalOpen] = useState(false)
  const [goalExamId, setGoalExamId] = useState<string | null>(null)
  const [examOpen, setExamOpen] = useState(false)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [created, setCreated] = useState<Record<string, string>>({})

  const items = useMemo(() => planItems ?? [], [planItems])
  const activeGoals = (goals ?? []).filter(g => g.status === 'active')
  const upcoming = [...(exams ?? [])].filter(e => e.examDate >= today).sort((a, b) => a.examDate.localeCompare(b.examDate))
  const nextExam = upcoming[0]
  const examTitle = (id: string | null | undefined) => (exams ?? []).find(e => e.id === id)?.title ?? '独立目标'

  const view = (g: StudyGoal) => displayProgress(g, items)
  const remainOf = (g: StudyGoal) => Math.max(g.target - view(g).value, 0)
  const nextGoals = nextExam ? activeGoals.filter(g => g.examId === nextExam.id) : []
  const nextRemain = nextGoals.reduce((sum, g) => sum + remainOf(g), 0)
  const nextToday = nextGoals.reduce((sum, g) => {
    const s = suggestedDaily(g.target, view(g).value, g.deadline, today)
    return sum + (s ?? 0)
  }, 0)

  const loading = examsLoading || goalsLoading

  function openGoal(examId: string | null) {
    setGoalExamId(examId)
    setGoalOpen(true)
  }

  function generate(g: StudyGoal) {
    const remain = remainOf(g)
    if (remain === 0 || create.isPending || created[g.id]) return
    const suggested = suggestedDaily(g.target, view(g).value, g.deadline, today)
    const raw = Number(amounts[g.id] ?? suggested ?? 0)
    const step = Math.min(Math.max(Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1, 1), remain)
    create.mutate({ title: `【目标】${g.title} · 推进 ${step}`, dueDate: today, goalId: g.id, progressAmount: step }, {
      onSuccess: task => {
        setCreated(prev => ({ ...prev, [g.id]: task.id }))
        toast.success(`已加入今天：推进 ${step}`, { description: '去任务页就能看到这条任务' })
      },
      onError: () => toast.error('添加失败'),
    })
  }

  if (loading) return <Skeleton className="h-40 w-full" />

  return (
    <div className="space-y-3">
      {/* 首屏回答：下一场考试 / 还差多少 / 今天做什么 */}
      <section className="rounded-2xl border border-border bg-card p-4">
        {nextExam ? (
          <>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarClock className="size-3.5" />下一场考试</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold truncate">{nextExam.title}</h2>
              <span className="shrink-0 text-sm font-numeric text-primary">{daysUntil(nextExam.examDate)} 天后</span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{nextExam.examDate}{nextExam.subject ? ` · ${nextExam.subject}` : ''}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              相关目标还差 <span className="font-numeric text-foreground">{nextRemain}</span>
              {nextGoals.length > 0 && <> · 今天建议推进 <span className="font-numeric text-foreground">{nextToday}</span></>}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" className="h-8 text-xs" onClick={() => openGoal(nextExam.id)}><Plus className="size-3.5 mr-1" />给这场考试加目标</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setExamOpen(true)}>管理考试</Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarClock className="size-3.5" />下一场考试</div>
            <p className="mt-1 text-sm">还没有安排考试</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" className="h-8 text-xs" onClick={() => setExamOpen(true)}><Plus className="size-3.5 mr-1" />添加考试</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => openGoal(null)}><Plus className="size-3.5 mr-1" />建立独立目标</Button>
            </div>
          </>
        )}
      </section>

      {activeGoals.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <Target className="mx-auto size-6 text-muted-foreground/60" />
          <p className="mt-2 text-sm text-muted-foreground">还没有学习目标</p>
          <p className="mt-0.5 text-xs text-muted-foreground/80">按考试倒推目标量，再让工作台每天给一个建议推进量</p>
          <div className="mt-3 flex justify-center gap-1.5">
            <Button size="sm" onClick={() => openGoal(nextExam?.id ?? null)}>新建目标</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {activeGoals.map(g => {
            const shown = view(g)
            const remain = remainOf(g)
            const suggested = suggestedDaily(g.target, shown.value, g.deadline, today)
            const draft = amounts[g.id] ?? (suggested == null ? '' : String(suggested))
            const pct = Math.min(100, Math.round((shown.value / Math.max(g.target, 1)) * 100))
            const linked = (tasks ?? []).filter(t => t.goalId === g.id && t.dueDate === today && t.status !== 'done')
            const d = g.deadline ? daysUntil(g.deadline) : null
            return (
              <section key={g.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Target className="size-4 shrink-0 text-primary" strokeWidth={1.7} />
                      <span className="truncate text-sm font-semibold">{g.title}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">{examTitle(g.examId)}</div>
                  </div>
                  <span className="shrink-0 text-xs font-numeric text-muted-foreground">{shown.value} / {g.target}</span>
                </div>
                <Progress value={pct} className="mt-2 h-2" />
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
                  <span>还差 {remain}</span>
                  {g.deadline && (d !== null && d < 0
                    ? <span className="text-destructive font-medium">已逾期 · 请重新排期</span>
                    : <span>截止 {g.deadline}{d === 0 ? ' · 今天截止' : ` · 剩 ${d} 天`}</span>)}
                  {shown.auto > 0 && <span className="text-primary/80">自动 +{shown.auto}</span>}
                </div>

                {linked.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {linked.map(t => (
                      <li key={t.id} className="flex items-center gap-2 text-xs">
                        <button type="button" aria-label="完成任务" onClick={() => toggle(t)}
                          className="size-4 shrink-0 rounded border-[1.5px] border-muted-foreground/40 transition-colors hover:border-primary" />
                        <span className="truncate flex-1">{t.title}</span>
                        {t.progressAmount != null && <span className="shrink-0 text-[10px] text-muted-foreground">+{t.progressAmount}</span>}
                      </li>
                    ))}
                  </ul>
                )}

                {remain > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground">今天建议</span>
                    <Input type="number" min={1} max={remain} value={draft}
                      onChange={e => setAmounts(prev => ({ ...prev, [g.id]: e.target.value }))}
                      aria-label={`${g.title} 本次推进量`} placeholder="本次量" className="h-8 w-20 text-xs font-numeric" />
                    <Button size="sm" variant="outline" className="h-8 text-xs"
                      disabled={!draft || create.isPending || Boolean(created[g.id])}
                      onClick={() => generate(g)}>
                      {created[g.id] ? '已加入今天' : '生成今日任务'}
                    </Button>
                    {created[g.id] && <Link to="/tasks" className="flex items-center gap-0.5 text-[10px] text-primary hover:underline">去任务页查看<ArrowRight className="size-3" /></Link>}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      <GoalDialog open={goalOpen} onOpenChange={setGoalOpen} editing={null} defaultExamId={goalExamId} />
      <ExamDialog open={examOpen} onOpenChange={setExamOpen} editing={null} />
    </div>
  )
}
