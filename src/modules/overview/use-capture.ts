import { useId, useState, type KeyboardEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Task } from '@/lib/db/types'
import { attributes, markers, parseQuickTask } from './task-planning'

export function useCapture(today: string, initial: string | null, seed = '', plain = false) {
  const qc = useQueryClient()
  const id = useId()
  const [raw, setRaw] = useState(seed)
  const [literal, setLiteral] = useState(plain)
  const [asTags, setTags] = useState<string[]>([])
  const [active, select] = useState(-1)
  const [cursor, setCursor] = useState(-1)
  const parts = literal || plain ? [] : markers(raw)
  const token = parts.find(p => p.start < cursor && p.end >= cursor)
  const task = parseQuickTask(raw, today, initial, literal || plain, asTags)
  const known = qc.getQueryData<Task[]>(['tasks'])?.flatMap(t => t.tags) ?? []
  const options = !token || attributes.includes(token.name) ? [] : [
    ...attributes.filter(x => x.startsWith(token.name)).map(name => ({ name, label: '属性' })),
    ...[...new Set(known)].filter(x => x.startsWith(token.name)).slice(0, 4).map(name => ({ name, label: '已有标签' })),
    ...(token.name && !known.includes(token.name) ? [{ name: token.name, label: '创建标签' }] : []),
  ]
  function change(value: string, pos = value.length) {
    setRaw(value)
    setCursor(pos)
    select(-1)
    if (!value) { setLiteral(false); setTags([]) }
  }
  function choose(index: number) {
    const item = options[index]
    if (!token || !item) return
    setTags(prev => item.label === '属性' ? prev.filter(n => n !== item.name) : [...prev, item.name])
    change(raw.slice(0, token.start) + '#' + item.name + ' ' + raw.slice(token.end).trimStart(), -1)
  }
  function remove(name: string) {
    let value = raw
    for (const part of parts.slice().reverse()) {
      if (part.name === name) value = value.slice(0, part.start) + value.slice(part.end)
    }
    change(value.trim(), -1)
  }
  function keyDown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      if (e.key === 'Enter') e.preventDefault()
      return true
    }
    if (!options.length) return false
    if (e.key === 'Escape') { setCursor(-1); e.stopPropagation() }
    else if (e.key === 'ArrowDown') select((active + 1) % options.length)
    else if (e.key === 'ArrowUp') select(active <= 0 ? options.length - 1 : active - 1)
    else if (e.key === 'Enter' && options[active]) choose(active)
    else return false
    e.preventDefault()
    return true
  }
  return { id, raw, task, asTags, literal, change, options, active, choose, remove, keyDown,
    ambiguous: parts[0]?.start === 0 && !/\s/.test(raw),
    props: [...new Set(parts.map(p => p.name).filter(n => !asTags.includes(n) && attributes.includes(n)))],
    asTag: (name: string) => { setTags([...asTags, name]); setCursor(-1) },
    toggle: () => { setLiteral(!literal); setCursor(-1) },
    field: {
      value: raw,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(e.target.value, e.target.selectionStart ?? -1),
      onKeyDown: keyDown,
      // 失焦时保持布局，避免指针落下和抬起之间的按钮位移。
      'aria-controls': options.length ? id : undefined,
      'aria-activedescendant': options[active] ? id + active : undefined,
    },
  }
}
