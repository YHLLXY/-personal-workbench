import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { todayStr } from '../src/lib/db/types'
import { addDays } from '../src/lib/repeat'

const TODAY = todayStr()
const TOMORROW = addDays(TODAY, 1)
const TASKS = [
  { id: 't1', title: '读论文并回执', focus: false, priority: 'high' as const, status: 'todo' as const, dueDate: TODAY, dueTime: null, tags: [], sort: 3, completedAt: null, createdAt: '2026-11-01T00:00:00.000Z' },
  { id: 't2', title: '写回执', focus: false, priority: 'medium' as const, status: 'todo' as const, dueDate: TODAY, dueTime: null, tags: [], sort: 2, completedAt: null, createdAt: '2026-11-01T00:00:00.000Z' },
]
const STATS = { planned: 2, done: 0, unfinished: 2, moved: 0, rate: 0, backfilled: 0 }

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/db', () => ({
  isCloudMode: false,
  repository: {
    listTasks: vi.fn(async () => TASKS),
    updateTask: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
    deleteTask: vi.fn(async () => undefined),
    listPlanItems: vi.fn(async () => []),
    upsertPlanItem: vi.fn(async (input: Record<string, unknown>) => ({ createdAt: '2026-12-08T00:00:00.000Z', ...input })),
    deletePlanItem: vi.fn(async () => undefined),
  } as never,
}))

import { EveningWrapUp } from '../src/modules/overview/evening-wrap-up'
import { repository } from '@/lib/db'
import { toast } from 'sonner'

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function renderSheet(over: Partial<{ tasks: typeof TASKS; stats: typeof STATS | null; planError: boolean }> = {}) {
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EveningWrapUp
          open onOpenChange={onOpenChange}
          tasks={(over.tasks ?? TASKS) as never}
          stats={over.stats === undefined ? STATS : over.stats}
          planError={over.planError ?? false}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return onOpenChange
}
function pick(title: string, label: string) {
  const row = screen.getByText(title).closest('div.rounded-xl')!
  return [...row.querySelectorAll('button')].find(b => b.textContent === label)!
}

