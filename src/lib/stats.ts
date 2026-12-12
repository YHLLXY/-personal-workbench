import { localDateOfISO } from './db/types'
import type { Task, FocusSession, Note, PlanItem } from './db/types'

export function taskCompletionRate(tasks: Task[]): { done: number; total: number; rate: number } {
  const total = tasks.length
  const done = tasks.filter(t => t.status === 'done').length
  return { done, total, rate: total === 0 ? 0 : Math.round((done / total) * 100) }
}

export function totalFocusMinutes(sessions: FocusSession[]): number {
  return sessions.reduce((sum, s) => sum + s.minutes, 0)
}

export function formatMinutes(totalMinutes: number): string {
  if (totalMinutes < 60) return `${totalMinutes} 分钟`
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`
}

export function activeNoteCount(notes: Note[]): number {
  return notes.filter(n => !n.archived).length
}

export interface WeeklyDay { date: string; label: string; planned: number; done: number; minutes: number }

/** 近七天按计划日记兑现，补做不会挪到今天，专注按本地开始日统计。 */
export function buildWeeklyTrend(items: PlanItem[], sessions: FocusSession[], today: string): WeeklyDay[] {
  const plans = new Map<string, { planned: number; done: number }>()
  for (const item of items) {
    const day = plans.get(item.planDate) ?? { planned: 0, done: 0 }
    day.planned++
    if (item.doneAt) day.done++
    plans.set(item.planDate, day)
  }
  const minuteCounts: Record<string, number> = {}
  for (const s of sessions) { const k = localDateOfISO(s.startAt); minuteCounts[k] = (minuteCounts[k] ?? 0) + s.minutes }
  const [y, m, d] = today.split('-').map(Number)
  const ref = new Date(y, m - 1, d)
  const labels = ['日', '一', '二', '三', '四', '五', '六']
  const out: WeeklyDay[] = []
  for (let i = 6; i >= 0; i--) {
    const date = new Date(ref); date.setDate(date.getDate() - i)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    out.push({ date: key, label: i === 0 ? '今' : labels[date.getDay()], planned: plans.get(key)?.planned ?? 0, done: plans.get(key)?.done ?? 0, minutes: minuteCounts[key] ?? 0 })
  }
  return out
}
