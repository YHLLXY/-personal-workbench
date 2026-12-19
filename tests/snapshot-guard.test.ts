// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { prepareLab } from './fixtures/prepare-lab'
import { sample } from './fixtures/snapshot'
import { SupabaseRepository } from '../src/lib/db/supabase-repository'
import { buildBackup, validateBackup } from '../src/lib/backup'

const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('../src/lib/db/supabase-client',()=>({getSupabaseClient:()=>({rpc})}))
const db=new PGlite()
const a='11111111-1111-4111-8111-111111111111'
const b='22222222-2222-4222-8222-222222222222'
const repo=new SupabaseRepository()

async function asUser(uid:string) {
  await db.query("select set_config('test.uid',$1,true)",[uid])
  await db.exec('set local role authenticated')
}
async function allow(){
  await db.exec("reset role; update wb_batch.access set restore_until=clock_timestamp()+interval '2 minutes'; set local role authenticated")
}
async function val(sql:string,params:unknown[]=[]){
  return (await db.query<{v:unknown}>('select '+sql+' as v',params)).rows[0].v
}
async function deny(sql:string){
  await db.exec('savepoint guard')
  try {await expect(db.exec(sql)).rejects.toMatchObject({code:'42501'})}
  finally {await db.exec('rollback to guard')}
}
beforeAll(async()=>{await prepareLab(db)},60000)
afterAll(async()=>{await db.close()})
beforeEach(async()=>{
  await db.exec(`begin; insert into wb_batch.access(owner_id) values('${a}')`)
  await asUser(a)
  rpc.mockReset().mockImplementation(async(name,p)=>{
    if(name==='wb_export_snapshot')return {data:await val('public.wb_export_snapshot()')}
    if(name==='wb_delete_item')return {data:await val('public.wb_delete_item($1,$2,$3)',[p.kind,p.item_id,p.day_key])}
    if(name==='wb_merge_item')return {data:await val('public.wb_merge_item($1,$2::jsonb)',[p.kind,JSON.stringify(p.item)])}
    if(name==='wb_restore_snapshot_v2')return {data:await val('public.wb_restore_snapshot_v2($1::jsonb,$2::jsonb)',[JSON.stringify(p.snapshot),JSON.stringify(p.counts)])}
    throw Error('unexpected RPC')
  })
})
afterEach(async()=>{await db.exec('rollback')})

it('本人单快照跨过 REST 页边界，另一用户不可见，超限不截断',async()=>{
  await asUser(b)
  await db.exec("insert into wb_tasks(id,title) values('private','乙')")
  await asUser(a)
  let prev=0
  for(const n of [999,1000,1001,10000,10001]){
    await db.query("insert into wb_tasks(id,title) select 't'||g,'甲' from generate_series($1::int,$2::int) g",[prev+1,n])
    prev=n
    if(n>10000){await expect(repo.exportAll()).rejects.toThrow('snapshot limit');break}
    const rows=await repo.exportAll()
    expect(rows.tasks).toHaveLength(n)
    expect(new Set(rows.tasks.map(r=>r.id)).size).toBe(n)
    expect(rows.tasks.every(r=>r.title==='甲')).toBe(true)
    expect(validateBackup(buildBackup(rows,'cloud')).ok).toBe(true)
  }
  expect(rpc).toHaveBeenCalledTimes(5)
},60000)

it('超 8 MiB 的单条记录不生成半份备份',async()=>{
  await db.exec("insert into wb_notes(id,content) values('big',repeat('x',8388609))")
  await expect(repo.exportAll()).rejects.toThrow('snapshot limit')
},30000)

it('13 表 A → B → A 逐列恢复，计数错误与旧恢复入口不能覆盖',async()=>{
  await allow()
  await repo.importAll(sample)
  await db.exec("update wb_notes set tag='记录';update wb_papers set file_url='合成';update wb_tasks set focus_date='2026-01-01'")
  const original=await val('public.wb_export_snapshot()') as {snapshot:Record<string,unknown[]>}
  expect(Object.values(original.snapshot).map(rows=>rows.length)).toEqual(Array(13).fill(1))
  expect(JSON.stringify(original)).not.toContain('user_id')
  const file=validateBackup(JSON.parse(JSON.stringify(buildBackup(await repo.exportAll(),'cloud'))))
  if(!file.ok)throw Error('invalid export')
  await allow()
  await deny("select public.wb_restore_snapshot('{}')")
  await db.exec('savepoint mismatch')
  await expect(db.query("select public.wb_restore_snapshot_v2($1::jsonb,'{}')",[JSON.stringify(original.snapshot)])).rejects.toThrow('restore rejected')
  await db.exec('rollback to mismatch')
  expect(await val('public.wb_export_snapshot()')).toEqual(original)
  const next=structuredClone(file.tables)
  next.tasks[0].title='B'
  await repo.importAll(next)
  expect((await repo.exportAll()).tasks[0].title).toBe('B')
  await allow()
  await repo.importAll(file.tables)
  expect(await val('public.wb_export_snapshot()')).toEqual(original)
})

