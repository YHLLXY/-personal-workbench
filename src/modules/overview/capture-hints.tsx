import { Star, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { dayLabel } from '@/lib/day-plan'
import type { useCapture } from './use-capture'

export function CaptureHints({ state: s, today, someday, disabled }: {
  state: ReturnType<typeof useCapture>; today: string; someday?: boolean; disabled?: boolean
}) {
  if (!s.raw) return null
  const task = s.task
  const date = someday ? '将来' : task.dueDate ? dayLabel(task.dueDate, today) : '待安排'
  const priorities = s.props.filter(x => x !== '焦点')
  return <fieldset disabled={disabled} className="min-w-0 space-y-1 text-xs text-foreground/85">
    {s.options.length > 0 && <div id={s.id} role="listbox" aria-label="井号候选" className="flex flex-wrap gap-1 py-1">
      {s.options.map(({ name, label }, index) => <button type="button" role="option" key={label+name}
        id={s.id + index} aria-selected={index === s.active} onMouseDown={e => e.preventDefault()}
        onClick={() => s.choose(index)}
        className={cn('rounded-lg border px-2 min-h-9 break-all hover:bg-muted', index === s.active && 'border-primary bg-primary/15')}>
        {label} · {name}
      </button>)}
    </div>}
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1" aria-live="polite">
      <span className="break-all">{[date, !someday && task.dueTime, task.tags?.[0] && '#' + task.tags[0]].filter(Boolean).join(' · ')}</span>
      {task.tags?.map((name,i) => <button key={name} type="button" aria-label={'移除'+name} onClick={()=>s.remove(name)}
        className="min-h-9 inline-flex items-center break-all gap-1 hover:underline">
        {i > 0 && '#' + name}<X className="size-3.5 shrink-0"/>
      </button>)}
      {s.props.map(name => <span key={name} className="inline-flex items-center rounded-lg bg-primary/10 overflow-hidden">
        <button type="button" aria-label={name+'作为标签'} title={name+'作为标签'} onClick={()=>s.asTag(name)}
          className="inline-flex items-center min-h-9 gap-1 pl-2 hover:underline">
          {name==='焦点' ? <><Star className="size-3.5 fill-amber-400 text-amber-500"/>焦点</> :
            name===priorities.at(-1) && task.priority ? ({high:'高',medium:'中',low:'低'}[task.priority]+'优先级') : <s>{name}</s>}
        </button>
        <button type="button" className="min-h-9 px-2" aria-label={'移除'+name} onClick={()=>s.remove(name)}><X className="size-3.5"/></button>
      </span>)}
    </div>
    {priorities.length>1 && <p>多次指定优先级，按最后一项保存</p>}
    {!task.title && <p role="status">{s.ambiguous ? '标签后加空格，再输入任务名称' : '请补充任务名称'}</p>}
    {(s.literal || task.title !== s.raw.trim() || !task.title) && <div className="flex gap-1 items-center justify-between">
      {s.props.length > 0 && <span className="text-foreground/75">点属性可改为同名标签</span>}
      <button type="button" className="ml-auto min-h-8 shrink-0 underline underline-offset-4" onClick={s.toggle}>
        {s.literal ? '识别日期和标签' : '按原文保存'}
      </button>
    </div>}
  </fieldset>
}
