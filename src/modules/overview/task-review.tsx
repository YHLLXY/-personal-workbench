import { ArrowUpRight, ChevronDown, FileText } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DraftEditor } from './draft-editor'
import { useConfirm } from '@/components/confirm-context'
import { repository } from '@/lib/db'
import { genId, todayStr, type Task } from '@/lib/db/types'
import { batchRows, validateInputs, type TaskBatch } from '@/lib/db/task-batch'
import { taskKeys } from './api'
import { attributes, markers } from './task-planning'
import { analyze, analysisRequest, draftOf, draftTask, draftIssue, type Analysis, type Draft } from './task-analysis'

// 逐处核对。相同名称可能在取消项、有效项和未归属片段中各出现一次。
function unassignedMarkers(raw:string, drafts:Draft[], ignored:string[]) {
  const ranges = [...ignored,...drafts.map(d=>d.evidence)].map(fragment=>{
    const start=raw.indexOf(fragment)
    return {start,end:start+fragment.length}
  })
  const missing=markers(raw).filter(m=>m.name && !ranges.some(r=>r.start>=0 && r.start<=m.start && m.end<=r.end))
  return [...new Set(missing.map(m=>m.name))]
}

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
  const [conflict,setConflict]=useState(false)
  const [retry,setRetry] = useState(false)
  const generation=useRef(0)
  const [checking,setChecking] = useState(false)
  const [saved,setSaved] = useState<Task[]>()
  const active = useRef<AbortController | null>(null)
  const lock = useRef(false)
  useEffect(()=>()=>{ generation.current++; active.current?.abort() },[])
  const write = useMutation({mutationFn:(batch:TaskBatch)=>repository.createTaskBatch(batch),retry:false,networkMode:'always',
    onSuccess:()=>qc.invalidateQueries({queryKey:taskKeys.all})})
  const today = todayStr()
  const selected = drafts.filter(d=>d.enabled)
  const inputs = selected.map(draftTask)
  const stepCount = inputs.reduce((n,t)=>n+(t.checklist?.length??0),0)
  const existing = demo ? [] : qc.getQueryData<Task[]>(taskKeys.all) ?? []
  const unassigned = analysis ? unassignedMarkers(raw,drafts,analysis.ignored) : []
  function change(id:string,patch:Partial<Draft>) {
    setBefore(undefined)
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
      if (!ctrl.signal.aborted) setError(e instanceof TypeError || (typeof e === 'object' && e !== null && 'name' in e && e.name==='TimeoutError')
        ? '连接中断或超时，原文已保留。再次分析可能计费。'
        : e instanceof Error ? e.message : '整理失败，原文已保留')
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
    if (demo || conflict || !scope || lock.current || invalid || saved) return
    lock.current = true
    const current=++generation.current
    const alive=()=>current===generation.current
    let batch=frozen
    let submitted=false
    setChecking(true)
    setRetry(false)
    setError('')
    try {
      if (!batch && date !== todayStr() && !await confirm({
        title:'已经跨天，保留原来的安排？',
        description:'这批任务在 '+date+' 整理。今天是 '+todayStr()+'，相对日期仍按原文整理时计算。',
        confirmLabel:'已核对，按原日期创建',
      })) return
      if (!alive()) return
      if (!navigator.onLine) { setError('当前离线，请联网后手动继续。'); return }
      if (!batch) {
        try { validateInputs(inputs) } catch { setError('请检查日期、标题、标签或数量，最多 12 项，每项 12 步'); return }
        if (sessionStorage.getItem(scope)) { close(); return }
        const key=await repository.issueTaskBatch()
        if (!alive()) return
        if (sessionStorage.getItem(scope)) { close(); return }
        batch={key,createdAt:new Date().toISOString(),inputs}
        try {
          sessionStorage.setItem(scope,key)
          if (sessionStorage.getItem(scope)!==key) throw Error()
        } catch { setError('浏览器无法记录批次号，本次未提交。请允许会话存储。'); return }
        setFrozen(batch)
      } else {
        if (sessionStorage.getItem(scope)!==batch.key) { close(); return }
        const result=await repository.taskBatchReceipt(batch.key)
        if (!alive() || sessionStorage.getItem(scope)!==batch.key) return
        if (!result) { setError('暂未查到回执。请核对任务列表，勿重复创建。'); return }
        if (result.status==='expired') { setError('批次已过期，无法再次提交。请先核对任务列表。'); return }
        if (result.status==='created') {
          if (result.ids.length!==batch.inputs.length) throw Error()
          void qc.invalidateQueries({queryKey:taskKeys.all})
          sessionStorage.removeItem(scope)
          setSaved(batchRows(batch))
          return
        }
        if (!retry) {
          setRetry(true)
          setError('尚未收到成功回执。可重试原批次，不会再次调用模型。')
          return
        }
      }
      if (!navigator.onLine) { setError('当前离线，尚未提交。联网后请先核对。'); return }
      setChecking(false)
      submitted=true
      await write.mutateAsync(batch)
      if (!alive() || sessionStorage.getItem(scope)!==batch.key) return
      sessionStorage.removeItem(scope)
      setSaved(batchRows(batch))
    } catch (e) {
      if (!alive()) return
      const {code,message}=(e ?? {}) as {code?:string;message?:string}
      if (message==='conflict') setConflict(true)
      if (!batch || (!frozen && submitted && (code==='42501'||code==='22008'||(code==='P0001' && message?.startsWith('invalid '))))) {
        if (batch) {
          try { if (sessionStorage.getItem(scope)===batch.key) sessionStorage.removeItem(scope) } catch { return setError('无法访问会话存储，请检查浏览器设置。') }
          setFrozen(undefined)
        }
        setError(code==='42501'?'当前账号无批量创建权限。':message==='quota'?'签发额度已用完，请稍后再试。':
          batch?'校验未通过，请修改后再提交。':'未能登记批次，本次未提交。请检查网络和会话存储。')
      } else setError(code==='42501'?'权限已关闭，请核对任务列表。':
        message==='conflict'?'批次内容冲突，请检查已保存的任务。':
        message==='expired'?'批次已过期，请核对任务列表。':
        '暂未确认是否已保存。请先核对回执，不会自动重发。')
    } finally { lock.current=false; setChecking(false) }
  }
  const list = useRef<HTMLDivElement>(null)
  const issues = drafts.map(draftIssue)
  const index = issues.findIndex(Boolean)
  const issue = issues[index]
  const invalid = !selected.length || !!issue || selected.length>12
  function locateIssue() {
    if (!issue) return
    const row = list.current?.querySelectorAll('fieldset')[index]
    const control = row?.querySelector<HTMLElement>('[data-field="'+issue.field+'"]')
    const panel = control?.closest('details')
    if (panel) panel.open = true
    control?.focus()
    control?.scrollIntoView?.({block:'center'})
  }
  function dismiss() {
    if (write.isPending || lock.current) return
    active.current?.abort()
    if (saved) onSaved(saved[0].dueDate)
    else close()
  }
  return <Dialog open onOpenChange={o=>{ if (!o) dismiss() }}>
    <DialogContent className="max-h-[92dvh] flex flex-col gap-2 overflow-hidden px-3 py-3 sm:max-w-xl sm:p-5 motion-reduce:animate-none [&>button]:size-11 [&>button]:top-0 [&>button]:right-0">
      <DialogHeader className="min-h-8 justify-center pl-1 pr-9"><DialogTitle className="text-left font-semibold">{saved ? '已创建 '+saved.length+' 项任务' : demo ? '待办整理示例' : analysis ? '核对待办' : 'DeepSeek 整理待办'}</DialogTitle></DialogHeader>
      <div ref={list} className="overflow-y-auto overscroll-contain min-h-0 space-y-2 text-sm px-1">
        {saved ? saved.map(t=><button key={t.id} className="block min-h-11 text-left break-all" onClick={()=>onSaved(t.dueDate)}>
          {t.status==='someday'?'将来':t.dueDate ?? '待安排'}　{t.title} ›</button>) : <>
          {demo && <p className="mb-2 bg-primary/10 p-3 rounded-xl">这是内置示例。可以改动和拆合，不会调用模型或保存任务。</p>}
          <details key={analysis?'review':'input'} className="group rounded-lg bg-muted/60 px-3" open={!analysis}>
            <summary className="flex min-h-11 list-none items-center gap-2 text-sm cursor-pointer text-primary-ink [&::-webkit-details-marker]:hidden">
              <FileText aria-hidden className="size-4 shrink-0"/>
              {analysis?'核对原文':'输入原文'}
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                {analysis?.ignored.length ? analysis.ignored.length+' 段未列入待办' : raw.length+'/3000'}
              </span>
              <ChevronDown aria-hidden className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180"/>
            </summary>
            <p className="whitespace-pre-wrap break-all pb-3 leading-relaxed">{raw}</p>
            {!!analysis?.ignored.length && <div className="border-t py-3">
              <p className="text-xs text-muted-foreground">未列入待办的片段</p>
              {analysis.ignored.map((line,i)=><p className="mt-1 break-all" key={i}>{line}</p>)}
            </div>}
          </details>
          {!analysis && <p>仅将本段文字、本地日期时间、时区与所选日期发送给 DeepSeek。不会发送已有任务。分析可能产生费用，确认创建前不会写入任务。</p>}
          {working && <p role="status">正在整理，可取消。已发出的请求可能计费。</p>}
          {analysis && <>
            {date !== today && <p role="alert">日期已变，以下仍为分析时确定的日期，请复核。</p>}
            {analysis.ordered && selected.length>1 && <p className="border-l-2 border-primary pl-3 text-sm">已按原文顺序排列，各项仍可单独完成。</p>}
            {!!unassigned.length && <p role="alert" className="break-all">请手动分配 {unassigned.map(n=>'#'+n+(attributes.includes(n)?'（属性）':'')).join(' ')}</p>}
            {!drafts.length && <p>未找到可执行事项，请返回核对原文。</p>}
            {before && !checking && !frozen && <button className="h-11 underline" onClick={()=>{setDrafts(before); setBefore(undefined)}}>撤销拆分或合并</button>}
            {drafts.map((d,i)=><DraftEditor today={today} key={d.id} draft={d} disabled={!!frozen || checking} defaultDate={initial??date}
              duplicate={existing.some(t=>t.title===d.title.trim() && t.dueDate===d.date)}
              change={patch=>change(d.id,patch)}
              merge={i>0 && d.enabled && drafts[i-1].enabled ? ()=>void merge(i) : undefined}
              split={()=>split(i)}/>)}
            {selected.length>12 && <p role="alert">一次最多创建 12 项，请取消部分勾选。</p>}
          </>}
        </>}
      </div>
      {issue && !frozen && !saved && <button type="button" onClick={locateIssue}
        className="flex min-h-11 shrink-0 items-center justify-between gap-2 rounded-lg bg-accent/50 px-3 text-left text-sm font-medium text-accent-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        {issue.field==='schedule' ? '确认第 '+(index+1)+' 项的时间' : '第 '+(index+1)+' 项 · '+issue.message}
        <ArrowUpRight aria-hidden className="size-4 shrink-0"/>
      </button>}
      {error && <p role="alert" className="max-h-[25dvh] overflow-y-auto text-sm text-destructive">{error}</p>}
      {!saved && <div className="flex shrink-0 flex-wrap gap-2 border-t pt-3">
        <Button className="h-11" variant="outline" disabled={write.isPending || checking} onClick={dismiss}>返回</Button>
        {demo ? <span className="text-sm self-center flex-1">已选 {selected.length} 项，含 {stepCount} 个子任务</span> : analysis ? <Button className="min-h-11 h-auto flex-1 whitespace-normal py-2 max-[360px]:text-xs" disabled={conflict || invalid || write.isPending || checking} onClick={()=>void save()}>
          {conflict?'返回后核对任务列表':write.isPending?'保存中…':checking?(frozen?'正在核对回执…':'正在登记批次…'):frozen?(retry?'重试原批次':'核对保存结果'):'创建 '+selected.length+' 项任务'+(stepCount?' · '+stepCount+' 步':'')}
        </Button> : <Button className="h-11 flex-1" disabled={working || raw.length>3000} onClick={()=>void request()}>{raw.length>3000?'请分段整理':working?'整理中…':attempted?'再次调用 DeepSeek':'同意并分析'}</Button>}
      </div>}
    </DialogContent>
  </Dialog>
}
