import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronDown, Plus, X } from 'lucide-react'
import { genId, type ChecklistItem } from '@/lib/db/types'
import { cn } from '@/lib/utils'
import { allChecked } from '@/lib/task-rules'
import { useConfirm } from '@/components/confirm-context'

type Props = {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => Promise<boolean | void> | void
  parked?: boolean
  busy?: boolean
  completed?: boolean
  draft?: boolean
  inline?: boolean
  onRenaming?: (active:boolean) => void
  onTyping?: (value: string) => void
}
export function Subtasks({ items, onChange, busy, parked, completed, draft, inline, onTyping, onRenaming }: Props) {
  const [expanded, expand] = useState(inline || items.length > 0)
  const [value, setValue] = useState('')
  const [rename, setName] = useState<{ id: string; text: string }>()
  function setRename(next?: {id:string;text:string}) {
    setName(next)
    onRenaming?.(!!next)
  }
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const lock = useRef(false)
  const confirm = useConfirm()
  const count = items.filter(x => x.done).length
  function type(text: string) { setValue(text); onTyping?.(text) }
  async function save(next: ChecklistItem[], after?: () => void) {
    if (busy || lock.current) return
    lock.current = true
    setSaving(true)
    setError('')
    try {
      if (!parked && !completed && next.length < items.length && !allChecked(items) && allChecked(next) &&
        !await confirm({ title: '删除后将完成整个任务', description: draft ? '保存表单后生效。' : '剩下的子任务均已完成。', confirmLabel: '确认删除' })) return
      if (await onChange(next) !== false) after?.()
    } catch { setError('清单保存失败，请重试') }
    finally { lock.current = false; setSaving(false) }
  }
  function add(raw: string) {
    const more = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(text => ({ id: genId(), text, done: false }))
    if (more.length) void save([...items, ...more], () => { type(''); requestAnimationFrame(() => field.current?.focus()) })
  }
  function move(i: number, delta: number) {
    const copy = items.slice()
    copy.splice(i + delta, 0, ...copy.splice(i, 1))
    void save(copy)
  }
  function commitName() {
    if (!rename?.text.trim()) return
    void save(items.map(x => x.id === rename.id ? { ...x, text: rename.text.trim() } : x), () => setRename(undefined))
  }
  const readOnly = completed && !draft
  return <fieldset className="min-w-0 text-sm" disabled={busy || saving}>
    {!inline && <button type="button" onClick={() => { expand(!expanded); if (!expanded) requestAnimationFrame(() => field.current?.focus()) }}
      aria-expanded={expanded} disabled={!!rename} className="flex w-full items-center gap-2 min-h-11 text-left text-foreground/90">
      <Plus className="size-4 text-primary"/>{items.length ? '子任务 ' + count + '/' + items.length : '添加子任务'}
      <ChevronDown className={cn('size-4 ml-auto transition-transform', expanded && 'rotate-180')}/>
    </button>}
    {expanded && <div className="subtask-list rounded-xl bg-muted/50 px-2">
      {parked && <p className="text-xs py-2">从将来取回后可勾选</p>}
      {items.map((item, i) => <div key={item.id} className="flex items-center border-b last:border-0 min-h-11 flex-wrap">
        <button type="button" aria-label={item.done ? '取消勾选' : '勾选'} aria-pressed={item.done} title={item.text}
          disabled={parked || !!rename || (readOnly && !item.done)} onClick={() => void save(items.map(x => x.id === item.id ? { ...x, done: !x.done } : x))}
          className="grid size-11 -ml-1 place-items-center disabled:opacity-50">
          <span className={cn('grid place-items-center size-4 rounded-[5px] border border-foreground/50 transition-colors', item.done && 'bg-primary border-primary text-primary-foreground')}>
            {item.done && <Check className="size-3" strokeWidth={3}/>}
          </span>
        </button>
        {rename?.id === item.id ? <>
          <input autoFocus className="flex-1 min-w-0 rounded bg-card px-2 h-10 text-base" aria-label="修改子任务" value={rename.text}
            onChange={e => setRename({ id: item.id, text: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); if (!e.nativeEvent.isComposing && e.keyCode !== 229) commitName() }
              if (e.key === 'Escape') { e.stopPropagation(); setRename(undefined) }
            }}/>
          <div className="w-full flex justify-end items-center gap-1 text-xs">
            <button type="button" className="size-11 grid place-items-center disabled:opacity-30" aria-label="上移" disabled={!i} onClick={() => move(i,-1)}><ArrowUp className="size-4"/></button>
            <button type="button" className="size-11 grid place-items-center disabled:opacity-30" aria-label="下移" disabled={i === items.length-1} onClick={() => move(i,1)}><ArrowDown className="size-4"/></button>
            <button type="button" className="h-11 px-2" onClick={() => setRename(undefined)}>取消</button>
            <button type="button" className="h-11 px-2 font-medium" onClick={commitName}>确定</button>
          </div>
        </> : <>
          <button type="button" disabled={readOnly || !!rename} title="改名或调整顺序" className={cn('flex-1 min-w-0 min-h-11 text-left break-all',item.done && 'line-through text-foreground/65')} onClick={() => setRename(item)}>{item.text}</button>
          {!readOnly && <button type="button" disabled={!!rename} onClick={() => void save(items.filter(x => x.id !== item.id))} aria-label="删除条目" className="size-11 grid place-items-center text-foreground/65 hover:text-destructive"><X className="size-4"/></button>}
        </>}
      </div>)}
      {!readOnly && <div className="flex gap-1 items-center">
        <input ref={field} value={value} disabled={!!rename} onChange={e => type(e.target.value)} aria-label="新增子任务" placeholder="加一条子步骤…"
          onPaste={e => {
            const text = e.clipboardData.getData('text')
            if (text.includes('\n')) { e.preventDefault(); type(value + text); add(value + text) }
          }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!e.nativeEvent.isComposing && e.keyCode !== 229) add(value) } }}
          className="min-w-0 flex-1 px-2 h-11 bg-transparent text-base sm:text-sm" />
        <button type="button" disabled={!value.trim() || !!rename} className="h-11 px-2 text-sm disabled:opacity-50" onClick={() => add(value)}>{draft ? '加一步' : '添加'}</button>
      </div>}
      {error && <p role="alert" className="pb-2 text-xs text-destructive">{error}</p>}
    </div>}
  </fieldset>
}

export function ReopenChoice({ items, onSelect }: { items: ChecklistItem[]; onSelect: (ids: string[]) => void }) {
  const [ids, setIds] = useState([items.at(-1)!.id])
  function choose(next: string[]) { setIds(next); onSelect(next) }
  return <div className="max-h-[50dvh] overflow-y-auto text-sm">
    <button type="button" className="h-11 font-medium" onClick={() => choose(items.map(x => x.id))}>重开全部</button>
    {items.map(item => <label className="flex gap-2 items-center min-h-11 break-all" key={item.id}>
      <input type="checkbox" checked={ids.includes(item.id)} onChange={e => choose(e.target.checked ? [...ids,item.id] : ids.filter(id => id !== item.id))}/>{item.text}
    </label>)}
  </div>
}
