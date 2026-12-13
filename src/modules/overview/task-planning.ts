import type { Task, TaskInput } from '@/lib/db/types'
import { shiftDate } from '@/lib/day-plan'
import { isDoneForToday } from '@/lib/task-rules'

export const attributes = ['焦点', '重要', '高优先级', '中优先级', '低优先级']
const priorities = new Map<string, Task['priority']>([
  ['重要', 'high'], ['高优先级', 'high'], ['中优先级', 'medium'], ['低优先级', 'low'],
])

export function normalizeTags(s: string) {
  return [...new Set(s.split(/[,，\n]|(?=[#＃])/).map(x => x.trim().replace(/^[#＃]+/, '').trim()).filter(Boolean))]
}

// 保留源位置，移除标签时不误删 URL 片段、语言名或编号。
export function markers(raw: string) {
  const result = []
  for (const m of raw.matchAll(/(?:https?:\/\/|www\.)[^\s，。！？]+|(?<![a-z])[cf]#(?=[^a-z]|$)|[#＃]([\p{L}\p{N}_-]*)/giu)) {
    if (m[1] == null || /^\p{N}+$/u.test(m[1])) continue
    result.push({ name: m[1], start: m.index, end: m.index + m[0].length })
  }
  return result
}

export function parseQuickTask(raw: string, today: string, initial: string | null, literal = false, asTags: string[] = []): TaskInput {
  const original = raw.trim()
  if (literal || !original) return { title: original, dueDate: initial, dueTime: null, tags: [] }
  const tags = new Set<string>()
  const props: Partial<TaskInput> = {}
  let title = ''
  let offset = 0
  for (const { name, start, end } of markers(raw)) {
    if (!name && !/^[#＃\s]+$/.test(raw) && end !== raw.length) continue
    const priority = priorities.get(name)
    if (name === '焦点' && !asTags.includes(name)) props.focus = true
    else if (priority && !asTags.includes(name)) props.priority = priority
    else if (name) tags.add(name)
    title += raw.slice(offset, start)
    offset = end
  }
  title = (title + raw.slice(offset)).trim()
  if (offset) title = title.replace(/[ \t]{2,}/g, ' ').replace(/ +([。！？；，、])/g, '$1')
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
  return { title: title.trim(), dueDate, dueTime, tags: [...tags], ...props }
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
