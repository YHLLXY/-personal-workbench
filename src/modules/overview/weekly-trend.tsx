import { BarChart3, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { usePlanItems } from './day-plan-api'
import { useFocusSessions } from '../study/api'
import { buildWeeklyTrend } from '@/lib/stats'
import { todayStr } from '@/lib/db/types'
import { Skeleton } from '@/components/ui/skeleton'
import { WeeklyTrendChart } from './weekly-trend-chart'

export function WeeklyTrendCard() {
  const plans = usePlanItems()
  const sessions = useFocusSessions()
  const days = buildWeeklyTrend(plans.data ?? [], sessions.data ?? [], todayStr())
  const planned = days.reduce((n, d) => n + d.planned, 0)
  const done = days.reduce((n, d) => n + d.done, 0)
  const minutes = days.reduce((n, d) => n + d.minutes, 0)
  const showPlans = !!plans.data && !plans.isError
  const showFocus = !!sessions.data && !sessions.isError

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <BarChart3 className="size-4 text-primary" />七日计划兑现率
        </h2>
        <Link to="/tasks" className="flex items-center text-xs text-foreground/75 hover:underline">查看任务<ChevronRight className="size-3.5" /></Link>
      </div>
      {plans.isError && <p className="text-xs text-destructive">计划统计暂不可用</p>}
      {sessions.isError && <p className="text-xs text-destructive">专注统计暂不可用</p>}
      {(plans.isLoading && sessions.isLoading) ? <Skeleton className="h-40" /> : <>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs mb-2 tabular-nums">
          {showPlans && <>
            <strong className="text-xl">{planned ? Math.round(100 * done / planned) + '%' : '—'}</strong>
            <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-primary" />{planned ? '计划完成 ' + done + '/' + planned : '无计划数据'}</span>
          </>}
          {showFocus && <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-priority" />专注 {minutes} 分钟</span>}
        </div>
        <WeeklyTrendChart days={days} plans={showPlans} focus={showFocus} />
      </>}
    </div>
  )
}
