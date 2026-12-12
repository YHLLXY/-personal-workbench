import { useState } from 'react'
import type { WeeklyDay } from '@/lib/stats'
import { cn } from '@/lib/utils'

function describeDay(day: WeeklyDay, plans: boolean, focus: boolean) {
  const [, m, d] = day.date.split('-').map(Number)
  return [
    m + '月' + d + '日',
    plans && (day.planned ? '完成 ' + day.done + '/' + day.planned + ' 项' : '无计划数据'),
    focus && '专注 ' + day.minutes + ' 分钟',
  ].filter(Boolean).join(' · ')
}

/** 两行柱子分别用任务数、分钟数缩放，共用一个可聚焦的日期按钮。 */
export function WeeklyTrendChart({ days, plans = true, focus = true }: { days: WeeklyDay[]; plans?: boolean; focus?: boolean }) {
  const [selected, setSelected] = useState<string>()
  const [hover, setHover] = useState<string>()
  const current = days.find(d => d.date === (hover ?? selected)) ?? days.at(-1)
  const maxPlan = Math.max(1, ...days.map(d => d.planned))
  const maxFocus = Math.max(1, ...days.map(d => d.minutes))
  if (!current || (!plans && !focus)) return null

  return (
    <div className="text-xs tabular-nums">
      <div className="grid grid-cols-7 gap-0.5" onMouseLeave={() => setHover(undefined)} role="group" aria-label="近七天每日数据">
        {days.map((d, i) => (
          <button key={d.date} type="button" aria-label={describeDay(d, plans, focus)}
            aria-pressed={d.date === (selected ?? days.at(-1)?.date)}
            className={cn('rounded-lg py-1.5 flex flex-col items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-ring', current === d && 'bg-primary/10 font-semibold')}
            onMouseEnter={() => setHover(d.date)}
            onClick={() => { setSelected(d.date); setHover(undefined) }}
            onKeyDown={e => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
              e.preventDefault()
              const index = (i + (e.key === 'ArrowLeft' ? -1 : 1) + days.length) % days.length
              const button = e.currentTarget.parentElement?.children[index] as HTMLButtonElement
              button.focus()
              setHover(undefined)
              setSelected(days[index].date)
            }}>
            {plans && <span className="flex h-14 w-full items-end justify-center border-b border-border">
              <span className={cn('flex items-end w-1/2 max-w-6 rounded-t overflow-hidden', d.planned && 'border border-primary/60 bg-primary/10')}
                style={{ height: d.planned ? Math.max(6, d.planned / maxPlan * 100) + '%' : 0 }}>
                <span className="w-full bg-primary" style={{ height: (d.done / (d.planned || 1) * 100) + '%' }} />
              </span>
            </span>}
            {focus && <span className="flex h-7 w-full items-end justify-center border-b border-border">
              <span className="w-1/2 max-w-6 rounded-t-sm bg-priority" style={{ height: d.minutes ? Math.max(8, d.minutes / maxFocus * 100) + '%' : 0 }} />
            </span>}
            {d.label}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-2 text-center text-foreground/85">{describeDay(current, plans, focus)}</p>
      <details className="mt-2 border-t border-border">
        <summary className="cursor-pointer pt-2 text-foreground/75">每日明细</summary>
        <ul className="space-y-2 pt-3">{days.map(d => <li key={d.date}>{describeDay(d, plans, focus)}</li>)}</ul>
      </details>
    </div>
  )
}
