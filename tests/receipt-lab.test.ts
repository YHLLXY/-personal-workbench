// @vitest-environment node
import { sample } from './fixtures/snapshot'
import { recoveryAction } from './fixtures/recovery-action'
import { prepareLab } from './fixtures/prepare-lab'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { batchRows, receiptIds, type TaskBatch } from '../src/lib/db/task-batch'
import { SupabaseRepository } from '../src/lib/db/supabase-repository'

const {rpc} = vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('../src/lib/db/supabase-client',()=>({getSupabaseClient:()=>({rpc})}))
const a='11111111-1111-4111-8111-111111111111'
const b='22222222-2222-4222-8222-222222222222'
const start='2026-12-18T00:00:00.000Z'
const day=86400
const db=new PGlite()
const network=vi.fn(()=>{throw new Error('unexpected network')})

beforeAll(async()=>{
  await db.waitReady
  vi.stubGlobal('fetch',network)
  await prepareLab(db)
},60000)
afterAll(async()=>{vi.unstubAllGlobals();await db.close()})
beforeEach(async()=>{
  network.mockClear()
  await db.exec(`begin; insert into wb_batch.access(owner_id,writing) values('${a}',true)`)
  await login(a)
})
afterEach(async()=>{
  await db.exec('rollback')
  expect(network).not.toHaveBeenCalled()
})

async function login(uid:string){
  await db.query("select set_config('test.uid',$1,true)",[uid])
  await db.exec('set local role authenticated')
}
async function admin(statement:string){
  await db.exec('reset role; '+statement+'; set local role authenticated')
}
async function at(seconds:number){
  await admin(`update lab.clock set at_time=timestamptz '${start}'+interval '${seconds} seconds'`)
}
async function value<T>(statement:string,args:unknown[]=[]){
  const {rows}=await db.query<{v:T}>('select (select '+statement+') as v',args)
  return rows[0].v
}
const issue=()=>value<string>('public.wb_issue_batch_v2()')
const lookup=(key:string)=>value<unknown>('public.wb_lookup_batch_v2($1)',[key])
const submit=(key:string,rows:unknown)=>value<unknown>('public.wb_submit_batch_v2($1,$2::jsonb)',[key,JSON.stringify(rows)])
const count=()=>value<number>('count(*)::int from public.wb_tasks')
async function rejected(operation:()=>Promise<unknown>,reason:RegExp){
  await db.exec('savepoint attempt')
  try {await expect(operation()).rejects.toThrow(reason)}
  finally {await db.exec('rollback to attempt; release attempt')}
}

type Wire=Record<string,unknown>
// 通过当前云端仓储捕获真正的 RPC 字段，不手写另一套 taskToRow。
async function wire(key:string){
  const batch:TaskBatch={key,createdAt:start,inputs:[
    {title:'合成甲',tags:['测试标签'],focus:true,dueDate:'2026-12-19',dueTime:'10:00',
      checklist:[{id:'a',text:'步骤甲',done:false},{id:'b',text:'步骤乙',done:false}]},
    {title:'合成乙',status:'someday',priority:'low'},
  ]}
  rpc.mockResolvedValueOnce({error:new Error('captured')})
  await expect(new SupabaseRepository().createTaskBatch(batch)).rejects.toThrow('captured')
  const [name,params]=rpc.mock.calls.at(-1)!
  expect(name).toBe('wb_submit_batch_v2')
  expect(params.k).toBe(key)
  const payload:Wire[]=params.payload
  const ids=batchRows(batch).map(row=>row.id)
  expect(payload.map(row=>row.id)).toEqual(ids)
  return {payload,ids}
}

it('签发与提交分离，空登记无任务，回执仅包含有序 ID',async()=>{
  const key=await issue()
  expect(await count()).toBe(0)
  expect(await lookup(key)).toEqual({status:'pending'})
  const {payload,ids}=await wire(key)
  const answer=await submit(key,payload)
  expect(answer).toEqual({status:'created',ids})
  expect(receiptIds(key,answer)).toEqual(ids)
  expect(await lookup(key)).toEqual(answer)
  expect(await count()).toBe(2)
  await db.exec('reset role')
  const row=await value<Record<string,unknown>>('to_jsonb(r) from wb_batch.receipt r')
  expect(Object.keys(row).sort()).toEqual(['committed_at','digest','ids','issued_at','request','uid'])
  expect(JSON.stringify(row)).not.toMatch(/合成|步骤|测试标签/)
  expect(await value<number>('octet_length(digest) from wb_batch.receipt')).toBe(32)
})

