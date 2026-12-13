import { useState } from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TaskActionsSheet } from '../src/modules/overview/task-actions-sheet'
import { ConfirmContext } from '../src/components/confirm-context'
import type { ChecklistItem, Task } from '../src/lib/db/types'

/**
 * 清单原位修复回归（2026-12-07 计划 A）：
 * 旧实现把操作面板的 task 存成对象快照，连续添加/勾选/删除时用同一份旧 checklist 整组回写，
 * 于是「加了 A 再加 B」会把 A 覆盖掉。这里用受控外壳模拟仓储回读，验证每次写入都以最新清单为底。
 */
function makeTask(): Task {
  return {
    id: 't1', title: '整理错题', focus: false, priority: 'medium', status: 'todo',
    dueDate: '2026-12-07', dueTime: null, tags: [], sort: 1, completedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z', checklist: [],
  }
}

function Harness({ fail = false }: { fail?: boolean }) {
  const [task, setTask] = useState<Task>(makeTask())
  const [writes, setWrites] = useState(0)
  return (
    <>
      <span data-testid="writes">{writes}</span>
      <ConfirmContext.Provider value={async () => true}><TaskActionsSheet
        task={task} done={false} open onOpenChange={() => {}}
        onComplete={() => {}} onReopen={() => {}} onReschedule={() => {}}
        onDefer={() => {}} onShelve={() => {}} onEdit={() => {}} onDelete={() => {}}
        onChecklist={async (items: ChecklistItem[]) => {
          if (fail) throw new Error('write failed')
          setWrites(w => w + 1)
          setTask(t => ({ ...t, checklist: items }))
        }}
      /></ConfirmContext.Provider>
    </>
  )
}

function openChecklist() {
  fireEvent.click(screen.getByRole('button', { name: /添加子任务/ }))
  return screen.getByPlaceholderText('加一条子步骤…') as HTMLInputElement
}

describe('任务操作面板 · 清单', () => {
  it('连续添加 A、B 后再勾 A、删 B：每次写入都以最新清单为底，面板不关', async () => {
    render(<Harness />)
    const input = openChecklist()
    fireEvent.change(input, { target: { value: '步骤 A' } })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    await screen.findByText('步骤 A')

    fireEvent.change(input, { target: { value: '步骤 B' } })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    await screen.findByText('步骤 B')
    expect(screen.getByText(/子任务 0\/2/)).toBeTruthy()

    // 勾 A：必须带着 B 一起回写，不能拿旧数组把 B 抹掉
    fireEvent.click(screen.getAllByRole('button', { name: '勾选' })[0])
    await waitFor(() => expect(screen.getByText(/子任务 1\/2/)).toBeTruthy())

    // 删 B：A 的完成状态保留
    const del = screen.getAllByRole('button', { name: '删除条目' })
    fireEvent.click(del[del.length - 1])
    await waitFor(() => expect(screen.queryByText('步骤 B')).toBeNull())
    expect(screen.getByText('步骤 A')).toBeTruthy()
    expect(screen.getByText(/子任务 1\/1/)).toBeTruthy()
    // 面板仍开着（标题还在），改期/完成等动作没有被误触发
    expect(screen.getByText('整理错题')).toBeTruthy()
  })

  it('同一帧双击「添加」只写一次', async () => {
    render(<Harness />)
    const input = openChecklist()
    fireEvent.change(input, { target: { value: '只应有一条' } })
    const add = screen.getByRole('button', { name: '添加' })
    fireEvent.click(add)
    fireEvent.click(add)
    await screen.findByText('只应有一条')
    expect(screen.getAllByText('只应有一条')).toHaveLength(1)
    expect(screen.getByTestId('writes').textContent).toBe('1')
  })

  it('保存失败：草稿保留、错误可见、可重试', async () => {
    render(<Harness fail />)
    const input = openChecklist()
    fireEvent.change(input, { target: { value: '失败也要留下' } })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('清单保存失败')
    expect(input.value).toBe('失败也要留下')
    expect(screen.queryByText('失败也要留下')).toBeNull()
  })
})
