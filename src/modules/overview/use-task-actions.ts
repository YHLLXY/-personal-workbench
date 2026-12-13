import { createElement, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { repository } from '@/lib/db'
import { useConfirm } from '@/components/confirm-context'
import { useTaskMutations, taskKeys } from './api'
import { allChecked, completedSteps, markSteps, completionPatch, isDoneForToday, reopenPatch } from '@/lib/task-rules'
import { ReopenChoice } from './subtasks'
import { localDateOfISO, todayStr, type ChecklistItem, type TaskInput, type Task } from '@/lib/db/types'
import { nextOccurrence } from '@/lib/repeat'
import { dayLabel } from '@/lib/day-plan'
import { usePlanWrites, type PlanWriteResult } from './day-plan-api'

// 多处入口共用同一任务的互斥锁。独立任务仍可并行。
let writing = new Set<string>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
function lock(id: string, active: boolean) {
  writing = new Set(writing)
  if (active) writing.add(id)
  else writing.delete(id)
  listeners.forEach(fn => fn())
}
type RecordStep = () => Promise<PlanWriteResult>

export interface CompleteOptions {
  after?: () => void
  title?: string
}

/** 任务、提醒、学习和汇总共用。仅主写成功后记账，统计失败不能再做一次任务。 */
export function useTaskActions() {
  const { update, remove, create } = useTaskMutations()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const plan = usePlanWrites()
  const today = todayStr()
  const pending = useSyncExternalStore(subscribe, () => writing)

  function unchanged(t: Task, patch: Partial<Task>) {
    const current = qc.getQueryData<Task[]>(taskKeys.all)?.find(row => row.id === t.id)
    if (todayStr() === today && current && (Object.keys(patch) as (keyof Task)[]).every(k =>
      JSON.stringify(current[k]) === JSON.stringify(patch[k]))) return true
    toast.error('任务或日期已变化，请在列表里核对后操作')
    return false
  }

  async function recordSteps(saved: Task, steps: RecordStep[]) {
    for (let i = 0; i < steps.length; i++) {
      if ((await steps[i]()).ok) continue
      const remaining = steps.slice(i)
      toast.warning(isDoneForToday(saved, today) ? '任务已完成，统计未同步' : '任务已保存，统计未同步', {
        duration: 15000, action: { label: '重试同步统计', onClick: async () => {
          if (writing.has(saved.id) || !unchanged(saved, saved)) return
          lock(saved.id, true)
          try { await recordSteps(saved, remaining) } finally { lock(saved.id, false) }
        } },
      })
      return
    }
  }

  async function save(t: Task, patch: Partial<Task>, record?: (saved: Task) => Promise<PlanWriteResult | void>) {
    if (writing.has(t.id)) return
    const current = qc.getQueryData<Task[]>(taskKeys.all)?.find(row => row.id === t.id)
    if (current && !unchanged(t, t)) return
    lock(t.id, true)
    try {
      const saved = await update.mutateAsync({ id: t.id, patch })
      if (record) {
        const result = await record(saved)
        if (result && !result.ok) toast.warning('任务已保存，计划统计未同步')
      }
      return saved
    } catch { return } // 更新失败由 mutation 提示
    finally { lock(t.id, false) }
  }

  // 一次主写：表单可以同时改期、编辑步骤、完成。统计只使用本期的日期。
  async function finish(before: Task | null, current: Task, changes: Partial<Task>, previous = before?.checklist, opts?: CompleteOptions, silent = false) {
    const { patch, nextDue } = completionPatch(current, today)
    const date = current.dueDate
    const moved = before && date && date !== before.dueDate
    const snapshot = moved ? plan.moveSnapshot(before, date) : undefined
    const payload = { ...changes, ...patch }
    const write = async (saved: Task) => {
      const source = { ...current, id: saved.id }
      await recordSteps(saved, [
        ...(moved ? [() => plan.move(before, date, today)] : []),
        () => plan.done(source, today, saved.completedAt),
      ])
    }
    let saved: Task | undefined
    if (before) saved = await save(before, payload, write)
    else {
      try { saved = await create.mutateAsync({ ...payload, title: current.title }); await write(saved) }
      catch { return }
    }
    if (!saved) return
    const result = saved
    const original = before ?? { ...current, checklist: previous }
    const undo = async () => {
      if (!unchanged(result, result)) return
      const restore: Partial<Task> = { status: original.status, completedAt: original.completedAt, dueDate: original.dueDate,
        ...(original.checklist || result.checklist ? { checklist: original.checklist ?? [] } : {}) }
      if (before) for (const k of Object.keys(changes) as (keyof Task)[]) {
        if (k !== 'checklist') Object.assign(restore, { [k]: before[k] })
      }
      await save(result, restore, row => recordSteps(row, [
        () => plan.undone(result, today),
        ...(moved ? [() => plan.unmove(before, date, snapshot)] : []),
      ]))
    }
    opts?.after?.()
    if (!silent) toast.success(opts?.title ?? '已完成', {
      description: nextDue ? '「' + current.title + '」下次：' + nextDue : '「' + current.title + '」已划线保留',
      action: { label: '撤销', onClick: () => void undo() }, duration: 5000,
    })
    return undo
  }

  async function complete(t: Task, opts?: CompleteOptions) {
    if (isDoneForToday(t, today) || t.status === 'someday') return
    const left = t.checklist?.filter(x => !x.done) ?? []
    if (left.length && !await confirm({ title: '还有 ' + left.length + ' 项，一起完成？',
      description: left.map(x => x.text).join('、'), confirmLabel: '一起完成' })) return
    await finish(t, t, {}, t.checklist, opts)
  }

  async function reopen(t: Task, checklist?: ChecklistItem[], changes: Partial<Task> = {}) {
    if (writing.has(t.id) || (t.completedAt && localDateOfISO(t.completedAt) !== today)) return false
    const items = completedSteps(t, true)
    if (!checklist && allChecked(items)) {
      let ids = [items.at(-1)!.id]
      if (!await confirm({ title: '重新打开哪些子任务？', confirmLabel: '重新打开',
        content: createElement(ReopenChoice, { items, onSelect: next => { ids = next } }) }) || !ids.length) return false
      checklist = items.map(x => ids.includes(x.id) ? { ...x, done: false } : x)
    }
    const patch = { ...changes, ...reopenPatch(t, today), ...(checklist ? { checklist } : {}) }
    if (t.repeat && t.completedAt) {
      const rows = await repository.listPlanItems().catch(() => [])
      const row = rows.find(i => i.taskId === t.id && i.doneAt && t.completedAt && Date.parse(i.doneAt) === Date.parse(t.completedAt))
      if (!row && t.checklist?.length) { toast.error('找不到本期记录，请先同步统计'); return false }
      if (row) patch.dueDate = row.planDate
    }
    if (!await save(t, patch, row => recordSteps(row, [() => plan.undone(t, today)]))) return false
    toast.success('已撤销完成', { description: '「' + t.title + '」回到待办', duration: 3000 })
    return true
  }

  async function editSteps(t: Task, items: ChecklistItem[]) {
    const changes = { checklist: items }
    const success = isDoneForToday(t, today) ? await reopen(t, items)
      : t.status !== 'someday' && !allChecked(t.checklist) && allChecked(items)
        ? await finish(t, { ...t, ...changes }, changes)
        : await save(t, changes)
    if (!success) throw new Error('未保存子任务')
  }

  async function submitForm(t: Task | null, input: TaskInput, previous?: ChecklistItem[]) {
    if (t && qc.getQueryData(taskKeys.all) && !unchanged(t,t)) return false
    const current: Task = { id: '', createdAt: '', completedAt: null, sort: 0, dueDate: null, dueTime: null, tags: [],
      focus: false, priority: 'medium', status: 'todo', ...t, ...input }
    if (t && isDoneForToday(t, today) && input.checklist?.some(x => !x.done) && JSON.stringify(input.checklist) !== JSON.stringify(t.checklist)) {
      return reopen(t, input.checklist, input)
    }
    if (current.status !== 'someday' && !isDoneForToday(current,today) && previous && allChecked(current.checklist)) {
      return !!await finish(t, current, input, previous)
    }
    if (t) {
      if (!await save(t, input, row => {
        if (t.status !== 'done' && input.dueDate && input.dueDate !== t.dueDate)
          return recordSteps(row, [() => plan.move(t, input.dueDate!, today)])
        return Promise.resolve()
      })) return false
    } else {
      try { await create.mutateAsync(input) } catch { return false }
    }
    toast.success(t ? '已保存' : '已添加')
    return true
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
      await save({ ...t, ...patch }, { dueDate: t.dueDate, ...(t.status === 'someday' ? { status: t.status } : {}) },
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
    const eligible = list.filter(t => t.status !== 'someday' && !isDoneForToday(t, today))
    void batch(eligible, t => finish(t, t, {}, t.checklist, undefined, true), opts?.title ?? '已处理 ' + eligible.length + ' 项')
  }

  function postponeMany(list: Task[]) {
    void batch(list, t => changeDate(t, today), '已顺延 ' + list.length + ' 项')
  }

  async function moveOut(t: Task, patch: Partial<Task>, message: string) {
    if (!await save(t, patch)) return
    toast.success(message, { action: { label: '撤销', onClick: () => {
      if (unchanged(t, { ...patch, completedAt: t.completedAt })) {
        void save({ ...t, ...patch }, { dueDate: t.dueDate, checklist: t.checklist, dueTime: t.dueTime, ...(patch.status ? { status: t.status } : {}) })
      }
    } }, duration: 5000 })
  }

  function skipOnce(t: Task) {
    if (!t.repeat) return
    const next = nextOccurrence(t.dueDate ?? today, t.repeat, null, today)
    void moveOut(t, { dueDate: next, checklist: markSteps(t.checklist, false) }, '已跳过这一次，下次 ' + next)
  }
  function defer(t: Task) { void moveOut(t, { dueDate: null }, '已移到「以后 · 待安排」') }
  function shelve(t: Task) { void moveOut(t, { status: 'someday', dueDate: null, dueTime: null }, '已搁置到「将来」') }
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
  return { pending, submitForm, editSteps, save, complete: (t: Task, opts?: CompleteOptions) => { void complete(t, opts) },
    reopen: (t: Task) => { void reopen(t) }, toggle, completeMany, postponeMany, reschedule, skipOnce, removeTask, defer, shelve, toggleDoing }
}