describe('EveningWrapUp 整理今日余项', () => {
  beforeEach(() => { qc.clear(); vi.clearAllMocks() })

  it('默认全部「留在今天」：主按钮是完成整理，不写库', () => {
    const onOpenChange = renderSheet()
    expect(screen.getByText(/计划 2 · 完成 0 · 剩余 2/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '完成整理' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(repository.updateTask).not.toHaveBeenCalled()
  })

  it('逐条选去向 → 应用 2 项调整 → 任务与计划项都落库，原地列去向', async () => {
    renderSheet()
    fireEvent.click(pick('读论文并回执', '明天'))
    fireEvent.click(pick('写回执', '将来'))
    expect(screen.getByRole('button', { name: '应用 2 项调整' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '应用 2 项调整' }))
    await waitFor(() => expect(repository.updateTask).toHaveBeenCalledTimes(2))
    expect(repository.updateTask).toHaveBeenCalledWith('t1', { dueDate: TOMORROW })
    expect(repository.updateTask).toHaveBeenCalledWith('t2', { status: 'someday', dueDate: null })
    // 有目的日才写计划项：from（moved_to）+ to（标题快照）
    await waitFor(() => expect(repository.upsertPlanItem).toHaveBeenCalledWith(expect.objectContaining({ planDate: TODAY, taskId: 't1', movedTo: TOMORROW })))
    expect(repository.upsertPlanItem).toHaveBeenCalledWith(expect.objectContaining({ planDate: TOMORROW, taskId: 't1', title: '读论文并回执' }))
    // 待安排/将来不写伪日期
    expect(repository.upsertPlanItem).not.toHaveBeenCalledWith(expect.objectContaining({ taskId: 't2', planDate: expect.anything() }))
    expect(await screen.findByText('→ 明天')).toBeTruthy()
    expect(await screen.findByText('→ 将来')).toBeTruthy()
    expect(screen.getByText('写今日复盘')).toBeTruthy()
  })

  it('任务成功但计划项失败 → 只显示统计未同步，补写不重新改期', async () => {
    vi.mocked(repository.upsertPlanItem).mockRejectedValueOnce(new Error('plan down'))
    renderSheet()
    fireEvent.click(pick('读论文并回执', '明天'))
    fireEvent.click(screen.getByRole('button', { name: '应用 1 项调整' }))
    await waitFor(() => expect(repository.updateTask).toHaveBeenCalledTimes(1))
    const retry = await screen.findByRole('button', { name: /统计未同步 · 补写/ })
    expect(repository.updateTask).toHaveBeenCalledTimes(1)
    fireEvent.click(retry)
    await waitFor(() => expect(repository.upsertPlanItem).toHaveBeenCalledWith(expect.objectContaining({ planDate: TOMORROW, taskId: 't1' })))
    expect(repository.updateTask).toHaveBeenCalledTimes(1) // 只补计划项，不改任务
  })

  it('单条失败 → 保留在面板，重试只重发失败项', async () => {
    vi.mocked(repository.updateTask).mockRejectedValueOnce(new Error('network'))
    renderSheet()
    fireEvent.click(pick('读论文并回执', '明天'))
    fireEvent.click(pick('写回执', '明天'))
    fireEvent.click(screen.getByRole('button', { name: '应用 2 项调整' }))
    await waitFor(() => expect(screen.getByText('失败，未改动')).toBeTruthy())
    const retry = screen.getByRole('button', { name: /重试失败项/ })
    fireEvent.click(retry)
    await waitFor(() => expect(repository.updateTask).toHaveBeenCalledTimes(3)) // 2 初次 + 1 重试
  })

  it('选日期：按选定日改期并写 from/to 两行', async () => {
    renderSheet()
    const row = screen.getByText('写回执').closest('div.rounded-xl')!
    fireEvent.click([...row.querySelectorAll('button')].find(b => b.textContent === '选日期')!)
    const input = screen.getByLabelText('选择日期') as HTMLInputElement
    fireEvent.change(input, { target: { value: TOMORROW } })
    fireEvent.click(screen.getByRole('button', { name: '应用 1 项调整' }))
    await waitFor(() => expect(repository.updateTask).toHaveBeenCalledWith('t2', { dueDate: TOMORROW }))
    expect(repository.upsertPlanItem).toHaveBeenCalledWith(expect.objectContaining({ planDate: TOMORROW, taskId: 't2' }))
  })

  it('没有余项且计划已全部完成 → 明确说「今日计划已全部完成」', () => {
    renderSheet({ tasks: [], stats: { ...STATS, planned: 3, done: 3, unfinished: 0, rate: 100 } })
    expect(screen.getByText('今日计划已全部完成')).toBeTruthy()
    expect(screen.getByText('写今日复盘')).toBeTruthy()
  })

  it('计划快照失败 → 显示暂不可用，但任务仍可选去向', () => {
    renderSheet({ planError: true })
    expect(screen.getByText(/计划统计暂不可用/)).toBeTruthy()
    expect(screen.getByText('读论文并回执')).toBeTruthy()
  })

  it('撤销只还原成功项及其操作前快照', async () => {
    // 真实页面在改期后会把 t1 从今日移走，全量缓存中仍有 t1。
    qc.setQueryData(['planItems'], [])
    renderSheet()
    fireEvent.click(pick('读论文并回执', '明天'))
    fireEvent.click(screen.getByRole('button', { name: '应用 1 项调整' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    qc.setQueryData(['tasks'], [{ ...TASKS[0], dueDate: TOMORROW }])
    vi.mocked(repository.listPlanItems).mockResolvedValueOnce([{
      planDate: TOMORROW, taskId: 't1', title: TASKS[0].title, amount: null,
      goalId: null, doneAt: null, movedTo: null, createdAt: TASKS[0].createdAt,
    }])
    const action = vi.mocked(toast.success).mock.calls[0][1]?.action as { label: string; onClick: () => void } | undefined
    expect(action?.label).toBe('撤销')
    action?.onClick()
    await waitFor(() => expect(repository.updateTask).toHaveBeenCalledWith('t1', { dueDate: TODAY, status: 'todo' }))
    expect(repository.deletePlanItem).toHaveBeenCalledWith(TOMORROW, 't1')
  })
})
