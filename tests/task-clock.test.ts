import {expect,it} from 'vitest'
import {validateAnalysis} from '../api/task-ai'
import {draftOf,draftTask,type Candidate} from '../src/modules/overview/task-analysis'

function item(evidence:string):Candidate {
  return {evidence,title:'办理',date:'2026-12-15',time:null,someday:false,uncertain:false,priority:'medium',focus:'none',tags:[],steps:[]}
}
function parse(text:string,items=[item(text)],ignored:string[]=[]){
  return validateAnalysis({items,ignored,ordered:false},text)!.items as Candidate[]
}
it.each([
  ['今天 18:20 取快递','18:20'],['明天零点十分上传文件','00:10'],['明天上午九点面试','09:00'],
  ['明天下午三点半开会','15:30'],['今晚八点读书','20:00'],['早上七点零五分出门','07:05'],
])('保留原文时刻 %s',(text,time)=>{
  const [candidate]=parse(text)
  expect(candidate.time).toBe(time)
  expect(draftTask(draftOf(candidate,null,'2026-12-14',[])).dueTime).toBe(time)
})
it('各自绑定时间，不能借用邻句',()=>{
  const clauses=['明早 8 点开组会','后天下午 3 点做演示','买书']
  expect(parse(clauses.join('，'),clauses.map(item)).map(t=>t.time)).toEqual(['08:00','15:00',null])
})
it.each(['晚上八点或九点开会','上午九点左右开会','明早八点到九点读书','今天 25:00 开会','明早八点半以后开会'])('不猜测 %s',text=>{
  expect(parse(text)[0]).toMatchObject({time:null,uncertain:true})
})
it('冲突需核对，日期不明或将来不强加时刻',()=>{
  const text='明早八点取书'
  expect(parse(text,[{...item(text),time:'09:00'}])[0].uncertain).toBe(true)
  for(const patch of [{uncertain:true},{someday:true}]){
    expect(parse(text,[{...item(text),date:null,...patch}])[0].time).toBeNull()
  }
})
it('只保留引号外指令，不复活已忽略内容',()=>{
  const quote='“明早八点买牛奶 #焦点”',action='整理例句'
  expect(parse(quote+'。我只需要'+action,[{...item(action),date:null}],[quote])).toMatchObject([{time:null,date:null,focus:'none'}])
  expect(parse(quote,[],[quote])).toEqual([])
})
it.each(['整理一点建议','写三点总结','把第一点写清楚'])('普通数量不触发时间审核 %s',text=>{
  expect(parse(text)[0]).toMatchObject({time:null,uncertain:false})
})
it('模型只给出动作时，唯一的同句前缀仍有效',()=>{
  expect(parse('明天上午九点面试。',[item('面试')])[0].time).toBe('09:00')
  expect(parse('明天上午九点开会，面试。',[item('面试')])[0].time).toBeNull()
  expect(parse('上午九点面试，下午三点面试。',[item('面试')])[0].uncertain).toBe(true)
})
it('不从引号、取消句或切断的时间片段恢复',()=>{
  expect(parse('“上午九点面试”',[item('面试')])[0].time).toBeNull()
  expect(parse('取消上午九点面试',[item('面试')])[0].time).toBeNull()
  expect(parse('上午九点半面试',[item('上午九点')])[0].time).toBeNull()
})

it('同句并列无独立排期时要求核对',()=>{
  const tasks=parse('上午九点开会然后写报告',[item('开会'),item('写报告')])
  expect(tasks.every(t=>t.uncertain && !t.time)).toBe(true)
})
it('将来与具体日期分开，并按原文顺序展示',()=>{
  const a='以后再看摄影课',b='明天 10:00 去借镜头'
  expect(parse(a+'，'+b,[item(b),item(a)])).toMatchObject([{evidence:a,someday:true,date:null,time:null},{evidence:b,someday:false,time:'10:00'}])
})
it('模糊时段需要确认',()=>{
  expect(parse('这阵子找个下午参观美术馆')[0]).toMatchObject({date:null,time:null,uncertain:true})
})

it.each([
  ['明天上午九点面试','2026-12-15',false],
  ['明天上午九点面试','2026-12-16',true],
  ['明天上午九点面试？','2026-12-15',true],
  ['明天上午九点面试，可能推迟','2026-12-15',true],
] as const)('明确日与验证日期一致才能解除核对 %s %s',(text,date,uncertain)=>{
  const data={items:[{...item('面试'),date,uncertain:true}],ignored:[],ordered:false}
  const candidate=validateAnalysis(data,text,'2026-12-14')!.items[0] as Candidate
  expect(candidate.uncertain).toBe(uncertain)
  if(!uncertain)expect(draftTask(draftOf(candidate,'2026-12-18','2026-12-14',[]))).toMatchObject({dueTime:'09:00',dueDate:'2026-12-15'})
})

it('模型声称确定但第二项相对日错误时，禁止沿用选日或静默创建',()=>{
  const first='以后再听讲座',second='明天 10:00 取设备'
  const items=[item(first),{...item(second),date:'2026-12-17',time:'10:00'}]
  const result=validateAnalysis({items,ignored:[],ordered:false},first+'，'+second,'2026-12-14')!
  expect(result.items[0]).toMatchObject({someday:true,date:null})
  expect(draftOf(result.items[1] as Candidate,'2026-12-18','2026-12-14',[])).toMatchObject({uncertain:true,date:null,time:null})
})

it.each([
  {date:null,someday:false},{date:'2027-01-02',someday:false},{date:null,someday:true},
])('跨年无时刻错日或漏日不继承选日 %o',patch=>{
  const evidence='明天交材料'
  const data={items:[{...item(evidence),...patch}],ignored:[],ordered:false}
  const candidate=validateAnalysis(data,evidence,'2026-12-31')!.items[0] as Candidate
  expect(draftOf(candidate,'2027-01-08','2026-12-31',[])).toMatchObject({uncertain:true,date:null,time:null,someday:false,inherited:false})
})
it('倒序返回时将来焦点与闰日排期分别保留',()=>{
  const a='有空再整理书架 #焦点',b='后天领取证件'
  const items=[{...item(b),date:'2028-02-29'},item(a)]
  const result=validateAnalysis({items,ignored:[],ordered:false},a+'；'+b,'2028-02-27')!
  expect(result.items.map(i=>draftTask(draftOf(i as Candidate,'2028-03-01','2028-02-27',[])))).toMatchObject([
    {status:'someday',focus:true,dueDate:null},{status:'todo',focus:false,dueDate:'2028-02-29'},
  ])
})