it('响应丢失后核对，编辑和删除后再查或同键重放均不重建',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  await submit(key,payload)
  await db.query("update public.wb_tasks set title='改过' where id=$1",[ids[0]])
  await db.query("select public.wb_delete_item('wb_tasks',$1)",[ids[1]])
  const expected={status:'created',ids}
  expect(await lookup(key)).toEqual(expected)
  const reordered=payload.map(row=>Object.fromEntries(Object.entries(row).reverse().filter(([,v])=>v!==null)))
  expect(await submit(key,reordered)).toEqual(expected)
  expect(await count()).toBe(1)
  expect(await value<string>('title from public.wb_tasks')).toBe('改过')
})

it('两份不同确认内容争用同键，只能保留首次提交的内容与步骤顺序',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  const first=await submit(key,payload)
  for(const patch of [{title:'变更'},{tags:['变更']},{focus:false},{due_time:'10:30'},
    {checklist:[{id:ids[0]+'-0',text:'步骤乙',done:false},{id:ids[0]+'-1',text:'步骤甲',done:false}]}]){
    await rejected(()=>submit(key,[{...payload[0],...patch},payload[1]]),/conflict/)
  }
  await rejected(()=>submit(key,[...payload].reverse()),/invalid/)
  expect(await count()).toBe(2)
  expect(await lookup(key)).toEqual(first)
})

it('账号隔离、匿名、撤权及关闭写入时的只读回滚',async()=>{
  const key=await issue(), empty=await issue()
  const {payload}=await wire(key)
  const answer=await submit(key,payload)
  await rejected(()=>value('count(*) from wb_batch.receipt'),/permission denied/)
  await rejected(()=>value('wb_batch.authorize_write()'),/permission denied/)
  await login(b)
  expect(await count()).toBe(0)
  await rejected(issue,/insufficient_privilege|permission denied/)
  await rejected(()=>lookup(key),/insufficient_privilege|permission denied/)
  await rejected(()=>submit(key,payload),/insufficient_privilege|permission denied/)
  await db.exec('reset role; set local role anon')
  await rejected(issue,/permission denied/)
  await rejected(()=>lookup(key),/permission denied/)
  await rejected(()=>submit(key,payload),/permission denied/)
  await login(a)
  await admin('update wb_batch.access set writing=false')
  await rejected(issue,/insufficient_privilege|permission denied/)
  const draft=await wire(empty)
  await rejected(()=>submit(empty,draft.payload),/insufficient_privilege|permission denied/)
  expect(await lookup(key)).toEqual(answer)
  expect(await count()).toBe(2)
  await admin("update wb_batch.access set owner_id='"+b+"', writing=true")
  await rejected(()=>lookup(key),/insufficient_privilege|permission denied/)
  await login(b)
  expect(await lookup(key)).toBeNull()
  await rejected(()=>submit(key,payload),/unknown/)
  expect(await count()).toBe(0)
  await login(a)
  expect(await count()).toBe(2)
})

it.each([-1,0,1])('签发后 24 小时偏移 %i 秒，提交和只读严格分离',async offset=>{
  const key=await issue(), done=await issue()
  const {payload,ids}=await wire(key)
  const committed=await wire(done)
  const answer=await submit(done,committed.payload)
  await at(day+offset)
  if(offset<0){
    expect(await lookup(key)).toEqual({status:'pending'})
    expect(await submit(key,payload)).toEqual({status:'created',ids})
  }else{
    expect(await lookup(key)).toEqual({status:'expired'})
    await rejected(()=>submit(key,payload),/expired/)
    await rejected(()=>submit(done,committed.payload),/expired/)
  }
  expect(await count()).toBe(offset<0?4:2)
  expect(await lookup(done)).toEqual(answer)
})

