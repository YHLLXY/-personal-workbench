import { expect, test, type Page } from '@playwright/test'
import { PGlite } from '@electric-sql/pglite'
import { prepareLab } from '../tests/fixtures/prepare-lab'
import { recoveryAction } from '../tests/fixtures/recovery-action'

// 两个实际页面发出请求，传输由 Playwright 接管。PGlite 单连接，不测试锁等待。
test('签发后同键重放、冲突、独立提交和响应丢失后只读恢复',async({browser})=>{
  const db=new PGlite()
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const calls={issue:0,submit:0,lookup:0,unexpected:0}
  const origin='https://receipt.invalid'
  let drop=false
  try {
    await prepareLab(db)
    await db.exec(`insert into wb_batch.access(owner_id,writing) values('11111111-1111-4111-8111-111111111111',true);
      set role authenticated; set test.uid='11111111-1111-4111-8111-111111111111';`)
    await ctx.route('**/*',async route=>{
      const req=route.request()
      const url=new URL(req.url())
      if(url.origin===origin && url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<title>isolated</title>'})
      const action=url.pathname.slice(1)
      if(url.origin!==origin || req.method()!=='POST' || !['issue','submit','lookup'].includes(action)){
        calls.unexpected++
        return route.abort()
      }
      const {key,title}=req.postDataJSON()
      let answer
      if(action==='issue'){
        calls.issue++
        answer=await db.query('select public.wb_issue_batch_v2() as result')
      }else if(action==='lookup'){
        calls.lookup++
        answer=await db.query('select public.wb_lookup_batch_v2($1) as result',[key])
      }else{
        calls.submit++
        const rows=[{id:key+'-0',title,priority:'medium',status:'todo',focus:false,
          created_at:'2026-12-18T00:00:00.000Z',sort:22000000000000,tags:[],checklist:[]}]
        try {answer=await db.query('select public.wb_submit_batch_v2($1,$2::jsonb) as result',[key,JSON.stringify(rows)])}
        catch(e){
          if(e instanceof Error && e.message==='conflict')return route.fulfill({status:409,json:{error:'conflict'}})
          throw e
        }
        if(drop){drop=false;return route.abort('connectionreset')}
      }
      await route.fulfill({json:answer.rows[0]})
    })
    const [one,two]=await Promise.all([ctx.newPage(),ctx.newPage()])
    await Promise.all([one.goto(origin),two.goto(origin)])
    function call(tab:Page,action:string,key?:string,title?:string){
      return tab.evaluate(async data=>{
        const res=await fetch('/'+data.action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
        return res.json()
      },{action,key,title})
    }
    const shared=(await call(one,'issue')).result
    const same=await Promise.all([call(one,'submit',shared,'甲'),call(two,'submit',shared,'甲')])
    expect(same[0]).toEqual(same[1])
    expect(recoveryAction(shared,same[0].result,1)).toBe('saved')
    const conflict=(await call(one,'issue')).result
    const race=await Promise.all([call(one,'submit',conflict,'乙'),call(two,'submit',conflict,'丙')])
    expect(race.filter(r=>r.error==='conflict')).toHaveLength(1)
    expect(race.filter(r=>r.result?.status==='created')).toHaveLength(1)
    const keys=await Promise.all([call(one,'issue'),call(two,'issue')])
    expect(keys[0].result).not.toBe(keys[1].result)
    const both=await Promise.all([call(one,'submit',keys[0].result,'丁'),call(two,'submit',keys[1].result,'戊')])
    for(const [i,r] of both.entries())expect(recoveryAction(keys[i].result,r.result,1)).toBe('saved')
    const lost=(await call(one,'issue')).result
    await one.evaluate(k=>sessionStorage.setItem('pending',k),lost)
    expect(await two.evaluate(()=>sessionStorage.getItem('pending'))).toBeNull()
    drop=true
    await expect(call(one,'submit',lost,'己')).rejects.toThrow(/fetch/i)
    await one.reload()
    const restored=await one.evaluate(()=>sessionStorage.getItem('pending'))
    expect(restored).toBe(lost)
    expect(recoveryAction(lost,(await call(one,'lookup',restored!)).result)).toBe('saved')
    expect(calls).toEqual({issue:5,submit:7,lookup:1,unexpected:0})
    await db.exec('reset role')
    expect((await db.query(`select count(*)::int as tasks,
      (select count(*)::int from wb_batch.receipt) as receipts,
      count(*) filter(where r.ids is null)::int as missing
      from public.wb_tasks t left join wb_batch.receipt r on t.id=any(r.ids) and t.user_id=r.uid`)).rows)
      .toEqual([{tasks:5,receipts:5,missing:0}])
  } finally {
    await ctx.close()
    await db.close()
  }
})
