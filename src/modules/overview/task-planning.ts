import type { Task, TaskInput } from '@/lib/db/types'
import { shiftDate } from '@/lib/day-plan'
import { isDoneForToday } from '@/lib/task-rules'

/** 只认句首独立的日期、时间与句尾标签。歧义文本原样保留。 */
export function parseQuickTask(raw: string, today: string, initial: string | null, literal = false): TaskInput {
  const original = raw.trim()
  const plain = { title: original, dueDate: initial, dueTime: null, tags: [] }
  if (literal || !original) return plain
  let title = original
  let dueDate = initial
  const date = title.match(/^(今天|明天|后天)\s+/)
  if (date) {
    dueDate = shiftDate(today, ['今天', '明天', '后天'].indexOf(date[1]))
    title = title.slice(date[0].length)
  }
  const time = title.match(/^([01]?\d|2[0-3])[:：]([0-5]\d)\s+/)
  let dueTime = null
  if (time) {
    dueTime = time[1].padStart(2, '0') + ':' + time[2]
    dueDate ??= today
    title = title.slice(time[0].length)
  }
  const tags = new Set<string>()
  const suffix = title.match(/(?:\s+#[^#\s,，]+)+$/)
  if (suffix) {
    for (const tag of suffix[0].trim().split(/\s+/)) tags.add(tag.slice(1))
    title = title.slice(0, suffix.index)
  }
  return title.trim() ? { title: title.trim(), dueDate, dueTime, tags: [...tags] } : plain
}

export function nextWeek(tasks: Task[], today: string) {
  const counts = new Map<string, number>()
  for (const t of tasks) {
    if (!t.dueDate || t.status === 'someday' || isDoneForToday(t, today)) continue
    counts.set(t.dueDate, (counts.get(t.dueDate) ?? 0) + 1)
  }
  return Array.from({ length: 7 }, (_, i) => {
    const date = shiftDate(today, i + 1)
    const weekday = '日一二三四五六'[new Date(date + 'T12:00:00').getDay()]
    return { date, weekday, count: counts.get(date) ?? 0 }
  })
}