it('旧客户端的清表和含主键赋值的合并被拒，正常编辑、删除和撤销不互相覆盖',async()=>{
  const {snapshot}=await val('public.wb_export_snapshot()') as {snapshot:Record<string,unknown[]>}
  for(const name of Object.keys(snapshot)){
    const key=name==='wb_plan_items'?'task_id':'id'
    await deny(`delete from public.${name} where ${key}<>''`)
    await deny(`update public.${name} set ${key}=${key}`)
  }
  for(let n=1;n<=2;n++){
    await db.query("insert into wb_tasks(id,title) values($1,'原文')",['t'+n])
    await deny("delete from wb_tasks where id<>''")
    await deny("insert into wb_tasks(id,title) values('t1','旧') on conflict(id) do update set id=excluded.id,title=excluded.title")
  }
  const task=(await repo.exportAll()).tasks.find(t=>t.id==='t1')!
  await asUser(b)
  await repo.deleteTask('t1')
  await asUser(a)
  expect((await repo.exportAll()).tasks).toHaveLength(2)
  await repo.deleteTask(task.id)
  expect((await repo.exportAll()).tasks).toHaveLength(1)
  await repo.restoreTask(task)
  await db.exec("update wb_tasks set title='已编辑' where id='t1'")
  expect((await repo.restoreTask(task)).title).toBe('已编辑')
  expect((await repo.exportAll()).tasks).toHaveLength(2)
})

it('复盘、打卡、计划局部合并，子树归档和习惯解绑在真实 SQL 中生效',async()=>{
  await allow()
  await repo.importAll(sample)
  await repo.setHabitLog('h1','2026-08-05',4)
  expect((await repo.exportAll()).habitLogs[0]).toMatchObject({id:'l1',count:4})
  const plan=await repo.upsertPlanItem({taskId:'t1',planDate:'2026-08-05',amount:3})
  expect(plan).toMatchObject({title:'写完计划',amount:3})
  await repo.deletePlanItem('2026-08-05','t1')
  const review=await repo.upsertReview('2026-08-05',{mood:2})
  expect(review).toMatchObject({id:'r1',mood:2,score:7})
  await db.exec("insert into wb_folders(id,name,parent_id) values('child','子','d1');update wb_papers set folder_id='child'")
  await repo.deleteFolder('d1')
  await repo.deleteHabit('h1')
  const after=await repo.exportAll()
  expect(after).toMatchObject({planItems:[],folders:[],habits:[],habitLogs:[]})
  expect(after.papers[0].folderId).toBeNull()
  expect(after.growthActions[0].habitId).toBeNull()
})

it('跨用户引用时不得级联删除，匿名不能调用新入口',async()=>{
  await db.exec("insert into wb_habits(id,name) values('ha','甲');insert into wb_folders(id,name) values('fa','甲')")
  await asUser(b)
  await db.exec("insert into wb_habit_logs(id,habit_id,log_date) values('lb','ha','2026-12-18');insert into wb_folders(id,name,parent_id) values('fb','乙','fa')")
  await asUser(a)
  await deny("select wb_delete_item('wb_habits','ha')")
  await deny("select wb_delete_item('wb_folders','fa')")
  await deny("select wb_delete_item('wb_tasks;','ha')")
  await asUser(b)
  const other=await repo.exportAll()
  expect(other.habitLogs).toHaveLength(1)
  expect(other.folders).toHaveLength(1)
  await db.exec('reset role;set local role anon')
  for(const call of ['wb_export_snapshot()', "wb_delete_item('wb_tasks','ha')", "wb_merge_item('wb_tasks','{}')","wb_restore_snapshot_v2('{}','{}')"])await deny('select '+call)
})