it.each([-1,0,1])('签发后 7 天偏移 %i 秒，清理后原键绝不补建',async offset=>{
  const key=await issue()
  const {payload}=await wire(key)
  const answer=await submit(key,payload)
  await at(day*7+offset)
  expect(await lookup(key)).toEqual(offset<0?answer:null)
  await issue()
  await rejected(()=>submit(key,payload),offset<0?/expired/:/unknown/)
  expect(await count()).toBe(2)
  await db.exec('reset role')
  expect(await value<number>('count(*)::int from wb_batch.receipt where request=$1',[key])).toBe(offset<0?1:0)
})

it('签发响应丢失不写任务，滚动频率与有效未决上限独立',async()=>{
  for(let i=0;i<5;i++)await issue()
  await at(59)
  await rejected(issue,/quota/)
  await at(60)
  for(let i=0;i<3;i++)await issue()
  await rejected(issue,/quota/)
  await at(day)
  expect(await issue()).toBeTruthy()
  expect(await count()).toBe(0)
})

it('总存量用尽拒绝签发，过期回收后恢复',async()=>{
  await admin("insert into wb_batch.receipt(uid,issued_at) select auth.uid(),at_time-interval '48 hours' from lab.clock,generate_series(1,256)")
  await rejected(issue,/quota/)
  await at(5*day)
  expect(await issue()).toBeTruthy()
  expect(await count()).toBe(0)
})

it('从未登记的键不能创建，其他用户无可见回执',async()=>{
  const key='33333333-3333-4333-8333-333333333333'
  const {payload}=await wire(key)
  await rejected(()=>submit(key,payload),/unknown/)
  expect(await lookup(key)).toBeNull()
  expect(await count()).toBe(0)
})

it.each([
  {user_id:b},{id:'unexpected'},{priority:'urgent'},{title:' '},{status:'done'},
  {due_date:'2026-02-30'},{due_date:null,due_time:'08:00'},{due_time:'25:00'},
  {checklist:[{text:'缺失编号'}]},{tags:Array(13).fill('a')},{tags:[null]},
  {evidence:'私有输入'},{created_at:'infinity'},{focus:'true'},{sort:0.5},
])('拒绝第二行异常 %#，原键保持未提交',async patch=>{
  const key=await issue()
  const {payload}=await wire(key)
  await rejected(()=>submit(key,[payload[0],{...payload[1],...patch}]),/invalid|out of range/)
  expect(await lookup(key)).toEqual({status:'pending'})
  expect(await count()).toBe(0)
  expect(await submit(key,payload)).toMatchObject({status:'created'})
  expect(await count()).toBe(2)
})

it('第二行主键冲突导致数据库报错，第一行和回执一起回滚',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  await db.query("insert into public.wb_tasks(id,title) values($1,'已有')",[ids[1]])
  await rejected(()=>submit(key,payload),/duplicate key/)
  expect(await count()).toBe(1)
  expect(await value<string>('title from public.wb_tasks')).toBe('已有')
  expect(await lookup(key)).toEqual({status:'pending'})
  await db.query("select public.wb_delete_item('wb_tasks',$1)",[ids[1]])
  expect(await submit(key,payload)).toEqual({status:'created',ids})
  expect(await count()).toBe(2)
})

it('云端提交与查询均验证最小回执',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  const result=await submit(key,payload)
  rpc.mockResolvedValueOnce({data:result,error:null})
  await expect(new SupabaseRepository().createTaskBatch({
    key,createdAt:start,inputs:[{title:'合成甲'},{title:'合成乙'}],
  })).resolves.toEqual(ids)
  rpc.mockResolvedValueOnce({data:result,error:null})
  expect(await new SupabaseRepository().taskBatchReceipt(key)).toEqual(result)
  expect(await count()).toBe(2)
})

