import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { repository } from '../../lib/db'
import { applyTaskPatch, localDateOfISO, type Task, type TaskInput } from '../../lib/db/types'
import { isDoneForToday } from '../../lib/task-rules'

export const taskKeys = { all: ['tasks'] as const }

export function useTasks() {
  return useQuery({ queryKey: taskKeys.all, queryFn: () => repository.listTasks() })
}

export function useTaskMutations() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: taskKeys.all })
  return {
    create: useMutation({ mutationFn: (input: TaskInput) => repository.createTask(input), onSuccess: invalidate, onError: () => toast.error('添加失败') }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: Partial<Task> }) => repository.updateTask(id, patch),
      onMutate: async ({ id, patch }) => {
        // 改期与完成待主写确认后才展示，避免物化尚未保存的计划。
        if ('dueDate' in patch || 'status' in patch || 'completedAt' in patch) return
        await qc.cancelQueries({ queryKey: taskKeys.all })
        const prev = qc.getQueryData<Task[]>(taskKeys.all) ?? []
        qc.setQueryData<Task[]>(taskKeys.all, prev.map(t => t.id === id ? applyTaskPatch(t, patch) : t))
        return { prev }
      },
      onError: (_e, { id }, ctx) => {
        const old = ctx?.prev.find(t => t.id === id)
        if (old) qc.setQueryData<Task[]>(taskKeys.all, rows => rows?.map(t => t.id === id ? old : t))
        toast.error('任务未保存，请重试')
      },
      onSettled: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => repository.deleteTask(id),
      onMutate: async (id) => {
        await qc.cancelQueries({ queryKey: taskKeys.all })
        const prev = qc.getQueryData<Task[]>(taskKeys.all) ?? []
        qc.setQueryData<Task[]>(taskKeys.all, prev.filter(t => t.id !== id))
        return { prev }
      },
      onError: (_e, _v, ctx) => ctx && qc.setQueryData(taskKeys.all, ctx.prev),
      onSettled: invalidate,
    }),
  }
}

/** 今日口径：只看 dueDate 是否落在今天。
 *  焦点与「进行中」都只是跨日期筛选条件，不再把其他日期的任务拉进今日统计；
 *  历史逾期单独提示（2026-08 反馈：8/8 混入积压旧任务）。 */
export function isTodayScope(t: Task, today: string): boolean {
  return t.dueDate === today
}

/** 今日任务（仅今日到期、未完成）。
 *  过滤用 isDoneForToday 而非 status：repeat 任务逾期补完成时 dueDate 会被「跳过不补」推到今天，
 *  只按 status 过滤会同任务同帧出现在今日区和已完成区（v1.24）。
 *  v1.24 排序语义：焦点 → doing → sort 降序（手动拖拽序）。优先级圆点降为纯视觉信息，
 *  存量优先级已由迁移 011 / 本地惰性归一化烘进 sort（types.bakeTaskSort），默认序与旧 UI 一致 */
export function todayTasks(tasks: Task[], today: string): Task[] {
  return tasks
    .filter(t => !isDoneForToday(t, today) && t.dueDate === today)
    .sort((a, b) =>
      Number(b.focus) - Number(a.focus) ||
      Number(b.status === 'doing') - Number(a.status === 'doing') ||
      b.sort - a.sort)
}
/** 今天完成的任务（completedAt 本地日期 = today，完成时间倒序）——今日页「已完成」分区用：划线保留 + 点方块撤销，不消失（2026-08 反馈）。
 *  v1.24 起含 repeat 任务当天滚动完成的（status 仍是 todo），统一走 isDoneForToday */
export function todayDone(tasks: Task[], today: string): Task[] {
  return tasks
    .filter(t => isDoneForToday(t, today) && t.completedAt !== null && localDateOfISO(t.completedAt) === today)
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))
}
/** 已过期未完成任务（顺延/逾期区用） */
export function overdueTasks(tasks: Task[], today: string): Task[] {
  return tasks.filter(t => t.status !== 'done' && t.dueDate !== null && t.dueDate < today)
}
/** 近 windowDays 天内的逾期（逾期区用，默认 7 天限窗） */
export function recentOverdue(tasks: Task[], today: string, windowDays = 7): Task[] {
  const start = daysBefore(today, windowDays)
  return tasks.filter(t => t.status !== 'done' && t.dueDate !== null && t.dueDate < today && t.dueDate >= start)
}
/** 更早的逾期（折叠区 + 一键归档用） */
export function oldOverdue(tasks: Task[], today: string, windowDays = 7): Task[] {
  const start = daysBefore(today, windowDays)
  return tasks.filter(t => t.status !== 'done' && t.dueDate !== null && t.dueDate < start)
}
/** 按标签 + 标题、备注、清单和标签关键词过滤（tag=null 或 '全部' 不过滤；query trim 后空串不过滤；不区分大小写 contains），供今日/逾期/someday 三区块共用 */
export function filterTasks(tasks: Task[], opts: { tag: string | null; query: string }): Task[] {
  const q = opts.query.trim().toLowerCase()
  return tasks.filter(t =>
    (!opts.tag || opts.tag === '全部' || t.tags.includes(opts.tag)) &&
    (/^[#＃]./.test(q) ? t.tags.some(tag => tag.toLowerCase() === q.slice(1)) :
      !q || [t.title, t.note, ...t.tags, ...(t.checklist ?? []).map(c => c.text)].some(value => value?.toLowerCase().includes(q))))
}
function daysBefore(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
