import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useConfirm } from '@/components/confirm-context'
import { repository } from '@/lib/db'
import { genId, todayStr, type Task } from '@/lib/db/types'
import { batchRows, type TaskBatch } from '@/lib/db/task-batch'
import { taskKeys } from './api'
import { attributes, markers } from './task-planning'
import { analyze, analysisRequest, draftOf, draftTask, type Analysis, type Draft } from './task-analysis'

export default function TaskReview({raw,asTags,initial,close,onSaved,demo,scope}:{
  raw:string; asTags:string[]; initial:string|null; close:()=>void; onSaved:(date:string|null)=>void; demo?:Analysis; scope?:string
}) {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [drafts, setDrafts] = useState<Draft[]>(()=>demo?.items.map(d=>draftOf(d,initial,todayStr(),asTags)) ?? [])
  const [before, setBefore] = useState<Draft[]>()
  const [analysis, setAnalysis] = useState<Analysis | undefined>(demo)
  const [date,setDate] = useState(todayStr)
  const [error, setError] = useState('')
  const [working,setWorking] = useState(false)
  const [attempted,setAttempted] = useState(false)
  const [frozen,setFrozen] = useState<TaskBatch>()
  const [saved,setSaved] = useState<Task[]>()
  const active = useRef<AbortController | null>(null)
  const lock = useRef(false)
  useEffect(()=>()=>{ active.current?.abort() },[])
  const write = useMutation({mutationFn:(batch:TaskBatch)=>repository.createTaskBatch(batch),retry:false,
    onSuccess:()=>qc.invalidateQueries({queryKey:taskKeys.all})})
  const selected = drafts.filter(d=>d.enabled)
  const inputs = selected.map(draftTask)
  const existing = demo ? [] : qc.getQueryData<Task[]>(taskKeys.all) ?? []
  const unassigned = markers(raw).map(m=>m.name).filter(n=>n && !drafts.some(d=>markers(d.evidence).some(p=>p.name === n)))
  function change(id:string,patch:Partial<Draft>) {
    setDrafts(old=>old.map(d=>d.id===id?{...d,...patch}:d))
  }
  async function request() {
    if (demo || active.current) return
    const ctrl = new AbortController()
    active.current = ctrl
    const body = analysisRequest(raw,initial)
    setDate(body.localDate)
    setWorking(true); setAttempted(true); setError('')
    try {
      const result:Analysis = await analyze(body,AbortSignal.any([ctrl.signal,AbortSignal.timeout(25000)]))
      if (ctrl.signal.aborted) return
      setDrafts(result.items.map(item=>draftOf(item,initial,body.localDate,asTags)))
      setAnalysis(result)
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : '整理失败，原文已保留')
    } finally { active.current=null; setWorking(false) }
  }
  async function merge(i:number) {
    const d = drafts[i], parent = drafts[i-1]
    if (!await confirm({title:'收为「'+parent.title+'」的子任务？',description:'只保留标题和步骤，原日期、时间、星标、优先级与标签将不再单独生效。',confirmLabel:'合并'})) return
    setBefore(drafts)
    const steps = [parent.steps,d.title,d.steps].filter(Boolean).join('\n')
    setDrafts(drafts.filter(x=>x!==d).map(x=>x===parent?{...parent,steps}:x))
  }
  function split(i:number) {
    const d = drafts[i]
    const extra = d.steps.split('\n').map(s=>s.trim()).filter(Boolean).map(title=>({...d,id:genId(),title,steps:'',focus:false,suggest:false}))
    setBefore(drafts)
    setDrafts([...drafts.slice(0,i),{...d,steps:''}, ...extra,...drafts.slice(i+1)])
  }
  async function save() {
    if (demo || !scope || lock.current || !selected.length || saved) return
    lock.current = true
    const batch = frozen ?? {key:crypto.randomUUID(), createdAt:new Date().toISOString(),inputs}
    try {
      setError('')
      try { batchRows(batch) } catch { setError('请检查日期、标题、标签或数量，最多 12 项，每项 12 步'); return }
      if (frozen) {
        const ids=await repository.taskBatchReceipt(batch.key)
        if (ids) {
          await qc.invalidateQueries({queryKey:taskKeys.all})
          close()
          return
        }
      } else {
        try {
          if (sessionStorage.getItem(scope)) { close(); return }
          sessionStorage.setItem(scope,batch.key)
        } catch { setError('浏览器无法记录批次号，本次未提交。请允许会话存储。'); return }
        setFrozen(batch)
      }
      const tasks = await write.mutateAsync(batch)
      sessionStorage.removeItem(scope)
      setSaved(tasks)
    } catch (e) {
      const code=(e as {code?:string})?.code
      const reason=(e as {message?:string})?.message
      if (!frozen && (code==='42501'||code==='22008'||(code==='P0001' && reason?.startsWith('invalid ')))) {
        sessionStorage.removeItem(scope)
        setFrozen(undefined)
        setError(code==='42501'?'当前账号无批量创建权限。':'校验未通过，请修改后再提交。')
      } else setError('暂未确认是否已保存。重试会先核对回执，仅在未查到时重发原批次，不会再次调用模型。')
    }
    finally { lock.current=false }
  }
  const invalid = !selected.length || selected.some(d=>!d.title.trim() || d.uncertain) || selected.length>12
  function dismiss() {
    if (write.isPending || lock.current) return
    active.current?.abort()
    if (saved) onSaved(saved[0].dueDate)
    else close()
  }
  return <Dialog open onOpenChange={o=>{ if (!o) dismiss() }}>
    <DialogContent className="max-h-[92dvh] flex flex-col gap-3 sm:max-w-xl">
      <DialogHeader><DialogTitle>{saved ? '已创建 '+saved.length+' 项任务' : demo ? '待办整理示例' : 'DeepSeek 整理待办'}</DialogTitle></DialogHeader>
      <div className="overflow-y-auto min-h-0 space-y-3 text-sm px-1">
        {saved ? saved.map(t=><button key={t.id} className="block min-h-11 text-left break-all" onClick={()=>onSaved(t.dueDate)}>
          {t.status==='someday'?'将来':t.dueDate ?? '待安排'}　{t.title} ›</button>) : <>
          {demo && <p className="mb-2 bg-primary/10 p-3 rounded-xl">这是内置示例。可以改动和拆合，不会调用模型或保存任务。</p>}
          <details open={!analysis}><summary className="cursor-pointer">输入原文 · {raw.length}/3000</summary>
            <p className="whitespace-pre-wrap break-all py-2 text-foreground/85">{raw}</p>
          </details>
          {!analysis && <p>仅将本段文字、本地日期时间、时区与所选日期发送给 DeepSeek。不会发送已有任务。分析可能产生费用，确认创建前不会写入任务。</p>}
          {working && <p role="status">正在整理，可取消。已发出的请求可能计费。</p>}
          {analysis && <>
            {date !== todayStr() && <p role="alert">日期已变，以下仍为分析时确定的日期，请复核。</p>}
            {analysis.ordered && <p>仅按顺序列出，未设置前置锁。</p>}
            {analysis.ignored.length>0 && <details><summary>未列入待办的片段</summary>{analysis.ignored.map((line,i)=><p key={i}>{line}</p>)}</details>}
            {!!unassigned.length && <p role="alert">请手动分配 {unassigned.map(n=>'#'+n+(attributes.includes(n)?'（属性）':'')).join(' ')}</p>}
            {!drafts.length && <p>未找到可执行事项，请返回核对原文。</p>}
            {before && !frozen && <button className="h-11 underline" onClick={()=>{setDrafts(before); setBefore(undefined)}}>撤销拆分或合并</button>}
            {drafts.map((d,i)=><fieldset key={d.id} disabled={!!frozen} className="min-w-0 space-y-2 border-t pt-3">
              <div className="flex gap-2 items-center">
                <input type="checkbox" className="size-5 accent-primary" checked={d.enabled} aria-label="创建此项" onChange={()=>change(d.id,{enabled:!d.enabled})}/>
                <Input aria-label="候选任务" value={d.title} onChange={e=>change(d.id,{title:e.target.value})}/>
              </div>
              <p className="text-xs text-foreground/85 break-all">原文　{d.evidence}</p>
              {existing.some(t=>t.title===d.title.trim() && t.dueDate===d.date) && <p>同日已有同名任务，保留勾选将再次创建。</p>}
              <div className="flex flex-wrap items-center gap-2">
                <select className="min-h-11 bg-card text-foreground" aria-label="安排方式" value={d.uncertain?'check':d.someday?'later':d.date?'date':'none'}
                  onChange={e=>{ const v=e.target.value; change(d.id,{someday:v==='later',date:v==='date'?initial??date:null,time:null,uncertain:false,inherited:false}) }}>
                  {d.uncertain && <option value="check">时间待确认</option>}
                  <option value="date">{d.inherited?'沿用选日':'指定日期'}</option><option value="none">不排期</option><option value="later">将来</option>
                </select>
                {d.date && <><Input type="date" className="w-auto" aria-label="日期" value={d.date} onChange={e=>change(d.id,{date:e.target.value||null,inherited:false})}/>
                  <Input type="time" className="w-auto" aria-label="时间" value={d.time??''} onChange={e=>change(d.id,{time:e.target.value||null})}/></>}
                <select className="bg-card text-foreground min-h-11" aria-label="优先级" value={d.priority} onChange={e=>change(d.id,{priority:e.target.value as Task['priority']})}>
                  <option value="high">高优先级</option><option value="medium">中优先级</option><option value="low">低优先级</option>
                </select>
                <label className="inline-flex items-center gap-1 min-h-11"><input className="size-4 accent-primary" type="checkbox" checked={d.focus} onChange={()=>change(d.id,{focus:!d.focus})}/>{d.suggest?'建议焦点':'焦点'}</label>
              </div>
              <Input aria-label="标签" placeholder="标签，用逗号分隔" value={d.tags} onChange={e=>change(d.id,{tags:e.target.value})}/>
              <Textarea aria-label="子任务" placeholder="每行一个子任务" rows={2} value={d.steps} onChange={e=>change(d.id,{steps:e.target.value})}/>
              <div className="flex flex-wrap text-xs gap-3">
                {i>0 && <button className="min-h-11 underline" onClick={()=>void merge(i)}>收为上一项的子任务</button>}
                {d.steps.trim() && <button className="min-h-11 underline" onClick={()=>split(i)}>步骤拆为独立任务</button>}
              </div>
            </fieldset>)}
          </>}
        </>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!saved && <div className="flex flex-wrap gap-2">
        <Button className="h-11" variant="outline" disabled={write.isPending} onClick={dismiss}>返回</Button>
        {demo ? <span className="text-sm self-center">已选 {selected.length} 项，含 {inputs.reduce((n,t)=>n+(t.checklist?.length??0),0)} 个子任务</span> : analysis ? <Button className="h-11 flex-1" disabled={invalid || write.isPending} onClick={()=>void save()}>
          {write.isPending?'保存中…':frozen?'核对并重试原批次':'创建 '+selected.length+' 项任务，含 '+inputs.reduce((n,t)=>n+(t.checklist?.length??0),0)+' 个子任务'}
        </Button> : <Button className="h-11 flex-1" disabled={working || raw.length>3000} onClick={()=>void request()}>{raw.length>3000?'请分段整理':attempted?'再次调用 DeepSeek':'同意并分析'}</Button>}
      </div>}
    </DialogContent>
  </Dialog>
}
