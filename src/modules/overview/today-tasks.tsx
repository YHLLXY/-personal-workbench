import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTasks, todayTasks, todayDone, recentOverdue, oldOverdue, filterTasks } from './api'
import { useTaskActions } from './use-task-actions'
import { usePlanItems, usePlanMaterialize } from './day-plan-api'
import { TaskItem } from './task-item'
import { TaskDialog } from './task-dialog'
import { EveningWrapUp } from './evening-wrap-up'
import { TaskActionsSheet } from './task-actions-sheet'
import { useConfirm } from '@/components/confirm-context'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ChevronDown, ListFilter, Plus, Search, Star, X, CirclePlay } from 'lucide-react'
import { QuickTask, WeekPicker } from './task-planner'
import { nextWeek } from './task-planning'
import { localDateOfISO, todayStr, type PlanItem } from '@/lib/db/types'
import { isDoneForToday } from '@/lib/task-rules'
import { addDays } from '@/lib/repeat'
import { dayLabel, statsForDate } from '@/lib/day-plan'
import { midpointSort, useDragSort } from '@/lib/drag-sort'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/empty-state'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { flipIn } from '@/lib/flip'
import type { Task } from '@/lib/db/types'

/** 三段视图（v1.35，委托书 2.1 / 4.1）：今天 / 明天 / 以后。
 *  为什么要有"明天"这一段：v1.34 的今日待办只渲染今天与逾期，**改期到明天的任务当场消失**，
 *  用户只能靠记忆确认"我刚才改到哪天了"（改期后的核对成本 = ∞，见委托书 5.2）。 */
type DayTab = 'today' | 'tomorrow' | 'later'
const TABS: Array<{ key: DayTab; label: string; hint: string }> = [
  { key: 'today', label: '今天', hint: '今天到期 / 逾期 / 今天完成' },
  { key: 'tomorrow', label: '明天及近期', hint: '明天到期，以及未来 7 天' },
  { key: 'later', label: '以后', hint: '更远的日期 / 待安排 / 将来' },
]

/** 今天完成区里区分「本日计划 / 逾期补完 / 提前完成」：优先用计划行的原计划日，重复任务滚到下一期也不会误判 */
function doneKindLabel(t: Task, items: PlanItem[] | undefined, today: string): string {
  const item = items?.find(i => i.taskId === t.id && i.doneAt !== null && localDateOfISO(i.doneAt) === today)
  const plannedDate = item?.planDate ?? t.dueDate
  if (!plannedDate) return '本日计划'
  if (plannedDate < today) return '逾期补完'
  if (plannedDate > today) return '提前完成'
  return '本日计划'
}