it('空库恢复任务与计划，第二表约束失败时由同一事务恢复两表快照，不影响另一账号',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  const original=await submit(key,payload)
  await db.query("insert into public.wb_plan_items(plan_date,task_id,title) values('2026-12-19',$1,'合成甲')",[ids[0]])
  await login(b)
  await db.exec("insert into public.wb_tasks(id,title) values('other-task','其他用户')")
  await login(a)
  // 模拟候选的单事务恢复。只在内存数据库内执行，范围仅任务和每日计划。
  const snapshot=()=>value<{tasks:Wire[],plans:Wire[]}>(`jsonb_build_object(
    'tasks',(select jsonb_agg(to_jsonb(t)-'user_id' order by id) from public.wb_tasks t),
    'plans',(select jsonb_agg(to_jsonb(p)-'user_id' order by task_id) from public.wb_plan_items p))`)
  const restore=async(data:{tasks:Wire[],plans:Wire[]})=>{
    await db.exec("select public.wb_delete_item('wb_tasks',id) from public.wb_tasks; select public.wb_delete_item('wb_plan_items',task_id,plan_date) from public.wb_plan_items")
    for(const row of data.tasks){
      await db.query(`insert into public.wb_tasks select (jsonb_populate_record(null::public.wb_tasks,
        $1::jsonb || jsonb_build_object('user_id',auth.uid()))).*`,[JSON.stringify(row)])
    }
    for(const row of data.plans){
      await db.query(`insert into public.wb_plan_items select (jsonb_populate_record(null::public.wb_plan_items,
        $1::jsonb || jsonb_build_object('user_id',auth.uid()))).*`,[JSON.stringify(row)])
    }
  }
  const backup=await snapshot()
  expect(backup.tasks).toHaveLength(2)
  expect(backup.plans).toHaveLength(1)
  expect(JSON.stringify(backup)).not.toMatch(/digest|receipt|其他用户|user_id/)
  await db.exec("select public.wb_delete_item('wb_tasks',id) from public.wb_tasks; select public.wb_delete_item('wb_plan_items',task_id,plan_date) from public.wb_plan_items")
  expect(await count()).toBe(0)
  await restore(backup)
  expect(await snapshot()).toEqual(backup)
  await rejected(()=>restore({tasks:backup.tasks.slice(0,1),plans:[...backup.plans,...backup.plans]}),/duplicate key/)
  expect(await snapshot()).toEqual(backup)
  expect(await lookup(key)).toEqual(original)
  await login(b)
  expect(await count()).toBe(1)
  expect(await value<string>('title from public.wb_tasks')).toBe('其他用户')
})

it('最小回执写入本身失败也不能留下任何任务',async()=>{
  const key=await issue()
  const {payload}=await wire(key)
  await admin('alter table wb_batch.receipt add constraint simulate_failure check (committed_at is null)')
  await rejected(()=>submit(key,payload),/simulate_failure/)
  expect(await lookup(key)).toEqual({status:'pending'})
  expect(await count()).toBe(0)
})

it('空、超限和非数组载荷都不消耗已签发批次',async()=>{
  const key=await issue()
  const {payload}=await wire(key)
  for(const bad of [null,{},[],Array(13).fill(payload[0])]){
    await rejected(()=>submit(key,bad),/invalid batch|non-array|scalar/)
    expect(await count()).toBe(0)
    expect(await lookup(key)).toEqual({status:'pending'})
  }
})

it('两组不同键分别提交，账号切换后的迟到响应不授予读取权',async()=>{
  const first=await issue(), second=await issue()
  const one=await wire(first), two=await wire(second)
  await submit(first,one.payload)
  await submit(second,two.payload)
  expect(await count()).toBe(4)
  expect(receiptIds(first,await lookup(first))).toEqual(one.ids)
  expect(()=>receiptIds(first,{status:'created',ids:two.ids})).toThrow()
  await login(b)
  await rejected(()=>lookup(first),/insufficient_privilege|permission denied/)
  expect(await count()).toBe(0)
})

it('确认前不签发，签发后仅未过期且持有冻结草稿时能提示手动重试',async()=>{
  expect(await count()).toBe(0)
  const key=await issue()
  const pending=await lookup(key)
  expect(recoveryAction(key,pending,2)).toBe('offer-original-retry')
  expect(recoveryAction(key,pending)).toBe('check-only')
  expect(recoveryAction(key,null,2)).toBe('unknown')
  await at(day)
  expect(recoveryAction(key,await lookup(key),2)).toBe('expired')
  await at(day*7)
  expect(recoveryAction(key,await lookup(key),2)).toBe('unknown')
  expect(await count()).toBe(0)
})

it('回执缺尾、乱序、跨批次、越界或夹带正文均不能作为成功',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  const response=await submit(key,payload)
  expect(recoveryAction(key,response,2)).toBe('saved')
  expect(recoveryAction(key,response)).toBe('saved')
  for(const bad of [ids.slice(0,1),[...ids].reverse(),[ids[0],ids[0]],['wrong-0','wrong-1'],
    Array.from({length:13},(_,i)=>key+'-'+i)]){
    expect(()=>recoveryAction(key,{status:'created',ids:bad},2)).toThrow()
  }
  for(const bad of [{status:'created',ids,title:'不应返回'},{status:'pending',ids},undefined,{},'created']){
    expect(()=>recoveryAction(key,bad,2)).toThrow()
  }
  expect(await count()).toBe(2)
})

