import { useEffect, useState } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Check, RotateCcw, Star, Trash2 } from 'lucide-react'
import { addDays, nextMonday, repeatLabel } from '@/lib/repeat'
import { Subtasks } from './subtasks'
import { completedSteps } from '@/lib/task-rules'
import { todayStr, type ChecklistItem, type Task } from '@/lib/db/types'
import { dueDateChip } from './task-card'
import { cn } from '@/lib/utils'

/**
 * 任务操作面板（v1.35，委托书 5.3）。
 *
 * 卡片上只剩 3 个可点区之后，改期/延期/搁置/清单/编辑/删除全部落在这一块底部面板上。
 * 为什么是底部面板而不是下拉菜单：下拉菜单在手机上有两个已知问题——触控目标 28px（低于 44px 标准），
 * 且自选日期的原生 date 输入被挤在菜单里只有 28px 高。底部面板天然贴住安全区，主操作区高度 44px。
 */
export function TaskActionsSheet({ task, done, open, onOpenChange, onComplete, onReopen, onReschedule, onDefer, onShelve, onEdit, onDelete, onChecklist, onToggleDoing, onToggleFocus, onSkipOnce }: {
  task: Task | null
  /** 这一天是否已完成（repeat 任务完成当天 status 仍是 todo，不能只看 status） */
  done: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onComplete: () => void
  onReopen: () => void
  onReschedule: (date: string) => void
  /** 延期：不排期，进「以后 · 待安排」 */
  onDefer: () => void
  /** 搁置：进「以后 · 将来」 */
  onShelve: () => void
  onEdit: () => void
  onDelete: () => void
  /** 清单写入必须是 async：成功后才清草稿，失败保留草稿可重试 */
  onChecklist?: (items: ChecklistItem[]) => Promise<void>
  /** 「进行中」开关（v1.31 胶囊的出口，卡片瘦身后挪到这里） */
  onSkipOnce?: () => void
  onToggleDoing?: () => void
  /** 焦点是全局星标，不再绑定日期 */
  onToggleFocus?: () => void
}) {
  const today = todayStr()
  const [customDate, setCustomDate] = useState('')
  useEffect(() => { if (open) setCustomDate('') }, [open, task?.id])

  const parked = task?.status === 'someday'
  const checklist = task ? completedSteps(task, done) : []
  const chip = task && !(task.repeat && done) ? dueDateChip(task.dueDate, today) : null
  const meta = [
    chip?.label,
    task?.repeat && done ? '本次已完成' : task?.dueTime,
    task?.repeat ? repeatLabel(task.repeat, task.dueDate) : null,
    task?.tags.length ? task.tags.join(' / ') : null,
    task?.status === 'doing' ? '进行中' : null,
    done ? '已完成' : null,
  ].filter(Boolean).join(' · ')

  /** 每个动作做完就收起面板：用户在上面已经看到结果了，留着面板只会挡住下面那条 */
  function run(action: () => void) {
    action()
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto sm:max-w-xl rounded-t-2xl max-h-[85dvh] gap-0 pb-[env(safe-area-inset-bottom)]">
        <SheetHeader className="pb-2">
          <SheetTitle className="break-words leading-snug">{task?.title ?? ''}</SheetTitle>
          {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 space-y-4">
          {task?.note && <p className="whitespace-pre-wrap break-words text-sm text-foreground/80">{task.note}</p>}
          {/* 主操作 */}
          <div className="flex gap-2">
            {parked ? (
              <Button className="h-11 flex-1" onClick={() => run(() => onReschedule(today))}>取回到今天</Button>
            ) : done ? (
              <Button variant="outline" className="h-11 flex-1" onClick={() => run(onReopen)}>
                <RotateCcw className="size-4 mr-1" />撤销完成
              </Button>
            ) : (
              <Button className="h-11 flex-1" onClick={() => run(onComplete)}>
                <Check className="size-4 mr-1" />完成
              </Button>
            )}
            {!(done && task?.repeat) && <Button variant="outline" className="h-11 flex-1" onClick={() => run(onEdit)}>编辑</Button>}
          </div>

          {onChecklist && task && (!done || checklist.length > 0) && <Subtasks key={task.id} items={checklist}
            parked={parked} completed={done} onChange={onChecklist}/>}

          {/* 改期：今天/明天/后天/下周一 四个固定档 + 自选（原生 date，44px 高） */}
          {!done && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground mb-1.5">{parked ? '取回并安排日期' : '改期'}</h3>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { label: '今天', date: today },
                  { label: '明天', date: addDays(today, 1) },
                  { label: '后天', date: addDays(today, 2) },
                  { label: '下周一', date: nextMonday(today) },
                ].map(o => (
                  <button key={o.label} type="button" onClick={() => run(() => onReschedule(o.date))}
                    disabled={task?.dueDate === o.date} aria-pressed={task?.dueDate === o.date}
                    className={cn('h-11 rounded-lg border text-xs transition-colors',
                      task?.dueDate === o.date ? 'border-primary bg-primary/10 text-primary font-medium' : 'border-border text-muted-foreground hover:text-foreground')}>
                    {o.label}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <input type="date" value={customDate} min={today} onChange={e => setCustomDate(e.target.value)} aria-label="自选日期"
                  className="h-11 flex-1 min-w-0 rounded-lg border border-border bg-transparent px-2 text-xs" />
                <Button className="h-11 shrink-0" disabled={!customDate || customDate < today || task?.dueDate === customDate}
                  onClick={() => run(() => onReschedule(customDate))}>改到这天</Button>
              </div>
              {customDate && customDate < today && <p className="mt-1 text-[10px] text-destructive">已过期，改到今天？</p>}
            </section>
          )}

          {!done && (onToggleDoing || onToggleFocus) && (
            <section className="grid grid-cols-2 gap-1.5">
              {!parked && onToggleDoing && (
                <button type="button" onClick={() => run(onToggleDoing)}
                  className="flex items-center justify-center h-11 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground transition-colors">
                  {task?.status === 'doing' ? '暂停推进' : '开始推进'}
                </button>
              )}
              {onToggleFocus && (
                <button type="button" onClick={() => run(onToggleFocus)}
                  className={cn('flex items-center justify-center gap-1 h-11 rounded-lg border text-xs transition-colors',
                    task?.focus ? 'border-amber-400/70 bg-amber-400/10 text-amber-700 dark:text-amber-300' : 'border-border text-muted-foreground hover:text-foreground')}>
                  <Star className={cn('size-3.5', task?.focus && 'fill-current')} strokeWidth={1.7} />
                  {task?.focus ? '取消焦点' : '设为焦点'}
                </button>
              )}
            </section>
          )}

          {/* 以后再办 / 收进将来：两条"先不排期"的出路，语义不同（委托书决策 2） */}
          {!parked && !done && (
            <section className="grid grid-cols-2 gap-1.5">
              <Button variant="outline" className="h-11 text-xs" onClick={() => run(onDefer)}>以后再办</Button>
              <Button variant="outline" className="h-11 text-xs" onClick={() => run(onShelve)}>收进将来</Button>
            </section>
          )}

          {!parked && !done && onSkipOnce && (
            <Button variant="outline" className="h-11 w-full" onClick={() => run(onSkipOnce)}>跳过本次重复</Button>
          )}

          {/* 删除：红色文字 + 二次确认 + 6 秒撤销（面板这一下只是"提出请求"） */}
          <button type="button" onClick={() => run(onDelete)}
            className="flex w-full items-center justify-center gap-1 h-11 rounded-lg border border-destructive/30 text-xs text-destructive hover:bg-destructive/10 transition-colors">
            <Trash2 className="size-3.5" />删除这条任务
          </button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