/** 按到期日分组（升序），给"明天 / 以后"段的日期小结用 */
function groupByDate(list: Task[]): Array<[string, Task[]]> {
  const map = new Map<string, Task[]>()
  for (const t of list) {
    const key = t.dueDate ?? ''
    const arr = map.get(key) ?? []
    arr.push(t)
    map.set(key, arr)
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

export default function TodayTasks() {
  const { data: tasks, isLoading, isError } = useTasks()
  // 完成 / 撤销 / 批量完成 / 改期 都走唯一入口（v1.35）：规则在 lib/task-rules，回执与落库在 hook 里
  const { pending, editSteps, save, toggle, reopen, completeMany, postponeMany, skipOnce, reschedule, removeTask, defer, shelve, toggleDoing } = useTaskActions()
  const confirm = useConfirm()
  const [params, setParams] = useSearchParams()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [wrapOpen, setWrapOpen] = useState(false) // 收尾 Sheet（结束今天）：晚间批量处理未完成项
  const [activeId, setActiveId] = useState<string | null>(null) // 只存 ID：操作面板永远读最新任务，避免拿旧快照回写
  const [editing, setEditing] = useState<Task | null>(null)
  const [tag, setTag] = useState<string | null>(null) // 当前标签筛选，null=全部
  const [query, setQuery] = useState('') // 标题关键词
  const [doneOpen, setDoneOpen] = useState(true) // 已完成分区默认展开：刚勾完就能看到划线，误触可立刻撤销
  const [searchOpen, setSearchOpen] = useState(false)
  const today = todayStr()
  const tomorrow = addDays(today, 1)
  const weekEnd = addDays(today, 7)
  // /tasks?day=tomorrow 深链（复盘「去待办查看」用）：落在对应分段，非法值回落到今天
  const rawDay = params.get('day')
  const tab: DayTab = rawDay === 'tomorrow' || rawDay === 'later' ? rawDay : 'today'
  const setTab = (next: DayTab) => setParams(next === 'today' ? {} : { day: next }, { replace: true })
  // 跨日期筛选（焦点 / 进行中）：与页签互斥，进入筛选时保留当前 day 以便一键退回
  const rawFilter = params.get('filter')
  const filter: 'focus' | 'doing' | null = rawFilter === 'focus' || rawFilter === 'doing' ? rawFilter : null
  const setFilter = (next: 'focus' | 'doing' | null) => setParams(prev => {
    const p = new URLSearchParams(prev)
    if (next) p.set('filter', next)
    else p.delete('filter')
    return p
  }, { replace: true })
  const days = nextWeek(tasks ?? [], today)
  const selected = tab === 'tomorrow' && !filter ? days.find(d => d.date === params.get('date'))?.date : undefined
  const initialDate = filter ? today : tab === 'later' ? null : tab === 'tomorrow' ? selected ?? tomorrow : today
  const selectDay = (date?: string) => {
    setParams(date ? { day: 'tomorrow', date } : { day: 'tomorrow' }, { replace: true })
  }
  const showCreated = (date: string | null) => {
    setQuery('')
    setTag(null)
    if (!date || date > weekEnd) setTab('later')
    else if (date <= today) setTab('today')
    else selectDay(date)
  }
  // 计划快照（v1.35）：进入今日页把「今天该有计划项但还没有」的任务补成行，复盘才有当天分母
  const { data: planItems, isError: planError } = usePlanItems()
  usePlanMaterialize(tasks, planItems, today)
  const planStats = planItems ? statsForDate(planItems, today) : null
  const active = (tasks ?? []).find(t => t.id === activeId) ?? null
  // 任务被删除（本机或另一台设备）时，操作面板必须自己收起，不能继续对幽灵任务发写入
  useEffect(() => {
    if (activeId && tasks && !tasks.some(t => t.id === activeId)) setActiveId(null)
  }, [activeId, tasks])
  const rootRef = useRef<HTMLDivElement>(null)

  // FLIP 布局动画：每次提交后、绘制前对比各任务上一帧位置，位移即从旧位置滑到新位置
  // （补加星标平滑滑顶；完成/撤销时在今日↔已完成两区间连续滑移而非瞬移闪没，2026-08 反馈）
  useLayoutEffect(() => { flipIn(rootRef.current) })

  // v1.24 F：repeat「跳过一次」只推 dueDate 不记完成（"跳过不补"会推进到首个 ≥ today 的槽位）
  // 逾期区一键顺延（既有「清理历史待办」同款：confirm + toast 撤销）
  const postponeAllRecent = async (list: Task[]) => {
    if (list.length === 0) return
    if (!(await confirm({ title: '顺延 ' + list.length + ' 项逾期任务？', description: '到期日改成今天，任务回到「今日」段。', confirmLabel: '顺延' }))) return
    postponeMany(list)
  }

  // 先按标签/关键词过滤；someday 单独分流，避免同任务重复出现
  function pickTag(value: string) { setSearchOpen(true); setQuery(''); setTag(value) }
  const filtered = filterTasks(tasks ?? [], { tag, query })
  const pool = filtered.filter(t => t.status !== 'someday')
  const someday = filtered.filter(t => t.status === 'someday')
  // 今天的未完成列表只收 dueDate=今天；逾期、焦点、进行中都不再混入（焦点/进行中只做筛选）
  const allToday = todayTasks(tasks ?? [], today)
  const todayList = todayTasks(pool, today)
  const doneToday = todayDone(pool, today)
  const recent = recentOverdue(pool, today)
  const old = oldOverdue(pool, today)
  const overdue = [...recent, ...old]
  const overdueCount = recentOverdue(tasks ?? [], today).length + oldOverdue(tasks ?? [], today).length
  // 「明天 / 以后」段：未完成且有日期（或待安排/将来）。isDoneForToday 的任务已经在「今天完成」区，不重复出现
  const upcoming = pool.filter(t => t.status !== 'done' && !isDoneForToday(t, today) && t.dueDate !== null && t.dueDate > today)
  const tomorrowList = upcoming.filter(t => t.dueDate === tomorrow && (!selected || selected === tomorrow))
  const nearList = upcoming.filter(t => t.dueDate! > tomorrow && t.dueDate! <= weekEnd && (!selected || t.dueDate === selected))
  const farList = upcoming.filter(t => t.dueDate! > weekEnd)
  // 待安排：无日期的 todo 与 doing（doing 清空日期后就落在这里，不能因为状态而隐形）
  const unscheduled = pool.filter(t => t.dueDate === null && (t.status === 'todo' || t.status === 'doing'))
  const allTags = [...new Set((tasks ?? []).flatMap(t => t.tags))] // 全部任务的去重标签
  const filtering = Boolean(tag || query.trim())
  // 跨日期筛选：焦点是全局星标，进行中是跨日期状态；激活时覆盖页签内容
  const focusList = filtered.filter(t => t.focus && !isDoneForToday(t, today))
  const doingList = filtered.filter(t => t.status === 'doing' && !isDoneForToday(t, today))
  const crossSource = filter === 'focus' ? focusList : filter === 'doing' ? doingList : []
  const crossGroups = (() => {
    const map = new Map<string, Task[]>()
    for (const t of crossSource) {
      const key = t.dueDate ?? (t.status === 'someday' ? 'someday' : 'unscheduled')
      const arr = map.get(key) ?? []
      arr.push(t)
      map.set(key, arr)
    }
    const rank = (k: string) => k === 'someday' ? 2 : k === 'unscheduled' ? 1 : 0
    return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
  })()
  // v1.24 E：今日区手动拖拽排序——半序只写被拖项一项（上/下邻 sort 中点），焦点/doing 分组由比较器保持
  const todayById = new Map(todayList.map(t => [t.id, t]))
  const drag = useDragSort(todayList.map(t => t.id), (newOrder, movedId) => {
    const moved = todayById.get(movedId)
    if (!moved) return
    const peers = newOrder.filter(id => {
      const other = todayById.get(id)
      return other?.focus === moved.focus && other.status === moved.status
    })
    const i = peers.indexOf(movedId)
    if (todayList.filter(t => peers.includes(t.id))[i]?.id === movedId) {
      toast.info('焦点和进行中优先，只能在同组内排序')
      return
    }
    const prevSort = todayById.get(peers[i - 1])?.sort
    const nextSort = todayById.get(peers[i + 1])?.sort
    void save(moved, { sort: midpointSort(prevSort, nextSort) })
  })

  // 页签计数：今天用计划快照（含已改期走但仍属今日分母的项）；快照不可用时退回今日到期数
  const todayCount = planStats?.planned ?? allToday.length
  const counts: Record<DayTab, number> = { today: todayCount, tomorrow: upcoming.filter(t => t.dueDate! <= weekEnd).length, later: farList.length + unscheduled.length + someday.length }
  const nearGroups = groupByDate(nearList)
  const farGroups = groupByDate(farList)

  /** 一段里的普通任务卡（明天/以后共用）：卡上只有勾选、标题、⋯；其余都在操作面板里 */
  const renderRow = (t: Task) => (
    <TaskItem onTag={pickTag} onSteps={items => editSteps(t, items)} key={t.id} task={t} busy={pending.has(t.id)} onToggle={() => toggle(t)} onOpen={() => setActiveId(t.id)} />
  )

  return (
    <div ref={rootRef} className="mx-auto max-w-3xl xl:max-w-5xl">
      <div className="flex items-start justify-between gap-2 mb-2 sm:mb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">任务</h1>
          <p className="text-xs sm:text-sm text-foreground/80 mt-1 tabular-nums">
            {planError ? (
              <>计划统计暂不可用<span className="text-muted-foreground/70"> · 今天到期 {allToday.length} 项</span></>
            ) : planStats ? (
              <>今天 {planStats.planned} · 完成 <span className="text-primary-ink">{planStats.done}</span> · 剩余 {planStats.unfinished}
                {planStats.unfinished !== allToday.length && <span> · 待做 {allToday.length}</span>}
                {planStats.moved > 0 && <span className="text-muted-foreground/80"> · 已改期 {planStats.moved}</span>}
              </>
            ) : (
              <>计划统计加载中…</>
            )}
            {overdueCount > 0 && <span className="text-destructive"> · 逾期 {overdueCount}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 收尾入口（v1.35）：20:00 后高亮——晚间是它真正被用到的时段 */}
          <Button variant="outline" onClick={() => setWrapOpen(true)} className={cn('shrink-0', new Date().getHours() >= 20 && 'border-primary/50 text-primary-ink')}>
            收尾
          </Button>
          <Button onClick={() => { setEditing(null); setDialogOpen(true) }} className="shrink-0"><Plus className="size-4 mr-1" />新建</Button>
        </div>
      </div>

      {planStats && !planError && planStats.planned > 0 && (
        <div className="h-1 mb-1 sm:mb-3 rounded-full bg-primary/15 overflow-hidden" role="progressbar" aria-label="今日计划完成率"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={planStats.rate ?? 0}>
          <div className="h-full bg-primary rounded-full motion-safe:transition-[width]" style={{ width: (planStats.rate ?? 0) + '%' }} />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0">
      <div role="tablist" aria-label="计划范围" className="flex items-center justify-between sm:justify-start sm:gap-6 mb-2 sm:mb-3 border-b border-border">
        {TABS.map(t => (
          <button key={t.key} role="tab" aria-selected={!filter && tab === t.key} title={t.hint}
            onClick={() => setTab(t.key)}
            className={cn('min-h-11 border-b-2 text-xs sm:text-sm sm:px-5 transition-colors',
              !filter && tab === t.key ? 'border-primary text-foreground font-semibold' : 'border-transparent text-foreground/70 hover:text-foreground')}>
            {t.label} <span className="ml-0.5 font-numeric">{counts[t.key]}</span>
          </button>
        ))}
      </div>
      {tab === 'tomorrow' && !filter && <div className="mb-3 xl:hidden">
        <WeekPicker mobile days={days} selected={selected} onSelect={selectDay} />
      </div>}
      <QuickTask today={today} initial={initialDate} onSaved={showCreated} />
      <div className="flex flex-wrap gap-1 items-center my-1 sm:my-2 text-xs">
        <button type="button" aria-pressed={filter === 'focus'} onClick={() => setFilter(filter === 'focus' ? null : 'focus')}
          className={cn('flex items-center gap-1.5 px-2 py-2 rounded-lg hover:bg-muted', filter === 'focus' && 'bg-accent/30 font-semibold')}>
          <Star className="size-3.5 text-priority fill-accent" />焦点 {focusList.length}
        </button>
        <button type="button" aria-pressed={filter === 'doing'} onClick={() => setFilter(filter === 'doing' ? null : 'doing')}
          className={cn('flex items-center gap-1.5 px-2 py-2 rounded-lg hover:bg-muted', filter === 'doing' && 'bg-primary/15 font-semibold')}>
          <CirclePlay className="size-3.5 text-primary-ink" />进行中 {doingList.length}
        </button>
        <button type="button" aria-expanded={searchOpen} onClick={() => { if (searchOpen) { setQuery(''); setTag(null) } setSearchOpen(!searchOpen) }}
          className={cn('ml-auto inline-flex gap-1.5 items-center rounded-lg py-2 px-2 hover:bg-muted', filtering && 'bg-primary/15 font-semibold')}>
          {filtering ? <ListFilter className="size-3.5" /> : <Search className="size-3.5" />}搜索筛选
        </button>
      </div>
      {(searchOpen || filtering) && <div className="mb-3 space-y-2">
        <div className="flex items-center gap-1">
          <Input type="search" autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索标题、备注、标签或清单" aria-label="搜索任务" className="bg-card h-10" />
          <button className="p-2" aria-label="清空并收起搜索" onClick={() => { setQuery(''); setTag(null); setSearchOpen(false) }}><X className="size-4" /></button>
        </div>
        {allTags.length > 0 && <div className="flex flex-wrap gap-1.5">{allTags.map(tg => (
          <button key={tg} aria-pressed={tag === tg} onClick={() => setTag(tag === tg ? null : tg)}
            className={cn('break-all text-xs px-3 py-1.5 rounded-full border', tag === tg ? 'border-primary bg-primary/10' : 'border-border bg-card')}>{tg}</button>
        ))}</div>}
      </div>}
      {isLoading ? (
        <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
      ) : isError ? (
        <p className="text-sm text-destructive py-10 text-center">加载失败，请重试</p>
      ) : filter ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-border bg-muted/40 px-3 py-2">
            <span className="text-xs font-medium">筛选：{filter === 'focus' ? '焦点' : '进行中'} · {crossSource.length} 项</span>
            <button type="button" onClick={() => setFilter(null)} className="text-xs text-primary-ink hover:underline">清除筛选</button>
          </div>
          {crossSource.length === 0 ? (
            <EmptyState icon="🔎" title={filtering ? '没有匹配的任务' : filter === 'focus' ? '还没有焦点任务' : '还没有进行中的任务'}
              desc={filtering ? '换个标签或关键词试试' : filter === 'focus' ? '在任务面板或表单里点亮星标，跨日期都会出现在这里' : '在任务面板点「开始推进」，它就会跨日期留在这里'} />
          ) : crossGroups.map(([key, group]) => (
            <section key={key}>
              <h2 className="text-xs font-medium text-muted-foreground mb-1.5">
                {key === 'someday' ? '将来' : key === 'unscheduled' ? '待安排' : dayLabel(key, today)} · {group.length} 项
              </h2>
              <div className="space-y-1.5">{group.map(renderRow)}</div>
            </section>
          ))}
        </div>
      ) : tab === 'today' ? (
        todayList.length === 0 && doneToday.length === 0 && overdue.length === 0 && (filtering || todayCount === 0) ? (
          <EmptyState icon="✓" title={filtering ? '没有匹配的任务' : '今天没有安排'}
            desc={filtering ? '换个标签或关键词试试' : '从明天移一条过来，或点右上角新建'} />
        ) : (
          <div className="space-y-4">
            {overdue.length > 0 && (
              <section>
                <h2 className="text-xs text-destructive font-medium mb-1.5 flex items-center">
                  <span>已逾期 {recent.length} 项{old.length > 0 && ' · 更早 ' + old.length + ' 项已折叠'}</span>
                  {recent.length > 0 && (
                    <button onClick={() => void postponeAllRecent(recent)}
                      className="ml-auto text-[10px] text-destructive/80 hover:text-destructive border border-destructive/30 rounded-full px-2 py-1 transition-colors">
                      全部顺延到今天
                    </button>
                  )}
                </h2>
                {recent.length > 0 && (
                  <div className="space-y-1.5">
                    {recent.map(t => (
                      <TaskItem onTag={pickTag} onSteps={items => editSteps(t, items)} key={t.id} task={t} busy={pending.has(t.id)} onToggle={() => toggle(t)} onOpen={() => setActiveId(t.id)} />
                    ))}
                  </div>
                )}
                {old.length > 0 && (
                  <details className="group rounded-xl border border-border bg-card">
                    <summary className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer list-none select-none text-xs text-muted-foreground hover:text-foreground transition-colors">
                      <span className="flex items-center gap-1.5">
                        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                        更早过期 {old.length} 项
                      </span>
                      <span className="text-[10px]">点击展开</span>
                    </summary>
                    <div className="px-3 pb-3 space-y-1.5">
                      {old.map(t => (
                        <TaskItem onTag={pickTag} onSteps={items => editSteps(t, items)} key={t.id} task={t} busy={pending.has(t.id)} onToggle={() => toggle(t)} onOpen={() => setActiveId(t.id)} />
                      ))}
                      <Button
                        variant="outline" size="sm" className="w-full text-xs text-destructive border-destructive/30"
                        onClick={() => {
                          void (async () => {
                            if (!(await confirm({ title: '清理 ' + old.length + ' 项更早的历史待办？', description: '含 ' + old.reduce((sum,t) => sum + (t.checklist?.filter(c => !c.done).length ?? 0),0) + ' 个未完子任务。会标记为已完成，不再出现在待办里。重复任务只算今天这一次，序列继续。', confirmLabel: '清理', destructive: true }))) return
                            // 逐条走 completionPatch（v1.35）：原实现直接写 status:'done'，会把重复任务的整条序列终结掉（D-19）
                            completeMany(old, { title: '已清理 ' + old.length + ' 项历史待办' })
                          })()
                        }}>
                        清理历史待办（全部标记完成）
                      </Button>
                    </div>
                  </details>
                )}
              </section>
            )}
            <section>
              {overdue.length > 0 && todayList.length > 0 && <h2 className="text-xs font-medium text-muted-foreground mb-1.5">今日</h2>}
              {/* 拖拽容器：拖拽期间 overscroll-contain 防触摸滚动链（触摸三坑之二，见 lib/drag-sort.ts） */}
              <div ref={drag.containerRef} className={cn('space-y-1.5', drag.draggingId && 'overscroll-contain')}>
                {drag.order.map(id => {
                  const t = todayById.get(id)
                  if (!t) return null
                  return (
                    <TaskItem onTag={pickTag} onSteps={items => editSteps(t, items)} key={id} task={t} busy={pending.has(t.id)}
                      drag={filtering ? undefined : { id, handle: drag.handleProps(id) }}
                      onToggle={() => toggle(t, { after: () => setDoneOpen(true) })}
                      onOpen={() => setActiveId(t.id)} />
                  )
                })}
              </div>
            </section>
            {todayList.length === 0 && doneToday.length === 0 && overdue.length === 0 && todayCount > 0 && (
              <p className="text-xs text-muted-foreground py-4 text-center">今天的计划都已改期或完成。</p>
            )}
            {doneToday.length > 0 && (
              <section>
                <details className="group rounded-xl border border-border bg-card" open={doneOpen} onToggle={e => setDoneOpen(e.currentTarget.open)}>
                  <summary className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer list-none select-none text-xs text-muted-foreground hover:text-foreground transition-colors">
                    <span className="flex items-center gap-1.5">
                      <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                      今天完成 {doneToday.length} 项 · 点勾撤销
                    </span>
                    <span className="text-[10px]">{doneOpen ? '点击折叠' : '点击展开'}</span>
                  </summary>
                  <div className="px-3 pb-3 space-y-1.5">
                    {doneToday.map(t => (
                      <TaskItem onTag={pickTag} onSteps={items => editSteps(t, items)} key={t.id} task={t} busy={pending.has(t.id)} done badge={doneKindLabel(t, planItems, today)} onToggle={() => toggle(t)} onOpen={() => setActiveId(t.id)} />
                    ))}
                  </div>
                </details>
              </section>
            )}
          </div>
        )
      ) : tab === 'tomorrow' ? (
        tomorrowList.length === 0 && nearList.length === 0 ? (
          <EmptyState icon="🌤" title={filtering ? '没有匹配的任务' : selected ? dayLabel(selected, today) + ' 还没有安排' : '未来七天还没有安排'}
            desc={filtering ? '换个标签或关键词试试' : '把今天没做完的移到明天，或新建一条'} />
        ) : (
          <div className="space-y-4">
            {tomorrowList.length > 0 && (
              <section>
                <h2 className="text-xs font-medium text-muted-foreground mb-1.5">明天 · {tomorrowList.length} 项</h2>
                <div className="space-y-1.5">{tomorrowList.map(renderRow)}</div>
              </section>
            )}
            {nearGroups.map(([date, group]) => (
              <section key={date}>
                <h2 className="text-xs font-medium text-muted-foreground mb-1.5">{dayLabel(date, today)} · {group.length} 项</h2>
                <div className="space-y-1.5">{group.map(renderRow)}</div>
              </section>
            ))}
          </div>
        )
      ) : (
        unscheduled.length === 0 && someday.length === 0 && farGroups.length === 0 ? (
          <EmptyState icon="🗂" title={filtering ? '没有匹配的任务' : '以后没有安排'}
            desc={filtering ? '换个标签或关键词试试' : '没有日期的待办会落在「待安排」，搁置的落在「将来」'} />
        ) : (
          <div className="space-y-4">
            {unscheduled.length > 0 && (
              <section>
                <h2 className="text-xs font-medium text-muted-foreground mb-1.5">待安排 · {unscheduled.length} 项</h2>
                <p className="text-[10px] text-muted-foreground/70 mb-1.5">没有日期的待办。给个日期就进「今天 / 明天」，或先放着。</p>
                <div className="space-y-1.5">{unscheduled.map(renderRow)}</div>
              </section>
            )}
            {someday.length > 0 && (
              <section>
                <h2 className="text-xs font-medium text-muted-foreground mb-1.5">将来 · {someday.length} 项</h2>
                <div className="space-y-1.5">
                  {someday.map(renderRow)}
                </div>
              </section>
            )}
            {farGroups.map(([date, group]) => (
              <section key={date}>
                <h2 className="text-xs font-medium text-muted-foreground mb-1.5">{dayLabel(date, today)} · {group.length} 项</h2>
                <div className="space-y-1.5">{group.map(renderRow)}</div>
              </section>
            ))}
          </div>
        )
      )}
      </div>
      <WeekPicker days={days} selected={selected} onSelect={selectDay} />
      </div>
      <TaskDialog onSaved={editing ? undefined : showCreated} initialDate={initialDate} open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} />
      <EveningWrapUp open={wrapOpen} onOpenChange={setWrapOpen} tasks={allToday} stats={planStats} planError={planError} />
      {/* 操作面板：卡片上只剩 ⋯ 一个入口，改期/延期/搁置/清单/编辑/删除都在这里（v1.35 任务卡 v2） */}
      <TaskActionsSheet
        task={active}
        done={active ? isDoneForToday(active, today) : false}
        open={active !== null}
        onOpenChange={o => { if (!o) setActiveId(null) }}
        onComplete={() => { if (active) toggle(active, { after: () => setDoneOpen(true) }) }}
        onReopen={() => { if (active) reopen(active) }}
        onReschedule={date => { if (active) reschedule(active, date) }}
        onDefer={() => { if (active) defer(active) }}
        onShelve={() => { if (active) shelve(active) }}
        onEdit={() => { if (active) { setEditing(active); setDialogOpen(true) } }}
        onDelete={() => { if (active) void removeTask(active) }}
        onSkipOnce={active?.repeat ? () => skipOnce(active) : undefined}
        onToggleDoing={() => { if (active) toggleDoing(active) }}
        onToggleFocus={() => { if (active) void save(active, { focus: !active.focus }) }}
        onChecklist={async items => { if (active) { await editSteps(active, items) } }} />
    </div>
  )
}