it('已确认的同一批次两次提交结果一致，超过时限后仅允许查询',async()=>{
  const key=await issue()
  const {payload,ids}=await wire(key)
  const first=await submit(key,payload)
  expect(await submit(key,payload)).toEqual(first)
  expect(await count()).toBe(2)
  await at(day)
  await rejected(()=>submit(key,payload),/expired/)
  expect(receiptIds(key,await lookup(key))).toEqual(ids)
  expect(await count()).toBe(2)
})

it('手动任务不受批次写入开关影响，关闭期间保留已有任务与自己的历史回执',async()=>{
  const key=await issue()
  const {payload}=await wire(key)
  const saved=await submit(key,payload)
  await admin('update wb_batch.access set writing=false')
  await db.exec("insert into public.wb_tasks(id,title) values('manual','手动任务')")
  expect(await count()).toBe(3)
  expect(await lookup(key)).toEqual(saved)
  await rejected(()=>submit(key,payload),/insufficient_privilege|permission denied/)
  expect(await count()).toBe(3)
})

it('服务端清理后异步返回原请求仍不能写入，下一次签发使用新键',async()=>{
  const key=await issue()
  const {payload}=await wire(key)
  await at(day*7)
  const fresh=await issue()
  expect(fresh).not.toBe(key)
  await rejected(()=>submit(key,payload),/unknown/)
  expect(await lookup(key)).toBeNull()
  expect(await lookup(fresh)).toEqual({status:'pending'})
  expect(await count()).toBe(0)
})

it('分析开关、滚动窗口和私有清理不影响手动任务',async()=>{
  const claim=()=>value<boolean>('public.wb_claim_task_analysis()')
  expect(await claim()).toBe(false)
  await admin('update wb_batch.access set analysis=true')
  expect(await value('public.wb_task_ai_ready()')).toBe(true)
  for(let i=0;i<6;i++){
    await at(i*60)
    for(let j=0;j<5;j++)expect(await claim()).toBe(true)
    expect(await claim()).toBe(false)
  }
  await at(600)
  expect(await claim()).toBe(false)
  await at(day)
  expect(await claim()).toBe(true)
  await rejected(()=>value('wb_batch.cleanup()'),/permission denied/)
  const key=await issue()
  await at(day*8)
  await admin('select wb_batch.cleanup()')
  expect(await lookup(key)).toBeNull()
  await db.exec('reset role')
  expect(await value('count(*)::int from wb_batch.calls')).toBe(0)
  expect(await value('count(*)::int from wb_batch.receipt')).toBe(0)
})

