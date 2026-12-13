import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { repository } from '@/lib/db'
import { localDateOfISO, type PlanItem, type Task } from '@/lib/db/types'
import { completePlanInput, materialize, reschedulePlan } from '@/lib/day-plan'

export const planKeys = { all: ['planItems'] as const }

export function usePlanItems() {
  return useQuery({ queryKey: planKeys.all, queryFn: () => repository.listPlanItems() })
}

/**
 * 物化今天的计划项（v1.35）：进入今日页时，把「今天该有计划项但还没有」的任务补成行。
 *
 * 为什么放在 hook 里而不是建任务时写：任务可能在别的设备/别的入口建，日期也可能被改来改去；
 * 只有「这一天真的被打开」才是"这是我今天的计划"的可靠证据。幂等由 materialize 保证（已有行不重复插）。
 *
 * 失败一律静默降级（迁移 019 未执行时是 PGRST204/42P01，本地模式是配额满）：
 * 今日页照常可用，复盘显示「从 v1.35 起记录」，绝不让计划项的写入阻塞主流程。
 * attempted 记录已经试过的 (日期|任务)：否则「写成功但读不回来」会让这条 effect 无限重试。
 */
export function usePlanMaterialize(tasks: Task[] | undefined, items: PlanItem[] | undefined, date: string) {
  const qc = useQueryClient()
  const attempted = useRef(new Set<string>())
  useEffect(() => {
    if (!tasks || !items) return
    const need = materialize(tasks, items, date).filter(i => !attempted.current.has(`${i.planDate}|${i.taskId}`))
    if (need.length === 0) return
    need.forEach(i => attempted.current.add(`${i.planDate}|${i.taskId}`))
    void (async () => {
      try {
        for (const input of need) await repository.upsertPlanItem(input)
      } catch (err) {
        console.warn('[day-plan] 计划项物化失败，已静默降级（迁移 019 未执行？）', err)
        return
      }
      void qc.invalidateQueries({ queryKey: planKeys.all })
    })()
  }, [tasks, items, date, qc])
}

/**
 * 计划项的写路径（完成 / 撤销 / 改期 / 撤销改期）。
 *
 * 任务确认后写统计。失败单独报告，不能重做主写。
 */
export interface MoveSnapshot { origin?: PlanItem; target?: PlanItem }
export type PlanWriteResult = { ok: true } | { ok: false }

export function usePlanWrites() {
  const qc = useQueryClient()
  /** 写计划项并返回结果：普通入口忽略返回值；晚间收尾据此区分「任务成功但统计未同步」 */
  async function run(fn: () => Promise<unknown>): Promise<PlanWriteResult> {
    try {
      await fn()
      void qc.invalidateQueries({ queryKey: planKeys.all })
      return { ok: true }
    } catch (err) {
      console.warn('[day-plan] 计划项写入失败，已静默降级', err)
      return { ok: false }
    }
  }
  return {
    /** 完成：upsert done_at（计划项可能还没物化——用户一进页面就勾完成） */
    done: (t: Task, today: string, at?: string | null) => run(() => repository.upsertPlanItem(completePlanInput(t, today, at ? new Date(at) : undefined))),
    /** 每天只允许完成一期。完成日和计划日可能不同，不能清理整条重复序列。 */
    undone: (t: Task, today: string) => run(async () => {
      const items = await repository.listPlanItems()
      const row = items.filter(i => i.taskId === t.id && i.doneAt && localDateOfISO(i.doneAt) === today && (!t.completedAt || Date.parse(i.doneAt) === Date.parse(t.completedAt)))
        .sort((a, b) => Date.parse(b.doneAt!) - Date.parse(a.doneAt!))[0]
      if (row) await repository.upsertPlanItem({ planDate: row.planDate, taskId: t.id, doneAt: null })
    }),
    /** 改期：旧行 moved_to + 新行补一条 */
    move: (t: Task, toDate: string, today: string) => {
      const { from, to } = reschedulePlan(t, toDate, today)
      return run(async () => {
        if (t.dueDate === toDate) return
        if (t.dueDate) await repository.upsertPlanItem({ ...from, title: t.title })
        await repository.upsertPlanItem({ ...to, goalId: t.goalId ?? null, amount: t.progressAmount ?? null })
      })
    },
    /** 目的日可能本来就有行（多次改期回到同一天）。只删本次创建的未完成行。 */
    moveSnapshot: (t: Task, date: string): MoveSnapshot | undefined => {
      const items = qc.getQueryData<PlanItem[]>(planKeys.all)
      if (!items) return undefined
      return {
        origin: items.find(i => i.taskId === t.id && i.planDate === t.dueDate),
        target: items.find(i => i.taskId === t.id && i.planDate === date),
      }
    },
    unmove: (t: Task, date: string, before?: MoveSnapshot) =>
      run(async () => {
        if (t.dueDate === date) return
        if (t.dueDate) await repository.upsertPlanItem({ planDate: t.dueDate, taskId: t.id, movedTo: before?.origin?.movedTo ?? null })
        if (!before) throw new Error('缺少改期前快照，保留目标行')
        const target = (await repository.listPlanItems()).find(i => i.taskId === t.id && i.planDate === date)
        if (!target || target.doneAt || target.movedTo) return
        if (before.target) await repository.upsertPlanItem(before.target)
        else await repository.deletePlanItem(date, t.id)
      }),
  }
}
