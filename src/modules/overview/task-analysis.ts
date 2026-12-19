import { genId, todayStr, type Task, type TaskInput } from '@/lib/db/types'
import { getSupabaseClient } from '@/lib/db/supabase-client'
import { attributes, parseQuickTask, normalizeTags } from './task-planning'

export interface Candidate {
  title:string; date:string|null; time:string|null; someday:boolean; uncertain:boolean
  focusBlocked?:boolean
  priority:Task['priority']; focus:'none'|'explicit'|'suggest'; tags:string[]; steps:string[]; evidence:string
}
export interface Analysis { items:Candidate[]; ignored:string[]; ordered:boolean }
export type Draft = Omit<Candidate,'tags'|'steps'|'focus'> & {
  id:string; enabled:boolean; focus:boolean; suggest:boolean; tags:string; steps:string; inherited:boolean
}

export async function analyze(body: object, signal: AbortSignal) {
  if (import.meta.env.MODE === 'rollback') throw Error('安全回退期间已关闭待办 AI。')
  if (navigator.onLine === false) throw new Error('当前离线，原文已保留。联网后再整理。')
  const {data:{session}} = await getSupabaseClient().auth.getSession()
  if (!session) throw new Error('请先登录')
  const r = await fetch('/api/task-ai',{method:'POST',signal,headers:{
    authorization:'Bearer '+session.access_token,'Content-Type':'application/json',
  },body:JSON.stringify(body)})
  const result = await r.json().catch(()=>null)
  if (!r.ok || !result) throw new Error(r.status===429 ? '已达分析限额，最近 60 秒最多 5 次、24 小时最多 30 次' :
    result?.error==='missing_schedule' ? '可能漏掉了安排，原文已保留。请分开整理或手动添加。' :
    r.status===503 ? '待办 AI 尚未启用' : result?.error==='overflow' || result?.error==='incomplete' ? '内容过多，请分段整理' : '整理未完成，原文已保留')
  return result
}

export function analysisRequest(text:string,selected:string|null) {
  const d = new Date()
  return {text,selected,localDate:todayStr(),localTime:[d.getHours(),d.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':'),
    timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}
}

export function draftOf(item:Candidate, selected:string|null,today:string,asTags:string[]):Draft {
  const denied = item.focusBlocked === true || /不(?:要|用|必|再|是)?(?:设为|设置为|设成|作为|标为|列为|标记为|加)?[ #＃]*焦点|(?:取消|别设为|别标为)[ #＃]*焦点/.test(item.evidence)
  const attrs = parseQuickTask(item.evidence,today,null,false,asTags)
  const date = item.someday || item.uncertain ? null : item.date ?? selected ?? (item.time ? today : null)
  const tags = normalizeTags([...item.tags,...(attrs.tags ?? [])].join('，')).filter(t=>!attributes.includes(t)||asTags.includes(t))
  return {...item,id:genId(),date,enabled:true, inherited:!!date && !item.date, priority:attrs.priority ?? item.priority,
    focus:!denied && (attrs.focus === true || (item.focus === 'explicit' && !asTags.includes('焦点'))), suggest:!denied && item.focus === 'suggest',
    steps:item.steps.join('\n'), tags:tags.join('，')}
}

export function draftIssue(d:Draft) {
  if (!d.enabled) return
  if (!d.title.trim()) return {field:'title', message:'请填写标题'}
  if (d.title.trim().length > 200) return {field:'title', message:'标题限 200 字'}
  if (d.uncertain) return {field:'schedule', message:'时间待确认'}
  const steps = d.steps.split('\n').map(s=>s.trim()).filter(Boolean)
  if (steps.length > 12) return {field:'steps', message:'步骤最多 12 条'}
  if (steps.some(s=>s.length > 200)) return {field:'steps', message:'每个步骤限 200 字'}
  const tags = normalizeTags(d.tags)
  if (tags.length > 12) return {field:'tags', message:'标签最多 12 个'}
  if (tags.some(t=>t.length > 40)) return {field:'tags', message:'每个标签限 40 字'}
}

export function draftTask(d:Draft): TaskInput {
  return { title:d.title.trim(), focus:d.focus, priority:d.priority, status:d.someday ? 'someday' : 'todo',
    dueDate:d.someday ? null : d.date, dueTime:d.someday ? null : d.time, tags:normalizeTags(d.tags),
    checklist:d.steps.split('\n').map(s=>s.trim()).filter(Boolean).map(text=>({id:genId(),text,done:false})) }
}
