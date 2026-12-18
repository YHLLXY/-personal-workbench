import { bakeTaskSort, type TaskInput, type Task } from './types'

export interface TaskBatch { key: string; createdAt: string; inputs: TaskInput[] }

/** 批次在确认时冻结。重试使用相同 ID、排序与时间，不再让模型拆分。 */
export function batchRows({key,createdAt,inputs}: TaskBatch): Task[] {
  const ms = Date.parse(createdAt)
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== createdAt || !inputs.length || inputs.length > 12) throw new Error('批次无效')
  batchKey(key)
  validateInputs(inputs)
  return inputs.map((t,i) => {
    const title=t.title.trim(), priority=t.priority ?? 'medium', status=t.status ?? 'todo'
    const steps=t.checklist ?? [], tags=t.tags ?? []
    return { id: key+'-'+i, title, status, priority, tags, focus: t.focus === true, dueDate:t.dueDate ?? null,
      dueTime:t.dueTime ?? null, sort:bakeTaskSort(priority,ms-i), createdAt, completedAt:null, repeat:null, note:null,
      goalId:null, progressAmount:null, checklist:steps.map((s,j)=>({ id:key+'-'+i+'-'+j,text:s.text.trim(),done:false })) }
  })
}

export function validateInputs(inputs:TaskInput[]) {
  if (!inputs.length || inputs.length>12) throw Error('批次无效')
  inputs.forEach((t) => {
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
  })
}

export function receiptIds(key:string, result:unknown):string[] | null {
  if (result === null) return null
  const r = result as {status?:unknown; ids?:unknown}
  if (r?.status !== 'created' || Object.keys(r).length!==2 || !Array.isArray(r.ids) || !r.ids.length || r.ids.length>12 ||
    r.ids.some((id,i)=>id!==key+'-'+i)) throw new Error('批次回执异常')
  return r.ids
}

export type BatchReceipt = {status:'pending'|'expired'} | {status:'created';ids:string[]} | null

export function batchKey(key:unknown) {
  if (typeof key!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(key)) throw Error('无效批次号')
  return key
}
export function parseReceipt(key:string, result:unknown):BatchReceipt {
  if (result && typeof result==='object' && Object.keys(result).length===1 && 'status' in result &&
    (result.status==='pending'||result.status==='expired')) return {status:result.status}
  const ids=receiptIds(key,result)
  return ids ? {status:'created',ids} : null
}
