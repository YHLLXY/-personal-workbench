import { bakeTaskSort, type TaskInput, type Task } from './types'

export interface TaskBatch { key: string; createdAt: string; inputs: TaskInput[] }

/** 批次在确认时冻结。重试使用相同 ID、排序与时间，不再让模型拆分。 */
export function batchRows({key,createdAt,inputs}: TaskBatch): Task[] {
  const ms = Date.parse(createdAt)
  if (!/^[\w-]{6,64}$/.test(key) || !Number.isFinite(ms) || !inputs.length || inputs.length > 12) throw new Error('批次无效')
  return inputs.map((t,i) => {
    const title = t.title.trim()
    const priority = t.priority ?? 'medium'
    const status = t.status ?? 'todo'
    const steps = t.checklist ?? []
    const tags = t.tags ?? []
    if (!title || title.length > 200 || !['todo','someday'].includes(status) || !['high','medium','low'].includes(priority)
      || (status === 'someday' && (t.dueDate || t.dueTime))
      || (t.dueTime && (!t.dueDate || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.dueTime)))
      || (t.dueDate && (!/^\d{4}-\d\d-\d\d$/.test(t.dueDate) || new Date(t.dueDate).toISOString().slice(0,10) !== t.dueDate))
      || steps.length > 12 || steps.some(s => !s.text.trim() || s.text.length > 200 || s.done)
      || tags.length > 12 || tags.some(tag => !tag.trim() || tag.length > 40)) throw new Error('请检查任务名称、日期和子任务数量')
    return { id: key+'-'+i, title, status, priority, tags, focus: t.focus === true, dueDate:t.dueDate ?? null,
      dueTime:t.dueTime ?? null, sort:bakeTaskSort(priority,ms-i), createdAt, completedAt:null, repeat:null, note:null,
      goalId:null, progressAmount:null, checklist:steps.map((s,j)=>({ id:key+'-'+i+'-'+j,text:s.text.trim(),done:false })) }
  })
}

export function receiptIds(key:string, result:unknown):string[] | null {
  if (result === null) return null
  const r = result as {status?:unknown; ids?:unknown}
  if (r?.status !== 'created' || !Array.isArray(r.ids) || !r.ids.length || r.ids.length>12 ||
    r.ids.some((id,i)=>id!==key+'-'+i)) throw new Error('批次回执异常')
  return r.ids
}
