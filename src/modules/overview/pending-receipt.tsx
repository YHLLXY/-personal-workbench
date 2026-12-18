import { useQuery, useQueryClient } from '@tanstack/react-query'
import { repository } from '@/lib/db'
import { taskKeys } from './api'
import { useConfirm } from '@/components/confirm-context'

export function PendingReceipt({scope,batchKey,finish}:{scope:string;batchKey:string;finish:()=>void}) {
  const qc=useQueryClient()
  const confirm=useConfirm()
  const query=useQuery({
    queryKey:['task-batch-receipt',scope,batchKey],
    queryFn:async()=>{
      const receipt=await repository.taskBatchReceipt(batchKey)
      if (receipt?.status==='created') await qc.invalidateQueries({queryKey:taskKeys.all})
      return receipt
    },
    retry:false,refetchOnReconnect:false,networkMode:"always",gcTime:0,refetchOnWindowFocus:false,
  })
  const saved=!query.isError && query.data?.status==='created' ? query.data.ids : null
  async function dismiss(){
    if (saved || await confirm({title:'停止核对这次保存？',description:'请求可能仍在处理中。请先检查任务列表，重复创建可能产生两份任务。停止核对不会撤销保存。',confirmLabel:'已检查，停止核对'})) finish()
  }
  return <section aria-label="上次保存" className="mt-2 rounded-xl border bg-card px-3 py-2 text-sm">
    <p role="status">{query.isFetching?'正在核对是否已保存…':saved?
      '上次已创建 '+saved.length+' 项。后续编辑和删除均保留。':query.isError?
        ((query.error as {code?:string}).code==='42501'?'当前账号没有查询权限。':'暂时无法核对，请检查网络后重试。'):
        query.data?.status==='expired'?'上次批次已过期，请核对任务列表。':
        query.data?.status==='pending'?'仍在等待提交结果。离开原页面后只能核对，不会重发。':
        '暂未查到回执，请检查任务列表，勿重复创建。'}</p>
    <div className="flex gap-4">
      {!saved && <button className="min-h-11 text-primary" disabled={query.isFetching} onClick={()=>void query.refetch()}>核对保存结果</button>}
      <button className="min-h-11" disabled={query.isFetching} onClick={()=>void dismiss()}>{saved?'知道了':'停止核对'}</button>
    </div>
  </section>
}
