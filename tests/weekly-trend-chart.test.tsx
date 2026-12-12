import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { WeeklyTrendChart } from '../src/modules/overview/weekly-trend-chart'
import { buildWeeklyTrend } from '../src/lib/stats'

const days = buildWeeklyTrend([], [], '2026-09-02')
days[6] = { ...days[6], planned: 6, done: 5, minutes: 120 }
days[1] = { ...days[1], planned: 4, done: 2, minutes: 20 }

describe('WeeklyTrendChart', () => {
  it('跨月七日共用日期，默认选最后一天', () => {
    render(<WeeklyTrendChart days={days} />)
    expect(screen.getAllByRole('button')).toHaveLength(7)
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('9月2日 · 完成 5/6 项 · 专注 120 分钟')
  })
  it('点击后保留选日，悬停仅临时显示，离开恢复', () => {
    const { container } = render(<WeeklyTrendChart days={days} />)
    const buttons = screen.getAllByRole('button')
    fireEvent.click(buttons[1])
    fireEvent.mouseEnter(buttons[0])
    expect(container.querySelector('p')).toHaveTextContent('无计划数据')
    fireEvent.mouseLeave(screen.getByRole('group', { name: '近七天每日数据' }))
    expect(container.querySelector('p')).toHaveTextContent('完成 2/4 项')
  })
  it('按方向键从今天回绕到第一天并聚焦', () => {
    render(<WeeklyTrendChart days={days} />)
    fireEvent.keyDown(screen.getByRole('button', { pressed: true }), { key: 'ArrowRight' })
    expect(screen.getAllByRole('button')[0]).toHaveFocus()
    expect(screen.getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true')
  })
  it('计划不可读时保留专注，明细有七行', () => {
    render(<WeeklyTrendChart days={days} plans={false} />)
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('9月2日 · 专注 120 分钟')
    fireEvent.click(screen.getByText('每日明细'))
    expect(screen.getAllByRole('listitem')).toHaveLength(7)
  })
  it('专注不可读时仍展示计划', () => {
    render(<WeeklyTrendChart days={days} focus={false} />)
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('9月2日 · 完成 5/6 项')
  })
  it('全零与单日峰值不出现无效尺寸', () => {
    const { container } = render(<WeeklyTrendChart days={buildWeeklyTrend([], [], '2026-01-01')} />)
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/)
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('1月1日 · 无计划数据 · 专注 0 分钟')
  })
})