it('13 表整批恢复、末表失败回滚、授权一次有效，另一账号与最小回执不变',async()=>{
  const key=await issue()
  const original=await submit(key,(await wire(key)).payload)
  await login(b)
  await db.exec("insert into public.wb_tasks(id,title) values('other','乙')")
  await login(a)
  const data=structuredClone(sample)
  data.notes[0].pinned=true
  data.papers[0].finishedAt=start
  data.studyGoals[0].completedAt=start
  data.growthActions[0].habitId=data.habits[0].id
  rpc.mockResolvedValueOnce({data:true})
  await new SupabaseRepository().importAll(data)
  const [name,{snapshot}]=rpc.mock.calls.at(-1)!
  expect(name).toBe('wb_restore_snapshot_v2')
  const restore=(body:Record<string,unknown[]>)=>value('public.wb_restore_snapshot_v2($1::jsonb,$2::jsonb)',
    [JSON.stringify(body),JSON.stringify(Object.fromEntries(Object.entries(body).map(([name,rows])=>[name,rows?.length])))])
  const allow=()=>admin("update wb_batch.access set writing=false,restore_until=clock_timestamp()+interval '5 minutes'")
  await rejected(()=>restore(snapshot),/insufficient_privilege/)
  await allow()
  await login(b)
  await rejected(()=>restore(snapshot),/insufficient_privilege/)
  await login(a)
  expect(await restore(snapshot)).toBe(true)
  await rejected(()=>restore(snapshot),/insufficient_privilege/)
  const inspect=async()=>Promise.all(Object.keys(snapshot).map(table=>value('jsonb_agg(to_jsonb(t)) from public.'+table+' t')))
  const before=await inspect()
  expect(before).toHaveLength(13)
  for(const table of before) expect(table).toHaveLength(1)
  expect(await value('pinned from public.wb_notes')).toBe(true)
  expect(await value('finished_at is not null from public.wb_papers')).toBe(true)
  expect(await value('completed_at is not null from public.wb_study_goals')).toBe(true)
  await allow()
  for(const patch of [
    {wb_tasks:[{...snapshot.wb_tasks[0],user_id:b}]},
    {wb_tasks:null},{wb_tasks:[] ,wb_growth_actions:[...snapshot.wb_growth_actions,...snapshot.wb_growth_actions]},
    {wb_folders:[{...snapshot.wb_folders[0],parent_id:'d1'}]},
    {wb_reviews:[{...snapshot.wb_reviews[0],score:99}]},
    {wb_notes:Array(10001).fill({id:'n1'})},
  ]){
    await rejected(()=>restore({...snapshot,...patch}),/restore rejected/)
    expect(await inspect()).toEqual(before)
  }
  expect(await lookup(key)).toEqual(original)
  await login(b)
  expect(await value('title from public.wb_tasks')).toBe('乙')
},30000)

it('未决批次与恢复互斥，匿名和未授权账号不可执行恢复',async()=>{
  const key=await issue()
  await admin("update wb_batch.access set writing=false,restore_until=clock_timestamp()+interval '1 minute'")
  await rejected(()=>value("public.wb_restore_snapshot_v2('{}','{}')"),/restore rejected/)
  expect(await lookup(key)).toEqual({status:'pending'})
  await db.exec('reset role; set local role anon')
  await rejected(()=>value("public.wb_restore_snapshot_v2('{}','{}')"),/permission denied/)
})
it('跨账号依赖禁止级联删除，失败不暴露内容',async()=>{
  await db.exec("insert into public.wb_habits(id,name) values('ha','甲')")
  await login(b)
  await db.exec("insert into public.wb_habit_logs(id,habit_id,log_date) values('lb','ha','2026-12-18')")
  await login(a)
  await admin("update wb_batch.access set writing=false,restore_until=clock_timestamp()+interval '1 minute'")
  rpc.mockResolvedValueOnce({data:true})
  await new SupabaseRepository().importAll(sample)
  const {snapshot,counts}=rpc.mock.calls.at(-1)![1]
  await rejected(()=>value('public.wb_restore_snapshot_v2($1::jsonb,$2::jsonb)',[JSON.stringify(snapshot),JSON.stringify(counts)]),/restore rejected/)
  expect(await value('name from public.wb_habits')).toBe('甲')
  await login(b)
  expect(await value('id from public.wb_habit_logs')).toBe('lb')
})

it('候选库九个受控入口，旧批次签名缺失，私有清理不能由应用调用', async () => {
  const roles = await db.query(`
    select p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('anon',p.oid,'execute') as anonymous,
      has_function_privilege('authenticated',p.oid,'execute') as member
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in (
      'wb_issue_batch_v2','wb_submit_batch_v2','wb_lookup_batch_v2','wb_task_ai_ready',
      'wb_claim_task_analysis','wb_restore_snapshot_v2','wb_export_snapshot','wb_merge_item','wb_delete_item','wb_create_task_batch','wb_task_batch_receipt')
    order by p.proname`)
  expect(roles.rows).toEqual(['wb_claim_task_analysis','wb_delete_item','wb_export_snapshot','wb_issue_batch_v2','wb_lookup_batch_v2','wb_merge_item',
    'wb_restore_snapshot_v2','wb_submit_batch_v2','wb_task_ai_ready'].map(proname => ({
    proname, prosecdef: !['wb_export_snapshot','wb_merge_item'].includes(proname), proconfig: ['search_path=""'], anonymous: false, member: true,
  })))
  await rejected(() => db.query('select wb_batch.cleanup()'), /permission denied/)
  await rejected(() => db.query("select public.wb_create_task_batch('old','[]')"), /does not exist/)
  expect(await count()).toBe(0)
})
