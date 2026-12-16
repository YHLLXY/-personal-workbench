import { expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { repository } from '../src/lib/db'
import TaskReview from '../src/modules/overview/task-review'

vi.mock('../src/lib/db/supabase-client',()=>({
  isCloudMode:false,
  getSupabaseClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'mock'}}})}}),
}))

it('疑似漏项保留输入，不提交半批任务或自动重试',async()=>{
  const raw='明天交申请，后天取资料'
  const request=vi.fn().mockResolvedValue(Response.json({error:'missing_schedule'},{status:422}))
  const write=vi.spyOn(repository,'createTaskBatch').mockRejectedValue(new Error('unexpected'))
  vi.stubGlobal('fetch',request)
  try {
    const close=vi.fn()
    render(<QueryClientProvider client={new QueryClient()}>
      <TaskReview raw={raw} initial={null} asTags={[]} close={close} onSaved={vi.fn()}/>
    </QueryClientProvider>)
    fireEvent.click(screen.getByText('同意并分析'))
    expect((await screen.findByRole('alert')).textContent).toContain('可能漏掉了安排')
    expect(screen.getByText(raw).closest('details')?.open).toBe(true)
    expect(screen.queryByText(/创建.*项任务/)).toBeNull()
    fireEvent.click(screen.getByText('返回'))
    expect(close).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    write.mockRestore()
  }
})
