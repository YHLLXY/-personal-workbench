import { CalendarDays, ChevronDown, Star } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { Draft } from './task-analysis'

const priorityNames = { high:'高优先级', medium:'中优先级', low:'低优先级' }
const control = 'min-h-11 min-w-0 rounded-lg border border-input bg-card px-2 text-base sm:text-sm'
const action = 'min-h-11 text-primary-ink font-medium hover:underline'

export function DraftEditor({draft:d, disabled, duplicate, defaultDate, change, merge, split}:{
  draft:Draft
  disabled:boolean
  duplicate:boolean
  defaultDate:string
  change:(patch:Partial<Draft>)=>void
  merge?:()=>void
  split:()=>void
}) {
  const stepCount = d.steps.split('\n').filter(s=>s.trim()).length
  const schedule = d.uncertain ? '时间待确认' : d.someday ? '将来' : d.date ?? '待安排'
  return <fieldset disabled={disabled} className="min-w-0 border-t py-1">
    <div className="flex items-center">
      <label className="grid size-11 shrink-0 place-items-center cursor-pointer">
        <input type="checkbox" className="size-5 accent-primary-ink" checked={d.enabled} aria-label="创建此项" onChange={()=>change({enabled:!d.enabled})}/>
      </label>
      <Input aria-label="候选任务" className="h-11 border-transparent px-1 font-medium hover:border-input dark:bg-transparent"
        value={d.title} onChange={e=>change({title:e.target.value})}/>
      <button className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted aria-pressed:text-accent-foreground"
        aria-label="焦点" aria-pressed={d.focus} title={d.focus?'取消焦点':'设为焦点'} onClick={()=>change({focus:!d.focus,suggest:false})}>
        <Star className={d.focus?'size-5 fill-accent':'size-5'}/>
      </button>
    </div>
    {duplicate && <p className="pl-3 text-xs">同日已有同名任务，保留勾选将再次创建。</p>}
    {d.enabled && !d.title.trim() && <p className="pl-3 text-xs">请填写标题，或取消勾选。</p>}
    <details className="group" open={d.uncertain || undefined}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-xs text-muted-foreground hover:bg-muted rounded-lg [&::-webkit-details-marker]:hidden">
        <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
          <span className="inline-flex items-center gap-1.5 text-primary-ink tabular-nums font-medium">
            <CalendarDays className="size-3.5"/>{schedule}{d.date && d.time?' '+d.time:''}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={'size-1.5 rounded-full '+(d.priority==='high'?'bg-destructive':d.priority==='medium'?'bg-priority':'bg-primary')}/>
            {priorityNames[d.priority]}
          </span>
          {stepCount>0 && <span>{stepCount} 步</span>}
          {d.suggest && !d.focus && <span>建议焦点</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180"/>
        <span className="sr-only">调整安排和步骤</span>
      </summary>
      <div className="subtask-list space-y-3 rounded-lg bg-muted/60 p-3">
        <div className="flex flex-wrap gap-2">
          <select className={control+' flex-1'} aria-label="安排方式" value={d.uncertain?'check':d.someday?'later':d.date?'date':'none'}
            onChange={e=>{ const v=e.target.value; change({someday:v==='later',date:v==='date'?defaultDate:null,time:null,uncertain:false,inherited:false}) }}>
            {d.uncertain && <option value="check">时间待确认</option>}
            <option value="date">{d.inherited?'沿用选日':'指定日期'}</option><option value="none">不排期</option><option value="later">将来</option>
          </select>
          <select className={control+' flex-1'} aria-label="优先级" value={d.priority} onChange={e=>change({priority:e.target.value as Draft['priority']})}>
            {Object.entries(priorityNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {d.date && <div className="flex flex-wrap gap-2">
          <Input type="date" className="h-11 flex-[2_1_155px] bg-card" aria-label="日期" value={d.date} onChange={e=>change({date:e.target.value||null,time:e.target.value?d.time:null,inherited:false})}/>
          <Input type="time" className="h-11 flex-[1_1_120px] bg-card" aria-label="时间" value={d.time??''} onChange={e=>change({time:e.target.value||null})}/>
        </div>}
        <label className="block text-xs">标签
          <Input className="mt-1 h-11 bg-card" placeholder="用逗号分隔" value={d.tags} onChange={e=>change({tags:e.target.value})}/>
        </label>
        <label className="block text-xs">子任务
          <Textarea className="mt-1 bg-card" placeholder="每行一个步骤" rows={2} value={d.steps} onChange={e=>change({steps:e.target.value})}/>
        </label>
        <p className="text-xs text-muted-foreground break-all leading-relaxed">原文　{d.evidence}</p>
        {(merge || stepCount>0) && <div className="flex flex-wrap gap-x-4 text-xs">
          {merge && <button className={action} onClick={merge}>收为上一项的子任务</button>}
          {stepCount>0 && <button className={action} onClick={split}>步骤拆为独立任务</button>}
        </div>}
      </div>
    </details>
  </fieldset>
}
