import { test, expect, type Page } from '@playwright/test'

test('同源双页交错快录和批量保存，冲突只接纳一次，回执与数据一致', async ({ context }) => {
  // 在空白同源页面只加载本地仓储，不启动应用、业务请求或真实会话。
  await context.route('**/local-task-test', r => r.fulfill({contentType:'text/html',body:'<title>local</title>'}))
  const tabs = await Promise.all([context.newPage(),context.newPage()])
  await Promise.all(tabs.map(tab=>tab.goto('/local-task-test')))
  const moduleUrl='/src/lib/db/local-repository.ts'
  const shared=await tabs[0].evaluate(async url=>{
    const {LocalRepository}=await import(url)
    return new LocalRepository().issueTaskBatch()
  },moduleUrl)
  const start=Date.now()+1000
  async function run(tab:Page, label:string,i=-1) {
    return tab.evaluate(async ({moduleUrl,label,shared,start,i})=>{
      const {LocalRepository}=await import(moduleUrl) as typeof import('../src/lib/db/local-repository')
      const repo=new LocalRepository()
      const stamp='2026-12-18T12:00:00.000Z'
      const batch=(key:string,title:string)=>repo.createTaskBatch({key,createdAt:stamp,inputs:[{title}]})
      if (i<0) return batch(shared,label).then(()=>true,(e:Error)=>{
        if (e.message!=='conflict') throw e
        return false
      })
      Date.now=()=>start+Math.floor(i/2)*61000
      await Promise.all([repo.createTask({title:label+'-manual-'+i}),batch(await repo.issueTaskBatch(),label+'-batch-'+i)])
      return true
    },{moduleUrl,label,shared,start,i})
  }
  const winners=await Promise.all([run(tabs[0],'A'),run(tabs[1],'B')])
  expect(winners.filter(Boolean)).toHaveLength(1)
  for(let i=0;i<10;i++) await Promise.all([run(tabs[0],'A',i),run(tabs[1],'B',i)])
  for (const tab of tabs) {
    const summary=await tab.evaluate(async ({url,shared,start})=>{
      Date.now=()=>start+5*61000
      const {LocalRepository}=await import(url) as typeof import('../src/lib/db/local-repository')
      const repo=new LocalRepository()
      const rows=await repo.listTasks()
      const ids=new Set(rows.map(row=>row.id))
      const keys=Object.keys(localStorage).filter(k=>k.startsWith('wb:batch-v2:'))
      const receipts=await Promise.all(keys.map(k=>repo.taskBatchReceipt(k.slice('wb:batch-v2:'.length))))
      return {count:rows.length,distinct:ids.size,receipts:keys.length,
        match:receipts.every(r=>r?.status==='created' && r.ids.length===1 && ids.has(r.ids[0])),
        winner:rows.find(r=>r.id===shared+'-0')?.title}
    },{url:moduleUrl,shared,start})
    expect(summary).toEqual({count:41,distinct:41,receipts:21,match:true,winner:winners[0]?'A':'B'})
  }
})
