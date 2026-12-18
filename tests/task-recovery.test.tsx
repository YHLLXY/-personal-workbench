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

async function reviewOne(uncertain=false) {
  const raw='整理练习册'
  analyze.mockResolvedValue({items:[{title:raw,date:null,time:null,priority:'medium',focus:'none',someday:false,uncertain,tags:[],steps:[],evidence:raw}],ordered:false,ignored:[]})
  render(<QueryClientProvider client={new QueryClient()}><TaskReview scope="wb:pending:test:A" raw={raw} asTags={[]} initial={null} close={vi.fn()} onSaved={vi.fn()}/></QueryClientProvider>)
  fireEvent.click(screen.getByText('同意并分析'))
  return screen.findByText(/创建 1 项任务/)
}

it('跨午夜首次保存必须复核，取消保留输入，确认后只提交一次',async()=>{
  vi.useFakeTimers({toFake:['Date']})
  try {
    vi.setSystemTime(new Date(2026,11,14,23,59))
    const ask=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    const write=vi.spyOn(repository,'createTaskBatch').mockRejectedValue({code:'42501'})
    const create=await reviewOne()
    vi.setSystemTime(new Date(2026,11,15,0,1))
    fireEvent.click(create)
    await waitFor(()=>expect(ask).toHaveBeenCalledTimes(1))
    expect(write).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
    fireEvent.click(create)
    await screen.findByText(/无批量创建权限/)
    expect(write).toHaveBeenCalledTimes(1)
    expect(sessionStorage.length).toBe(0)
    expect(screen.getByLabelText('候选任务')).toHaveValue('整理练习册')
  } finally { vi.useRealTimers() }
})

it('模糊日期必须由本人处理，清除日期同步清除时间',async()=>{
  const write=vi.spyOn(repository,'createTaskBatch').mockRejectedValue({code:'42501'})
  const create=await reviewOne(true)
  expect(create).toBeDisabled()
  fireEvent.change(screen.getByLabelText('安排方式'),{target:{value:'date'}})
  fireEvent.change(screen.getByLabelText('时间'),{target:{value:'13:00'}})
  fireEvent.change(screen.getByLabelText('日期'),{target:{value:''}})
  fireEvent.click(create)
  await waitFor(()=>expect(write).toHaveBeenCalledTimes(1))
  expect(write.mock.calls[0][0].inputs[0]).toMatchObject({dueDate:null,dueTime:null})
})

it('断线后查不到回执，第二次提交严格复用冻结批次',async()=>{
  const write=vi.spyOn(repository,'createTaskBatch').mockRejectedValue(new Error('lost'))
  const lookup=vi.spyOn(repository,'taskBatchReceipt').mockResolvedValue(null)
  const create=await reviewOne()
  fireEvent.click(create)
  const retry=await screen.findByText('核对并重试原批次')
  expect(screen.getByLabelText('候选任务')).toBeDisabled()
  fireEvent.click(retry)
  fireEvent.click(retry)
  await waitFor(()=>expect(write).toHaveBeenCalledTimes(2))
  expect(write.mock.calls[1][0]).toBe(write.mock.calls[0][0])
  expect(analyze).toHaveBeenCalledTimes(1)
  expect(lookup).toHaveBeenCalledTimes(1)
})

it.each([
  ['今天取消晨跑 #焦点，换成散步','今天取消晨跑 #焦点','散步',false],
  ['今天取消晨跑 #焦点，换成散步 #焦点','今天取消晨跑 #焦点','散步',true],
  ['今天取消晨跑 #焦点，换成散步 #焦点','今天取消晨跑 #焦点','散步 #焦点',false],
  ['例句“买纸 #焦点”。整理例句','买纸 #焦点','整理例句',false],
  ['晨跑 #焦点，散步 #焦点','晨跑','散步 #焦点',true],
])('取消或引用片段的标记不提示重新分配，有效同名仍逐处核对 %s %s %s',async(raw,ignored,evidence,warn)=>{
  const item={title:'散步',date:null,time:null,priority:'medium',focus:'none',someday:false,uncertain:false,tags:[],steps:[],evidence}
  analyze.mockResolvedValue({items:[item],ordered:false,ignored:[ignored]})
  render(<QueryClientProvider client={new QueryClient()}><TaskReview scope="test" raw={raw} asTags={[]} initial={null} close={vi.fn()} onSaved={vi.fn()}/></QueryClientProvider>)
  fireEvent.click(screen.getByText('同意并分析'))
  await screen.findByText(/创建 1 项任务/)
  expect(!!screen.queryByText(/请手动分配 #焦点/)).toBe(warn)
})

it('直接定位待确认安排，返回编辑不保存',async()=>{
  const write=vi.spyOn(repository,'createTaskBatch')
  const create=await reviewOne(true)
  fireEvent.click(screen.getByRole('button',{name:/确认第 1 项的时间/}))
  expect(screen.getByLabelText('安排方式')).toHaveFocus()
  fireEvent.change(screen.getByLabelText('安排方式'),{target:{value:'none'}})
  expect(create).toBeEnabled()
  fireEvent.change(screen.getByLabelText('子任务'),{target:{value:Array(13).fill('校对').join('\n')}})
  expect(create).toBeDisabled()
  fireEvent.click(screen.getByRole('button',{name:/第 1 项.*步骤/}))
  expect(screen.getByLabelText('子任务')).toHaveFocus()
  fireEvent.click(screen.getByText('返回'))
  expect(write).not.toHaveBeenCalled()
})

it.each([new TypeError('network'),new DOMException('timeout','TimeoutError')])('分析断网或超时不自动重发，保留原文并说明费用 %#',async error=>{
  const write=vi.spyOn(repository,'createTaskBatch')
  analyze.mockRejectedValueOnce(error)
  const raw='明天交申请'
  render(<QueryClientProvider client={new QueryClient()}><TaskReview scope="test" raw={raw} asTags={[]} initial={null} close={vi.fn()} onSaved={vi.fn()}/></QueryClientProvider>)
  fireEvent.click(screen.getByText('同意并分析'))
  await screen.findByText(/再次分析可能计费/)
  expect(screen.getByText(raw)).toBeVisible()
  expect(analyze).toHaveBeenCalledTimes(1)
  expect(write).not.toHaveBeenCalled()
})
it('取消时中止请求，迟到的结果不进入确认页',async()=>{
  let resolve!: (value:unknown)=>void
  analyze.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
  const close=vi.fn()
  const view=render(<QueryClientProvider client={new QueryClient()}><TaskReview scope="test" raw="买牛奶" asTags={[]} initial={null} close={close} onSaved={vi.fn()}/></QueryClientProvider>)
  fireEvent.click(screen.getByText('同意并分析'))
  fireEvent.click(screen.getByText('返回'))
  expect(close).toHaveBeenCalledOnce()
  expect(analyze.mock.calls[0][1].aborted).toBe(true)
  view.unmount()
  resolve({items:[],ignored:[],ordered:false})
  expect(sessionStorage.length).toBe(0)
})
