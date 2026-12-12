import { describe, it, expect } from 'vitest'
import { parseQuickTask, nextWeek } from '../src/modules/overview/task-planning'
import { filterTasks } from '../src/modules/overview/api'
import type { Task } from '../src/lib/db/types'

const today = '2026-12-31'
const task: Task = {
  id: '1', title: '提交报告', priority: 'medium', status: 'todo', focus: false, sort: 1,
  dueDate: '2027-01-01', dueTime: null, completedAt: null, createdAt: '', tags: ['学习'],
  note: '试验 01', checklist: [{ id: '2', text: '补图表', done: false }],
}

describe('任务快录和选日', () => {
  it('识别跨年相对日期、全角冒号，去重标签', () => {
    expect(parseQuickTask('明天 9：05 交报告 #学习 #学习 #论文', today, today)).toEqual({
      title: '交报告', dueDate: '2027-01-01', dueTime: '09:05', tags: ['学习', '论文'],
    })
  })
  it('保留歧义时间与句中日期，允许关闭识别', () => {
    for (const text of ['明天会更好', '今天', '25:63 记下', '想想 明天 做什么', '处理 #7 的回复']) {
      expect(parseQuickTask(text, today, null).title).toBe(text)
    }
    expect(parseQuickTask('明天 09:00 读书 #学习', today, today, true).title).toBe('明天 09:00 读书 #学习')
  })
  it('按所在视图定日期，明确时间需要具体日', () => {
    expect(parseQuickTask('报告', today, null).dueDate).toBeNull()
    expect(parseQuickTask('报告', today, '2027-01-02').dueDate).toBe('2027-01-02')
    expect(parseQuickTask('14:00 开会', today, null).dueDate).toBe(today)
  })
  it('从明天开始，含空白日，跨年，过滤已完成和将来', () => {
    const days = nextWeek([task, { ...task, status: 'done' }, { ...task, status: 'someday' }, { ...task, dueDate: '2027-01-07' }], today)
    expect(days.map(d => d.count)).toEqual([1, 0, 0, 0, 0, 0, 1])
    expect(days[0].date).toBe('2027-01-01')
  })
  it('按备注、标签、清单搜索', () => {
    for (const query of ['试验', '学习', '图表']) expect(filterTasks([task], { query, tag: null })).toEqual([task])
  })
})
