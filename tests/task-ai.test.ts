import { afterEach, expect, it, vi } from 'vitest'
import handler, { validateAnalysis } from '../api/task-ai'
import { analyze, draftOf, draftTask, type Candidate } from '../src/modules/overview/task-analysis'
import { LocalRepository } from '../src/lib/db/local-repository'

const {auth,rpc}=vi.hoisted(()=>({auth:vi.fn(),rpc:vi.fn()}))
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getUser:auth},rpc})}))
const text='明天提交报告 #学习，海报不用做'
const example:Candidate={title:'提交报告',date:'2026-12-14',time:null,priority:'high',focus:'suggest',someday:false,uncertain:false,tags:['学习'],steps:['核对数据','提交'],evidence:'明天提交报告 #学习'}
const data={items:[example],ordered:false,ignored:['海报不用做']}
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetAllMocks()})

it('仅建议不点星，明确井号覆盖推断，忽略项不入库',()=>{
  expect(validateAnalysis(data,text)).toEqual(data)
  const candidate=draftOf(example,null,'2026-12-13',[])
  expect(draftTask(candidate)).toMatchObject({focus:false,dueDate:'2026-12-14',priority:'high',tags:['学习']})
  expect(draftOf({...example,evidence:'做事#低优先级#焦点'},null,'2026-12-13',[])).toMatchObject({priority:'low',focus:true})
  expect(validateAnalysis({...data,items:[{...example,focus:'explicit'}]},text)?.items[0].focus).toBe('suggest')
})
it.each([{date:'2026-02-30'},{time:'25:00'},{priority:'p1'},{focus:true},{steps:Array(13).fill('a')},{id:'123'},{evidence:'非原文'},{someday:true}])('拒绝非法模型结果 %o',bad=>{
  expect(validateAnalysis({...data,items:[{...example,...bad}]},text)).toBeNull()
})
function setup() {
  vi.stubEnv('TASK_AI_USER_ID','u1');vi.stubEnv('TASK_AI_ENABLED','true')
  vi.stubEnv('LLM_API_KEY','fake');vi.stubEnv('LLM_BASE_URL','https://api.deepseek.com')
  vi.stubEnv('VITE_SUPABASE_URL','https://testing.invalid');vi.stubEnv('VITE_SUPABASE_ANON_KEY','fake')
  auth.mockResolvedValue({data:{user:{id:'u1'}}})
  rpc.mockResolvedValue({data:true})
  const fetcher=vi.fn()
  vi.stubGlobal('fetch',fetcher)
  return fetcher
}
async function send(token='Bearer test',input=text) {
  const res={status:vi.fn().mockReturnThis(),json:vi.fn(),setHeader:vi.fn()}
  await handler({method:'POST',headers:{authorization:token},body:{text:input,localDate:'2026-12-13',localTime:'10:20',timezone:'Asia/Shanghai',selected:null,unrelated:'private'}} as never,res as never)
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store')
  return res
}
it('配置、身份、配额均在模型请求前验证',async()=>{
  const fetcher=setup()
  expect((await send('')).status).toHaveBeenCalledWith(401)
  auth.mockResolvedValueOnce({data:{user:{id:'other'}}})
  expect((await send()).status).toHaveBeenCalledWith(403)
  rpc.mockResolvedValue({data:false})
  expect((await send()).status).toHaveBeenCalledWith(429)
  vi.stubEnv('LLM_BASE_URL','https://invalid.example')
  expect((await send()).status).toHaveBeenCalledWith(503)
  vi.stubEnv('TASK_AI_ENABLED','false')
  expect((await send()).status).toHaveBeenCalledWith(503)
  expect(fetcher).not.toHaveBeenCalled()
})
it('仅发送白名单字段，一次分析无任务写入，截断不重试',async()=>{
  const fetcher=setup()
  for(const finish_reason of ['stop','length']) {
    fetcher.mockResolvedValueOnce(Response.json({choices:[{finish_reason,message:{content:JSON.stringify(data)}}]}))
    const res=await send()
    if(finish_reason==='stop') expect(res.json).toHaveBeenCalledWith(data)
    else expect(res.status).toHaveBeenCalledWith(422)
  }
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[0][1].body).not.toContain('unrelated')
  expect(rpc.mock.calls).toEqual([['wb_claim_task_analysis'],['wb_claim_task_analysis']])
})
it('批次保存后备份再恢复，子项保留',async()=>{
  localStorage.clear()
  const repo=new LocalRepository()
  const batch={key:await repo.issueTaskBatch(),createdAt:new Date().toISOString(),inputs:[draftTask(draftOf(example,null,'2026-12-13',[]))]}
  await repo.createTaskBatch(batch)
  const rows=await repo.listTasks()
  const backup=await repo.exportAll()
  localStorage.clear()
  await repo.importAll(backup)
  expect(await repo.listTasks()).toEqual(rows)
})

