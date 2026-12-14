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
      const ids=await repository.taskBatchReceipt(batchKey)
      if (ids) await qc.invalidateQueries({queryKey:taskKeys.all})
      return ids
    },
    retry:false,refetchOnWindowFocus:false,
  })
  async function dismiss(){
    if (query.data || await confirm({title:'停止核对这次保存？',description:'请求可能仍在处理中。请先检查任务列表，重复创建可能产生两份任务。停止核对不会撤销保存。',confirmLabel:'已检查，停止核对'})) finish()
  }
  return <section aria-label="上次保存" className="mt-2 rounded-xl border bg-card px-3 py-2 text-sm">
    <p role="status">{query.isFetching?'正在核对是否已保存…':query.data?
      '上次已创建 '+query.data.length+' 项。后续编辑和删除均保留。':query.isError?'暂时无法核对，请检查网络后重试。':'暂未查到回执，保存可能仍在进行，请勿重复创建。'}</p>
    <div className="flex gap-4">
      {!query.data && <button className="min-h-11 text-primary" disabled={query.isFetching} onClick={()=>void query.refetch()}>核对保存结果</button>}
      <button className="min-h-11" disabled={query.isFetching} onClick={()=>void dismiss()}>{query.data?'知道了':'停止核对'}</button>
    </div>
  </section>
}
