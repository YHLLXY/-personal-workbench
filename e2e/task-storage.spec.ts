import { test, expect, type Page } from '@playwright/test'

test('同源双页交错快录和批量保存，冲突只接纳一次，回执与数据一致', async ({ context }) => {
  // 在空白同源页面只加载本地仓储，不启动应用、业务请求或真实会话。
  await context.route('**/local-task-test', r => r.fulfill({contentType:'text/html',body:'<title>local</title>'}))
  const tabs = await Promise.all([context.newPage(),context.newPage()])
  await Promise.all(tabs.map(tab=>tab.goto('/local-task-test')))
  const moduleUrl='/src/lib/db/local-repository.ts'
  async function run(tab:Page, label:string) {
    return tab.evaluate(async ({moduleUrl,label})=>{
      const {LocalRepository}=await import(moduleUrl) as typeof import('../src/lib/db/local-repository')
      const repo=new LocalRepository()
      const stamp='2026-12-18T12:00:00Z'
      const batch=(key:string,title:string)=>repo.createTaskBatch({key,createdAt:stamp,inputs:[{title}]})
      const conflict=await batch('shared-key',label).then(()=>true,(e:Error)=>{
        if (e.message!=='批次已变化') throw e
        return false
      })
      for (let i=0;i<10;i++) {
        await Promise.all([repo.createTask({title:label+'-manual-'+i}),batch('batch-'+label+'-'+i,label+'-batch-'+i)])
      }
      return conflict
    },{moduleUrl,label})
  }
  const winners=await Promise.all([run(tabs[0],'A'),run(tabs[1],'B')])
  expect(winners.filter(Boolean)).toHaveLength(1)
  for (const tab of tabs) {
    const summary=await tab.evaluate(async url=>{
      const {LocalRepository}=await import(url) as typeof import('../src/lib/db/local-repository')
      const repo=new LocalRepository()
      const rows=await repo.listTasks()
      const ids=new Set(rows.map(row=>row.id))
      const keys=Object.keys(localStorage).filter(k=>k.startsWith('wb:receipt:'))
      const receipts=await Promise.all(keys.map(k=>repo.taskBatchReceipt(k.slice('wb:receipt:'.length))))
      return {count:rows.length,distinct:ids.size,receipts:keys.length,
        match:receipts.every(r=>r?.length===1 && ids.has(r[0])),
        winner:rows.find(r=>r.id==='shared-key-0')?.title}
    },moduleUrl)
    expect(summary).toEqual({count:41,distinct:41,receipts:21,match:true,winner:winners[0]?'A':'B'})
  }
})
