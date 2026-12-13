import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { repository } from '../src/lib/db'
import { todayStr, type Task } from '../src/lib/db/types'
import { useTaskActions } from '../src/modules/overview/use-task-actions'
import { useTasks } from '../src/modules/overview/api'
import { usePlanItems } from '../src/modules/overview/day-plan-api'
import { shiftDate } from '../src/lib/day-plan'
import { toast } from 'sonner'

const today=todayStr()
const steps=[{id:'a',text:'写',done:true},{id:'b',text:'交',done:false}]
const done=steps.map(x=>({...x,done:true}))
const repeat={freq:'daily' as const,interval:1,anchor:'due' as const}
const qc=new QueryClient({defaultOptions:{queries:{retry:false}}})
function actions(){
  return renderHook(()=>{
    useTasks()
    usePlanItems()
    return useTaskActions()
  },{wrapper:({children})=><QueryClientProvider client={qc}>{children}</QueryClientProvider>}).result
}
const make=async (p:Partial<Task>={})=>repository.createTask({title:'提交',checklist:steps,dueDate:today,goalId:'g',progressAmount:5,...p})
beforeEach(()=>{localStorage.clear();qc.clear();vi.restoreAllMocks()})

it('最后一勾只记一次目标量，跨入口并发不会重复完成。撤销只退当前一步',async()=>{
  const task=await make()
  const a=actions(),b=actions()
  const write=vi.spyOn(repository,'updateTask')
  await act(async()=>{
    const results=await Promise.allSettled([a.current.editSteps(task,done),b.current.editSteps(task,done)])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
  })
  expect(write).toHaveBeenCalledTimes(1)
  const [finished]=await repository.listTasks()
  expect(finished).toMatchObject({status:'done',checklist:done})
  expect(await repository.listPlanItems()).toMatchObject([{goalId:'g',amount:5,doneAt:finished.completedAt}])
  await act(async()=>a.current.editSteps(finished,steps))
  expect(await repository.listTasks()).toMatchObject([{status:'todo',checklist:steps}])
  expect(await repository.listPlanItems()).toMatchObject([{doneAt:null}])
})

it('新建已勾完的重复清单只推进一期，保留模板，重开取原计划日',async()=>{
  const a=actions()
  const date=shiftDate(today,-4)
  await act(async()=>{await a.current.submitForm(null,{title:'提交',dueDate:date,repeat,status:'doing',checklist:done},steps)})
  const [finished]=await repository.listTasks()
  expect(finished.status).toBe('doing')
  expect(finished.checklist?.every(x=>!x.done)).toBe(true)
  expect(finished.completedAt).toBeTruthy()
  expect(await repository.listPlanItems()).toMatchObject([{planDate:date,doneAt:finished.completedAt}])
  await act(async()=>a.current.editSteps(finished,steps))
  expect(await repository.listTasks()).toMatchObject([{dueDate:date,completedAt:null,checklist:steps}])
})

it('统计失败只重试统计，不能再次推进重复任务',async()=>{
  const task=await make({repeat})
  const warn=vi.spyOn(toast,'warning')
  const update=vi.spyOn(repository,'updateTask')
  vi.spyOn(repository,'upsertPlanItem').mockRejectedValueOnce(new Error('offline'))
  const a=actions()
  await act(async()=>a.current.editSteps(task,done))
  expect(await repository.listPlanItems()).toHaveLength(0)
  const action=warn.mock.calls[0][1]?.action
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('缺少操作按钮')
  await act(async()=>action.onClick({} as React.MouseEvent<HTMLButtonElement>))
  expect(update).toHaveBeenCalledTimes(1)
  expect(await repository.listPlanItems()).toMatchObject([{amount:5,planDate:today}])
})

it('新建全勾保存后撤销，保留父任务并还原最后一勾',async()=>{
  const success=vi.spyOn(toast,'success')
  const a=actions()
  await act(async()=>{await a.current.submitForm(null,{title:'新建',checklist:done,status:'todo',dueDate:null},steps)})
  const action=success.mock.calls[0][1]?.action
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('缺少操作按钮')
  await act(async()=>action.onClick({} as React.MouseEvent<HTMLButtonElement>))
  await waitFor(async()=>expect(await repository.listTasks()).toMatchObject([{status:'todo',dueDate:null,completedAt:null,checklist:steps}]))
  expect(await repository.listPlanItems()).toMatchObject([{doneAt:null}])
})

it('删成空清单不完成，改名不回溯完成旧清单',async()=>{
  const task=await make({checklist:done})
  const a=actions()
  await act(async()=>a.current.editSteps(task,done.map(c=>({...c,text:'改名'}))))
  await act(async()=>a.current.editSteps((await repository.listTasks())[0],[]))
  expect(await repository.listTasks()).toMatchObject([{status:'todo',checklist:[]}])
  expect(await repository.listPlanItems()).toHaveLength(0)
})
