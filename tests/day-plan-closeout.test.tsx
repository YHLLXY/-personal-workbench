import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { todayStr } from '../src/lib/db/types'
import { addDays } from '../src/lib/repeat'

const TODAY = todayStr()
const TOMORROW = addDays(TODAY, 1)

/** 受控仓储：任务与计划项都存在内存里，改期/完成回读后页面能真的变化 */
const { state } = vi.hoisted(() => ({
  state: { tasks: [] as Array<Record<string, unknown>>, plans: [] as Array<Record<string, unknown>> },
}))

vi.mock('@/lib/db', () => ({
  isCloudMode: false,
  repository: {
    listTasks: vi.fn(async () => state.tasks),
    updateTask: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      state.tasks = state.tasks.map(t => t.id === id ? { ...t, ...patch } : t)
      return state.tasks.find(t => t.id === id)
    }),
    deleteTask: vi.fn(async () => undefined),
    restoreTask: vi.fn(async (t: unknown) => t),
    listPlanItems: vi.fn(async () => state.plans),
    upsertPlanItem: vi.fn(async (input: Record<string, unknown>) => {
      const i = state.plans.findIndex(p => p.planDate === input.planDate && p.taskId === input.taskId)
      if (i >= 0) { state.plans[i] = { ...state.plans[i], ...input }; return state.plans[i] }
      const row = { title: '任务', goalId: null, amount: null, doneAt: null, movedTo: null, createdAt: `${TODAY}T00:00:00.000Z`, ...input }
      state.plans.push(row)
      return row
    }),
    deletePlanItem: vi.fn(async (planDate: string, taskId: string) => {
      state.plans = state.plans.filter(p => !(p.planDate === planDate && p.taskId === taskId))
    }),
  } as never,
}))

import TodayTasks from '../src/modules/overview/today-tasks'
import { ConfirmProvider } from '../src/components/confirm-dialog'

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function renderPage() {
  return render(
    <QueryClientProvider client={qc}>
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/tasks']}>
          <Routes><Route path="/tasks" element={<TodayTasks />} /></Routes>
        </MemoryRouter>
      </ConfirmProvider>
    </QueryClientProvider>,
  )
}

function seed() {
  const mk = (id: string, title: string, done: boolean, sort: number) => ({
    id, title, focus: false, priority: 'medium' as const, status: done ? 'done' as const : 'todo' as const,
    dueDate: TODAY, dueTime: null, tags: [], sort, completedAt: done ? `${TODAY}T0${sort}:00:00.000Z` : null,
    createdAt: '2026-12-01T00:00:00.000Z',
  })
  state.tasks = [mk('t1', '收尾一', true, 1), mk('t2', '收尾二', true, 2), mk('t3', '收尾三', true, 3), mk('t4', '收尾四', false, 4), mk('t5', '收尾五', false, 5)]
  state.plans = state.tasks.map(t => ({
    planDate: TODAY, taskId: t.id, title: t.title, goalId: null, amount: null,
    doneAt: t.completedAt, movedTo: null, createdAt: `${TODAY}T00:00:00.000Z`,
  }))
}

describe('整理今日余项 · 计划 5 / 完成 3 / 余 2', () => {
  beforeEach(() => { qc.clear(); vi.clearAllMocks(); seed() })

  it('一项移到明天、一项保留：今日仍是 5/3/2（改期 1），明天只有一条，重复整理不重复建行', async () => {
    renderPage()
    expect(await screen.findByText(/今天 5 · 完成/)).toBeTruthy()
    expect(screen.getByText(/剩余 2/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '收尾' }))
    let sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('收尾四')).toBeTruthy()
    expect(within(sheet).getByText('收尾五')).toBeTruthy()
    const row = within(sheet).getByText('收尾四').closest('div.rounded-xl')!
    fireEvent.click([...row.querySelectorAll('button')].find(b => b.textContent === '明天')!)
    fireEvent.click(within(sheet).getByRole('button', { name: '应用 1 项调整' }))
    await waitFor(() => expect(within(sheet).getByText('→ 明天')).toBeTruthy())
    fireEvent.click(within(sheet).getByRole('button', { name: '关闭' }))

    // 改期后仍留在今日计划分母，并标出「已改期 1」
    expect(await screen.findByText(/今天 5 · 完成/)).toBeTruthy()
    expect(screen.getByText(/剩余 2/)).toBeTruthy()
    expect(screen.getByText(/已改期 1/)).toBeTruthy()
    // 明天段只有被移走的那一条
    fireEvent.click(screen.getByRole('tab', { name: /明天及近期/ }))
    expect(await screen.findByText('收尾四')).toBeTruthy()
    expect(screen.queryByText('收尾五')).toBeNull()

    // 重新打开：只剩今天的 1 项，直接完成整理；不重复写计划项
    const upserts = vi.mocked((await import('@/lib/db')).repository.upsertPlanItem).mock.calls.length
    fireEvent.click(screen.getByRole('tab', { name: /今天/ }))
    fireEvent.click(screen.getByRole('button', { name: '收尾' }))
    sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('收尾五')).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: '完成整理' }))
    await waitFor(() => expect(screen.queryByText('收尾五')).toBeTruthy())
    expect(vi.mocked((await import('@/lib/db')).repository.upsertPlanItem).mock.calls.length).toBe(upserts)
  })
})
