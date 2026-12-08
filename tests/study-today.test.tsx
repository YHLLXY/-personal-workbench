import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { todayStr } from '../src/lib/db/types'
import { addDays } from '../src/lib/repeat'

const TODAY = todayStr()
const EXAM = { id: 'e1', title: '高数期末', examDate: addDays(TODAY, 3), examTime: null, subject: '数学', note: null, createdAt: '2026-12-01T00:00:00.000Z' }
const GOAL = { id: 'g1', title: '刷完 100 题', target: 100, progress: 80, deadline: addDays(TODAY, 3), status: 'active' as const, note: null, completedAt: null, examId: 'e1' }
const TASK = { id: 't1', title: '【目标】刷完 100 题 · 推进 5', focus: false, priority: 'medium' as const, status: 'todo' as const, dueDate: TODAY, dueTime: null, tags: [], sort: 1, completedAt: null, createdAt: '2026-12-01T00:00:00.000Z', goalId: 'g1', progressAmount: 5 }

vi.mock('@/lib/db', () => ({
  isCloudMode: false,
  repository: {
    listExams: vi.fn(async () => [EXAM]),
    listStudyGoals: vi.fn(async () => [GOAL]),
    listPlanItems: vi.fn(async () => []),
    listTasks: vi.fn(async () => [TASK]),
    createTask: vi.fn(async (input: Record<string, unknown>) => ({ id: 'new-task', ...input })),
    updateTask: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
    deleteTask: vi.fn(async () => undefined),
    upsertPlanItem: vi.fn(async () => ({})),
    deletePlanItem: vi.fn(async () => undefined),
  } as never,
}))

import { StudyToday } from '../src/modules/study/study-today'
import { ConfirmProvider } from '../src/components/confirm-dialog'
import { repository } from '@/lib/db'

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function renderToday() {
  return render(
    <QueryClientProvider client={qc}>
      <ConfirmProvider>
        <MemoryRouter><StudyToday /></MemoryRouter>
      </ConfirmProvider>
    </QueryClientProvider>,
  )
}

describe('学习页首屏（批次 2）', () => {
  beforeEach(() => { qc.clear(); vi.clearAllMocks() })

  it('回答下一场考试 / 还差多少 / 今天做什么，并列出今日关联任务', async () => {
    renderToday()
    expect((await screen.findAllByText('高数期末')).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/还差/).some(el => el.textContent?.includes('20'))).toBe(true)
    expect(screen.getByText(/今天建议推进/)).toHaveTextContent('5')
    expect(screen.getByText('刷完 100 题')).toBeTruthy()
    expect(screen.getByText(TASK.title)).toBeTruthy()
  })

  it('生成今日任务带 goalId / progressAmount，成功后给可点击回执', async () => {
    renderToday()
    await screen.findByText('刷完 100 题')
    const input = screen.getByLabelText('刷完 100 题 本次推进量') as HTMLInputElement
    expect(input.value).toBe('5')
    fireEvent.change(input, { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: '生成今日任务' }))
    await waitFor(() => expect(repository.createTask).toHaveBeenCalledWith(expect.objectContaining({
      goalId: 'g1', progressAmount: 7, dueDate: TODAY,
    })))
    expect(await screen.findByRole('link', { name: /去任务页查看/ })).toBeTruthy()
  })

  it('没有考试和目标时给出添加考试 / 建立独立目标两个入口', async () => {
    vi.mocked(repository.listExams).mockResolvedValueOnce([])
    vi.mocked(repository.listStudyGoals).mockResolvedValueOnce([])
    renderToday()
    expect(await screen.findByText('还没有安排考试')).toBeTruthy()
    expect(screen.getByRole('button', { name: /添加考试/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /建立独立目标/ })).toBeTruthy()
  })
})
