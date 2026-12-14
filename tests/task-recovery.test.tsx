import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { repository } from '../src/lib/db'
import TaskReview from '../src/modules/overview/task-review'
import { PendingReceipt } from '../src/modules/overview/pending-receipt'
import { receiptIds } from '../src/lib/db/task-batch'

const {analyze}=vi.hoisted(()=>({analyze:vi.fn()}))
vi.mock('../src/modules/overview/task-analysis',async importOriginal=>({
  ...await importOriginal<typeof import('../src/modules/overview/task-analysis')>(),analyze
}))
afterEach(()=>{sessionStorage.clear();vi.restoreAllMocks();analyze.mockReset()})

it('回执缺失和乱序不可当作创建成功',()=>{
  expect(receiptIds('key',null)).toBeNull()
  for(const ids of [[],['other-0'],['key-1','key-0']]) {
    expect(()=>receiptIds('key',{status:'created',ids})).toThrow()
  }
})

it('断线后重新挂载只查回执，不重复写入或分析',async()=>{
  const qc=new QueryClient()
  const write=vi.spyOn(repository,'createTaskBatch').mockRejectedValue(new Error('lost'))
  const lookup=vi.spyOn(repository,'taskBatchReceipt').mockResolvedValueOnce(null)
  const raw='整理练习册'
  const scope='wb:pending:test:A'
  analyze.mockResolvedValue({items:[{title:raw,date:null,time:null,priority:'medium',focus:'none',someday:false,uncertain:false,tags:[],steps:[],evidence:raw}],ordered:false,ignored:[]})
  const page=render(<QueryClientProvider client={qc}><TaskReview scope={scope} raw={raw} asTags={[]} initial={null} close={vi.fn()} onSaved={vi.fn()}/></QueryClientProvider>)
  fireEvent.click(screen.getByText('同意并分析'))
  fireEvent.click(await screen.findByText(/创建 1 项任务/))
  await screen.findByText(/暂未确认是否已保存/)
  const key=sessionStorage.getItem(scope)!
  expect(key).toBe(write.mock.calls[0][0].key)
  expect(key).not.toContain(raw)
  page.unmount()
  const finish=vi.fn()
  render(<QueryClientProvider client={qc}><PendingReceipt scope={scope} batchKey={key} finish={finish}/></QueryClientProvider>)
  await screen.findByText(/暂未查到回执/)
  lookup.mockResolvedValueOnce([key+'-0'])
  fireEvent.click(screen.getByText('核对保存结果'))
  await screen.findByText(/上次已创建 1 项/)
  fireEvent.click(screen.getByText('知道了'))
  await waitFor(()=>expect(finish).toHaveBeenCalledTimes(1))
  expect(write).toHaveBeenCalledTimes(1)
  expect(analyze).toHaveBeenCalledTimes(1)
  expect(lookup).toHaveBeenCalledTimes(2)
})