it('明确否定焦点时，井号和模型均不能重新点星',()=>{
  const evidence='交报告 #焦点，但不要设为焦点'
  const result=validateAnalysis({items:[{...example,evidence,focus:'explicit'}],ordered:false,ignored:[]},evidence)!
  expect(draftOf(result.items[0] as Candidate,null,'2026-12-14',[])).toMatchObject({focus:false,suggest:false})
})

it.each([
  ['整理素材 #焦点，但不要设为焦点。','整理素材 #焦点'],
  ['例句是“明天买牛奶 #焦点”。我只需要整理例句。','例句是“明天买牛奶 #焦点”。我只需要整理例句。'],
])('片段缺少否定或包含引文，不能从原文重新点星 %s',(raw,evidence)=>{
  const parsed=validateAnalysis({items:[{...example,evidence,focus:'explicit'}],ordered:false,ignored:[]},raw)!
  expect(draftOf(parsed.items[0] as Candidate,null,'2026-12-14',[])).toMatchObject({focus:false,suggest:false})
})
it('模型重复返回属性时，普通标签只保留用户的分类',()=>{
  const item={...example,evidence:'周三交报告 ＃重要＃焦点 #课程',tags:['重要','焦点','课程']}
  expect(draftOf(item,null,'2026-12-14',[])).toMatchObject({tags:'课程',priority:'high',focus:true})
  expect(draftOf(item,null,'2026-12-14',['焦点'])).toMatchObject({tags:'焦点，课程',focus:false})
})

it.each([
  ['今天不买纸 #焦点，换成借书','今天不买纸 #焦点','借书','2026-12-13'],
  ['今天不买纸，改为明天借书','今天不买纸','明天借书','2026-12-14'],
  ['今天不买纸，借书也取消','今天不买纸，借书也取消',null,null],
] as const)('替换规则随请求发送，预览仅保留有效动作 %s',async(raw,ignored,evidence,date)=>{
  const fetcher=setup()
  const items=evidence?[{...example,title:'借书',evidence,date,focus:'none',tags:[],steps:[]}]:[]
  const preview={items,ordered:false,ignored:[ignored]}
  fetcher.mockResolvedValueOnce(Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(preview)}}]}))
  const res=await send(undefined,raw)
  const prompt=JSON.parse(fetcher.mock.calls[0][1].body).messages[0].content
  expect(prompt).toMatch(/换成.*改为.*替代/)
  expect(prompt).toContain('共享日期')
  expect(res.json).toHaveBeenCalledWith(preview)
  const drafts=res.json.mock.calls[0][0].items.map((item:Candidate)=>draftTask(draftOf(item,null,'2026-12-13',[])))
  expect(drafts).toEqual(date?[expect.objectContaining({title:'借书',dueDate:date,focus:false,tags:[]})]:[])
})

