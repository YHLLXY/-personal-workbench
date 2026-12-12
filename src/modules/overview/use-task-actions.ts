import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { repository } from '@/lib/db'
import { useConfirm } from '@/components/confirm-context'
import { useTaskMutations, taskKeys } from './api'
import { completionPatch, isDoneForToday, reopenPatch } from '@/lib/task-rules'
import { todayStr, type PlanItem, type Task } from '@/lib/db/types'
import { nextOccurrence } from '@/lib/repeat'
import { dayLabel } from '@/lib/day-plan'
import { planKeys, usePlanWrites, type PlanWriteResult } from './day-plan-api'

export interface CompleteOptions {
  after?: () => void
  title?: string
}

/** 任务、提醒、学习和汇总共用。仅主写成功后记账，统计失败不能再做一次任务。 */
export function useTaskActions() {
  const { update, remove } = useTaskMutations()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const plan = usePlanWrites()
  const today = todayStr()
  const busy = useRef(new Set<string>())
  const [pending, setPending] = useState(new Set<string>())

  async function save(t: Task, patch: Partial<Task>, record?: (saved: Task) => Promise<PlanWriteResult>) {
    if (busy.current.has(t.id)) return false
    busy.current.add(t.id)
    setPending(new Set(busy.current))
    try {
      const saved = await update.mutateAsync({ id: t.id, patch })
      if (record && !(await record(saved)).ok) toast.warning('任务已保存，计划统计未同步')
      return true
    } catch { return false } // 更新失败由 mutation 提示
    finally {
      busy.current.delete(t.id)
      setPending(new Set(busy.current))
    }
  }

  /** 后续编辑过同一字段时，旧提示条不得覆盖新值。 */
  function unchanged(t: Task, patch: Partial<Task>) {
    const current = qc.getQueryData<Task[]>(taskKeys.all)?.find(row => row.id === t.id)
    if (current && (Object.keys(patch) as (keyof Task)[]).every(k => current[k] === patch[k])) return true
    toast.error('任务已变化，请在列表里核对后操作')
    return false
  }

  async function complete(t: Task, opts?: CompleteOptions) {
    if (isDoneForToday(t, today) || t.status === 'someday') return
    const { patch, undo, nextDue } = completionPatch(t, today)
    if (!await save(t, patch, saved => plan.done(t, today, saved.completedAt))) return
    opts?.after?.()
    toast.success(opts?.title ?? '已完成', {
      description: nextDue ? '「' + t.title + '」下次：' + nextDue : '「' + t.title + '」已划线保留',
      action: { label: '撤销', onClick: () => {
        if (unchanged(t, patch)) void save(t, undo, () => plan.undone(t, today))
      } },
      duration: 5000,
    })
  }

  async function reopen(t: Task) {
    const patch = reopenPatch(t, today)
    if (t.repeat) {
      // 逾期补做后上一槽位未必是本次计划日，优先按实际记录还原。
      const row = qc.getQueryData<PlanItem[]>(planKeys.all)
        ?.find(i => i.taskId === t.id && i.doneAt && t.completedAt && Date.parse(i.doneAt) === Date.parse(t.completedAt))
      if (row) patch.dueDate = row.planDate
    }
    if (await save(t, patch, () => plan.undone(t, today))) {
      toast.success('已撤销完成', { description: '「' + t.title + '」回到待办', duration: 3000 })
    }
  }

  function toggle(t: Task, opts?: CompleteOptions) {
    if (isDoneForToday(t, today)) void reopen(t)
    else void complete(t, opts)
  }

  async function changeDate(t: Task, date: string) {
    const snapshot = plan.moveSnapshot(t, date)
    const patch: Partial<Task> = t.status === 'someday' ? { dueDate: date, status: 'todo' } : { dueDate: date }
    if (date === t.dueDate || !await save(t, patch, () => plan.move(t, date, today))) return
    return async () => {
      if (!unchanged(t, { ...patch, completedAt: t.completedAt })) return
      await save(t, { dueDate: t.dueDate, ...(t.status === 'someday' ? { status: t.status } : {}) },
        () => plan.unmove(t, date, snapshot))
    }
  }

  async function reschedule(t: Task, date: string, opts?: { title?: string }) {
    const undo = await changeDate(t, date)
    if (undo) toast.success(opts?.title ?? '已改到' + dayLabel(date, today), {
      description: '「' + t.title + '」',
      action: { label: '撤销', onClick: () => void undo() }, duration: 6000,
    })
  }

  async function batch(list: Task[], operation: (t: Task) => Promise<(() => Promise<void>) | undefined>, title: string) {
    const undos: Array<() => Promise<void>> = []
    for (const t of list) {
      const undo = await operation(t)
      if (undo) undos.push(undo)
    }
    if (!undos.length) return
    const message = undos.length === list.length ? title : '成功 ' + undos.length + ' 项，其余留在原处'
    toast.success(message, { action: { label: '撤销', onClick: async () => {
      for (const undo of undos) await undo()
    } }, duration: 6000 })
  }

  function completeMany(list: Task[], opts?: { title?: string }) {
    void batch(list, async t => {
      const { patch, undo } = completionPatch(t, today)
      if (!await save(t, patch, saved => plan.done(t, today, saved.completedAt))) return
      return async () => {
        if (unchanged(t, patch)) await save(t, undo, () => plan.undone(t, today))
      }
    }, opts?.title ?? '已处理 ' + list.length + ' 项')
  }

  function postponeMany(list: Task[]) {
    void batch(list, t => changeDate(t, today), '已顺延 ' + list.length + ' 项')
  }

  async function moveOut(t: Task, patch: Partial<Task>, message: string) {
    if (!await save(t, patch)) return
    toast.success(message, { action: { label: '撤销', onClick: () => {
      if (unchanged(t, { ...patch, completedAt: t.completedAt })) {
        void save(t, { dueDate: t.dueDate, ...(patch.status ? { status: t.status } : {}) })
      }
    } }, duration: 5000 })
  }

  function skipOnce(t: Task) {
    if (!t.repeat) return
    const next = nextOccurrence(t.dueDate ?? today, t.repeat, null, today)
    void moveOut(t, { dueDate: next }, '已跳过这一次，下次 ' + next)
  }
  function defer(t: Task) { void moveOut(t, { dueDate: null }, '已移到「以后 · 待安排」') }
  function shelve(t: Task) { void moveOut(t, { status: 'someday', dueDate: null }, '已搁置到「将来」') }
  function toggleDoing(t: Task) { void save(t, { status: t.status === 'doing' ? 'todo' : 'doing' }) }

  async function removeTask(t: Task) {
    if (!(await confirm({ title: '删除「' + t.title + '」？', description: '删除后 6 秒内可以从提示条里撤销。', confirmLabel: '删除', destructive: true }))) return
    try { await remove.mutateAsync(t.id) } catch { toast.error('删除失败，请重试'); return }
    toast.success('已删除', {
      description: '「' + t.title + '」',
      action: { label: '撤销', onClick: async () => {
        try {
          await repository.restoreTask(t)
          await qc.invalidateQueries({ queryKey: taskKeys.all })
        } catch { toast.error('恢复失败，请重试') }
      } },
      duration: 6000,
    })
  }
  return { pending, complete: (t: Task, opts?: CompleteOptions) => { void complete(t, opts) },
    reopen: (t: Task) => { void reopen(t) }, toggle, completeMany, postponeMany, reschedule, skipOnce, removeTask, defer, shelve, toggleDoing }
}
