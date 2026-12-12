import { useTaskActions } from './use-task-actions'
import { isDoneForToday } from '@/lib/task-rules'
import { Link } from 'react-router-dom'
import { CheckCircle2, Star, ArrowRight, Flame } from 'lucide-react'
import { OverviewSummary } from './overview-summary'
import { useTasks, todayTasks } from './api'
import { useExamsSoon, daysUntil } from '../study/api'
import { todayStr } from '@/lib/db/types'
import { dayLabel } from '@/lib/day-plan'
import { Skeleton } from '@/components/ui/skeleton'
import { MobileHomeEntries } from '@/components/mobile-entries'
import { MiniHeatmap } from '@/components/mini-heatmap'
import { WeeklyTrendCard } from './weekly-trend'
import { WeatherCard } from './weather-card'

export default function OverviewHome() {
  const { data: tasks, isLoading: tl } = useTasks()
  const { data: exams, isLoading: el } = useExamsSoon()
  const nextExam = exams?.[0]
  const today = todayStr()
  // 今日口径：只显示今天的任务（历史逾期由 KPI 条「逾期 N 项」承接，不混入本卡片）
  const { toggle, pending } = useTaskActions()
  const list = todayTasks(tasks ?? [], today).slice(0, 5)
  const focusList = (tasks ?? []).filter(t => t.focus && !isDoneForToday(t, today)).slice(0, 3)
  const focusMeta = (t: { dueDate: string | null; status: string }) =>
    t.dueDate ? dayLabel(t.dueDate, today) : t.status === 'someday' ? '将来' : '待安排'

  return (
    <div className="md:hidden mx-auto max-w-md space-y-3">
      {/* KPI 条 — 替换为四格概览条 */}
      <OverviewSummary />
      {/* 重庆天气（实况 + 三日预报，/api/weather 公共接口） */}
      <WeatherCard />
      {/* 我的焦点：全局星标，不再绑定某一天 */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-sm font-semibold"><Star className="size-4 text-primary" strokeWidth={1.7} />我的焦点</div>
          <Link to="/tasks?filter=focus" className="text-xs text-muted-foreground flex items-center gap-0.5">查看全部 <ArrowRight className="size-3" /></Link>
        </div>
        {focusList.length === 0
          ? <p className="text-xs text-muted-foreground">在任务页点亮星标，跨日期都会留在这里</p>
          : focusList.map(t => (
            <div key={t.id} className="flex items-center gap-2 text-sm py-1">
              <span className="text-primary">·</span>
              <span className="truncate flex-1">{t.title}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">{focusMeta(t)}</span>
            </div>
          ))}
      </div>
      {/* 今日任务 */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="size-4 text-primary" strokeWidth={1.7} />今日任务</div>
          <Link to="/tasks" className="text-xs text-muted-foreground flex items-center gap-0.5">全部 <ArrowRight className="size-3" /></Link>
        </div>
        {tl ? <Skeleton className="h-20 w-full" /> : list.length === 0
          ? <p className="text-xs text-muted-foreground py-3">今天没有到期任务</p>
          : list.map(t => (
            <div key={t.id} className="flex items-center gap-2.5 text-sm py-2 border-b border-border/60 last:border-0">
              <button type="button" disabled={pending.has(t.id)} aria-label={'完成「' + t.title + '」'} onClick={() => toggle(t)}
                className="size-11 -m-2.5 grid place-items-center disabled:opacity-40">
                <span className="size-4 rounded border-[1.5px] border-foreground/50" />
              </button>
              <span className="truncate flex-1">{t.title}</span>
              {t.focus && <Star className="size-3.5 text-primary" strokeWidth={1.7} fill="currentColor" />}
            </div>
          ))}
      </div>
      {/* 最近考试 → 学习管理 */}
      {el ? <Skeleton className="h-16 w-full" /> : nextExam && (
        <Link to="/study" className="block bg-card border border-border rounded-2xl p-4 transition-all active:scale-[0.98]">
          <div className="text-xs text-muted-foreground">最近考试</div>
          <div className="text-2xl font-extrabold font-numeric mt-1">{daysUntil(nextExam.examDate)}<span className="text-sm font-normal text-muted-foreground ml-1">天后 · {nextExam.title}</span></div>
        </Link>
      )}
      {/* 习惯热力 → 运动健康 */}
      <Link to="/health" className="block bg-card border border-border rounded-2xl p-4 transition-all active:scale-[0.98]">
        <div className="flex items-center gap-2 text-sm font-semibold mb-2"><Flame className="size-4 text-primary" strokeWidth={1.7} />习惯打卡</div>
        <MiniHeatmap />
      </Link>
      {/* 快捷入口 */}
      <MobileHomeEntries />
      <WeeklyTrendCard />
    </div>
  )
}