it.each([
  ['今天不去游泳，换成散步。','散步',null,null,'2026-12-31',null],
  ['今天取消晨跑，改为散步','改为散步','2027-01-04','11:30','2026-12-31',null],
  ['明天不去游泳，换成散步','散步',null,null,'2027-01-01',null],
  ['今天不去游泳，改为后天散步','散步',null,null,'2027-01-02',null],
  ['明天取消晨跑，换成今天散步','今天散步','2027-01-01',null,'2026-12-31',null],
  ['明天不去游泳，改为周日散步','周日散步','2027-01-03',null,'2027-01-03',null],
  ['今天不去游泳，换成明天 15:00 散步','明天 15:00 散步','2027-01-01','15:00','2027-01-01','15:00'],
  ['今天不去游泳。换成散步','散步',null,null,null,null],
  ['今天不去游泳，换成散步。下周另约','散步',null,null,null,null],
  ['今天不去游泳，换成有空散步','有空散步',null,null,null,null],
  ['今天不去游泳，换成哪天散步','哪天散步',null,null,null,null],
  ['今天不去游泳，换成过几天散步','过几天散步',null,null,null,null],
] as const)('仅对明确替换安排校准相对日期，不能凭空加时间 %s',(raw,evidence,date,time,want,clock)=>{
  const item={...example,evidence,title:'散步',date,time}
  const result=validateAnalysis({items:[item],ordered:false,ignored:[raw.split(/[，。]/)[0]]},raw,'2026-12-31')!
  expect(result.items[0]).toMatchObject({date:want,time:clock})
  if(want)expect(draftTask(draftOf(result.items[0] as Candidate,'2027-01-09','2026-12-31',[]))).toMatchObject({dueDate:want,dueTime:clock})
})
it('真正的分析入口使用请求中的本地日，校准后不继承选中日期',async()=>{
  const fetcher=setup()
  const raw='今天不买纸，换成借书。'
  const item={...example,title:'借书',date:null,evidence:'借书',focus:'none',steps:[],tags:[]}
  const preview={items:[item],ignored:['今天不买纸'],ordered:false}
  fetcher.mockResolvedValueOnce(Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(preview)}}]}))
  const res=await send(undefined,raw)
  expect(res.json.mock.calls[0][0].items[0].date).toBe('2026-12-13')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it.each([true,false])('禁止无提示地截取前十二项，步骤模式 %s',async steps=>{
  const entries=Array.from({length:13},(_,i)=>'办理'+i)
  const input=(steps?'制作，按以下十三步操作：':'')+entries.join('、')
  const items=steps?[{...example,steps:entries.slice(0,12)}]:entries.slice(0,12).map(evidence=>({...example,evidence}))
  const content=JSON.stringify({items,ignored:[],ordered:false})
  setup().mockResolvedValue(Response.json({choices:[{finish_reason:'stop',message:{content}}]}))
  const res=await send('Bearer test',input)
  expect(res.status).toHaveBeenCalledWith(422)
  expect(res.json).toHaveBeenCalledWith({error:'overflow'})
})

it.each([
  ['有空再修单车',true],['后天归还门卡',true],['后天归还门卡',false],
  ['后天不用归还门卡',false],['“后天归还门卡”',false],['后天是休息日',false],
] as const)('排期遗漏核对 %s 拦截 %s',async (part,blocked)=>{
  const input=part+'，'+example.evidence
  const ignored=part==='后天归还门卡' && !blocked ? [part] : []
  const content=JSON.stringify({...data,ignored})
  const fetcher=setup().mockResolvedValue(Response.json({choices:[{finish_reason:'stop',message:{content}}]}))
  const res=await send(undefined,input)
  expect(fetcher).toHaveBeenCalledTimes(1)
  if(blocked){
    expect(res.status).toHaveBeenCalledWith(422)
    expect(res.json).toHaveBeenCalledWith({error:'missing_schedule'})
  }else expect(res.json).toHaveBeenCalledWith({...data,ignored})
})

