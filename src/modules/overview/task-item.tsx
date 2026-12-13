import { useState } from 'react'
import { completedSteps } from '@/lib/task-rules'
import { Subtasks } from './subtasks'
import { CalendarClock, Check, Clock, GripVertical, MoreHorizontal, Repeat, RotateCcw, Star } from 'lucide-react'
import { todayStr, type Task } from '@/lib/db/types'
import { repeatLabel } from '@/lib/repeat'
import { dueDateChip, taskCardTone } from './task-card'
import type { DragHandleProps } from '@/lib/drag-sort'
import { cn } from '@/lib/utils'

const PRIORITY_DOT: Record<Task['priority'], string> = { high: 'bg-destructive', medium: 'bg-priority', low: 'bg-muted-foreground/40' }
const PRIORITY_CN: Record<Task['priority'], string> = { high: '高', medium: '中', low: '低' }

export function TaskItem({ task, onTag, onSteps, done: doneOverride, onToggle, onOpen, drag, badge, busy }: {
  task: Task
  onTag?: (tag: string) => void
  onSteps?: (items: NonNullable<Task['checklist']>) => Promise<void>
  /** done 覆盖：repeat 任务完成当天 status 仍是 todo（同一行滚动），由调用方用 isDoneForToday 收容 */
  busy?: boolean
  done?: boolean
  /** 额外状态徽章（今天完成区用它标「本日计划 / 逾期补完 / 提前完成」） */
  badge?: string
  onToggle: () => void
  /** 打开操作面板（改期 / 延期 / 搁置 / 拆分 / 编辑 / 删除都在这一个入口后面） */
  onOpen: () => void
  drag?: { id: string; handle: DragHandleProps }
}) {
  const done = doneOverride ?? task.status === 'done'
  const [expanded, expand] = useState(false)
  const checklist = completedSteps(task, done)
  const checklistDone = checklist.filter(c => c.done).length
  const next = checklist.find(c => !c.done)
  const parked = task.status === 'someday'
  const note = task.note?.trim()
  const chip = done && task.repeat ? null : dueDateChip(task.dueDate, todayStr())
  const tone = taskCardTone(task, done)

  return (
    // data-flip-id：FLIP 布局动画锚点（src/lib/flip.ts）——同列表重排平滑，今日↔已完成跨区块连续滑移
    <div data-flip-id={task.id} data-drag-id={drag?.id}
      className={cn('group relative overflow-hidden border rounded-xl pl-3 pr-3 py-3 transition-colors hover:border-primary/50', done ? 'bg-muted/40 border-border' : cn('bg-card', tone.border))}>
      {/* 左侧状态轨（v1.32）：3px 实色轨道，完成态降透明度（褪色而不是消失） */}
      {tone.rail && <span aria-hidden data-rail className={cn('absolute inset-y-0 left-0 w-[3px] transition-opacity duration-200', tone.rail)} />}
      <div className="flex items-start gap-2.5">
        {/* 拖拽把手只在「今天」段出现，24×44 触控区（touch-action:none 与 contextmenu 拦截在 handleProps 里） */}
        {drag && (
          <button type="button" aria-label="拖动排序" {...drag.handle}
            className="shrink-0 -my-1 self-stretch flex items-center px-0.5 cursor-grab touch-none text-muted-foreground/40 hover:text-muted-foreground active:cursor-grabbing transition-colors md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100">
            <GripVertical className="size-3.5" />
          </button>
        )}
        {/* 勾选框：44×44 触控区靠 padding 撑开（视觉仍是 18px 方块，手指按得准） */}
        {!parked && <button disabled={busy} onClick={onToggle} aria-label={done ? '撤销完成' : '完成'} title={done ? '撤销完成' : '标记完成'}
          className="group/check -my-3 -mx-2 shrink-0 size-11 py-3 disabled:opacity-40 flex items-start justify-center">
          <span className={cn('size-[18px] mt-0.5 rounded-md border-[1.5px] flex items-center justify-center transition-all active:scale-90',
            done ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/40 hover:border-primary')}>
            {done && (
              // 完成态：常态对勾，悬停变 ↺（Todoist/Things 式撤销暗示）
              <>
                <Check className="size-3 group-hover/check:hidden" strokeWidth={3} />
                <RotateCcw className="hidden size-3 group-hover/check:block" strokeWidth={2.5} />
              </>
            )}
          </span>
        </button>}
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2">
            {/* 焦点：金黄色实心星（纯展示，切换在操作面板里） */}
            {task.focus && !done && <Star className="size-3.5 shrink-0 mt-[3px] text-amber-500 fill-amber-400" strokeWidth={1.7} aria-label="焦点" />}
            <span className={cn('size-2 rounded-full shrink-0 mt-[6px]', PRIORITY_DOT[task.priority])} title={'优先级 ' + PRIORITY_CN[task.priority]} />
            <button disabled={busy} onClick={onOpen} className="flex-1 min-w-0 text-left">
              <span className={cn('block text-[15px] font-medium leading-snug break-words transition-all duration-300', done && 'line-through text-muted-foreground')}>{task.title}</span>
            </button>
          </div>
          {!!checklist.length && onSteps && <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}
            className="flex w-full min-h-11 items-center gap-2 text-left text-xs text-foreground/85 hover:underline">
            <span className="shrink-0 tabular-nums font-medium">{done && task.repeat ? '本次已完成' : '子任务'} {checklistDone}/{checklist.length}
              <span aria-hidden className="block mt-1 h-1 bg-primary/15 rounded-full"><span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{width: checklistDone/checklist.length*100+'%'}}/></span>
            </span>
            <span className="line-clamp-2 break-all">{expanded ? '收起' : next ? '下一步 · ' + next.text : '查看步骤'}</span>
          </button>}
          {/* v1.25 备注：line-clamp-2 防列表爆炸，全文进操作面板看 */}
          {note && (
            <p title={note} className="mt-1 pl-4 text-xs leading-relaxed text-muted-foreground line-clamp-2 whitespace-pre-wrap break-words">{note}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-foreground/80">
              {chip && <span className={cn('flex items-center gap-0.5', chip.overdue && 'text-destructive font-medium')}><CalendarClock className="size-3" />{chip.label}</span>}
              {!(done && task.repeat) && task.dueTime && <span className="flex items-center gap-0.5"><Clock className="size-3" />{task.dueTime}</span>}
              {task.repeat && <span className="flex items-center gap-0.5"><Repeat className="size-3" />{repeatLabel(task.repeat, task.dueDate)}</span>}
              <span>{PRIORITY_CN[task.priority]}优先级</span>
              {task.status === 'doing' && !done && <span className="bg-primary/12 text-primary-ink rounded-full px-2 py-0.5">进行中</span>}
              {task.status === 'someday' && <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5">将来</span>}
              {badge && <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5">{badge}</span>}
              {task.tags.map(tag => <button key={tag} type="button" onClick={() => onTag?.(tag)} className="rounded-md bg-primary/10 text-primary-ink hover:underline break-all min-h-7 px-1.5">#{tag}</button>)}
              {done && task.completedAt && <span>完成于 {new Date(task.completedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>}
          </div>
        </div>
        {/* 唯一的操作入口：右侧控件簇从 96px 收到 44px，标题可用宽度 +12% */}
        <button disabled={busy} onClick={onOpen} aria-label="更多操作" title="更多操作"
          className="-m-2.5 size-11 grid place-items-center shrink-0 self-center text-foreground/60 hover:text-foreground transition-colors">
          <MoreHorizontal className="size-4" />
        </button>
      </div>
      {expanded && onSteps && <div className="mt-2"><Subtasks inline items={checklist} busy={busy} completed={done} parked={parked} onChange={onSteps}/></div>}
    </div>
  )
}