it.each([
  ['今晚 23:50 锁门','明天 00:10 关水泵',false],
  ['先完成校对','再交稿',true],
  ['不用按顺序，先买花','再读书也行',false],
  ['申请门禁','审批通过后才能领钥匙',true],
  ['读书','另买水果',false],
  ['准备采访','写提纲',false],
] as const)('仅在原文支持任务先后时展示顺序 %s', (a,b,want)=>{
  const items=[a,b].map(evidence=>({...example,evidence,title:evidence,steps:[],tags:[],date:null}))
  const raw=a+'，'+b+'。引用“先申请再出行”'
  const result=validateAnalysis({items,ordered:true,ignored:['先申请再出行']},raw)!
  expect(result.ordered).toBe(want)
  expect(result.items).toHaveLength(2)
})
it('单一成果中的步骤不会变成多个任务的前置提示',()=>{
  const item={...example,evidence:'先核对数据再提交报告'}
  const result=validateAnalysis({items:[item],ordered:true,ignored:[]},item.evidence)!
  expect(result.ordered).toBe(false)
  expect(result.items[0].steps).toEqual(example.steps)
})
it('混合优先级的批次导出恢复后按编号核验原批次，保留用户任务字段',async()=>{
  localStorage.clear()
  const repo=new LocalRepository()
  const batch={key:await repo.issueTaskBatch(),createdAt:'2026-12-18T12:00:00.000Z',inputs:[
    {title:'一',priority:'low' as const,tags:['原稿'],focus:true,dueDate:'2026-12-20',dueTime:'09:20',checklist:[{id:'a',text:'整理',done:false}]},
    {title:'二',priority:'high' as const},
  ]}
  await repo.createTaskBatch(batch)
  const rows=await repo.listTasks()
  const {buildBackup,validateBackup}=await import('../src/lib/backup')
  const json=JSON.stringify(buildBackup(await repo.exportAll(),'local'))
  expect(json).not.toMatch(/receipt|digest|access_token|evidence|refresh_token|api_key/i)
  const check=validateBackup(JSON.parse(json))
  if(!check.ok) throw Error('backup invalid')
  localStorage.clear()
  await repo.importAll(check.tables)
  await expect(repo.createTaskBatch(batch)).rejects.toThrow('unknown')
  expect(await repo.listTasks()).toEqual(rows)
  expect(await repo.listTasks()).toHaveLength(2)
  expect(await repo.taskBatchReceipt(batch.key)).toBeNull()
  await expect(repo.createTaskBatch({...batch,inputs:[{title:'不同'}]})).rejects.toThrow()
})

it('离线点击分析不请求会话或模型',async()=>{
  vi.stubGlobal('navigator',{onLine:false})
  const send=vi.fn()
  vi.stubGlobal('fetch',send)
  await expect(analyze({},new AbortController().signal)).rejects.toThrow('当前离线')
  expect(send).not.toHaveBeenCalled()
})
it('备份恢复保留完成状态和已完成步骤，不把回执带到新设备',async()=>{
  const repo=new LocalRepository()
  localStorage.clear()
  await repo.createTaskBatch({key:await repo.issueTaskBatch(),createdAt:new Date().toISOString(),inputs:[draftTask(draftOf(example,null,'2026-12-13',[]))]})
  const [task]=await repo.listTasks()
  const done=await repo.updateTask(task.id,{status:'done',checklist:task.checklist?.map(s=>({...s,done:true}))})
  const {buildBackup,validateBackup}=await import('../src/lib/backup')
  const backup=validateBackup(JSON.parse(JSON.stringify(buildBackup(await repo.exportAll(),'local'))))
  if (!backup.ok) throw Error('backup rejected')
  localStorage.clear()
  await repo.importAll(backup.tables)
  expect(await repo.listTasks()).toEqual([done])
  expect(await repo.taskBatchReceipt(task.id.slice(0,-2))).toBeNull()
})

it('回退时仅关闭服务端开关也会在鉴权和计费之前拒绝请求',async()=>{
  const fetcher=setup()
  vi.stubEnv('TASK_AI_ENABLED','false')
  expect((await send()).status).toHaveBeenCalledWith(503)
  expect(auth).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})
