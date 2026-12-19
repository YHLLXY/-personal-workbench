import { test, expect, type Page } from '@playwright/test'

const shots = process.env.WORKBENCH_SHOTS
async function capture(page:Page,name:string) {
  if (shots) await page.screenshot({path:shots+'/'+name+'.png',animations:'disabled'})
}
test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('wb-onboarded','1')
    localStorage.setItem('wb-boot-skip','1')
    sessionStorage.setItem('wb:daily-summary-shown','1')
  })
  await page.route('**/api/**',route=>route.fulfill({status:502,body:'{}'}))
})

test('开场选择记忆与静态预览，示例只能演练、不调用服务或创建任务',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.setViewportSize({width:375,height:812})
  let calls=0
  await page.route('**/api/task-ai',r=>{calls++;return r.abort()})
  await page.goto('/settings')
  await page.getByRole('button',{name:'3 秒'}).click()
  await page.reload()
  await expect(page.getByRole('button',{name:'3 秒'})).toHaveAttribute('aria-pressed','true')
  await page.getByText('预览一次').click()
  await expect(page.locator('.boot-demo')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByText('体验 AI 整理示例').click()
  const modal=page.getByRole('dialog')
  await expect(modal.getByText('已选 3 项，含 3 个子任务')).toBeVisible()
  await capture(page,'task-review')
  await modal.locator('fieldset summary').first().click()
  await modal.getByText('步骤拆为独立任务').click()
  await expect(modal.getByText('已选 6 项，含 0 个子任务')).toBeVisible()
  await modal.getByText('撤销拆分或合并').click()
  await modal.getByRole('button',{name:'返回'}).click()
  expect(calls).toBe(0)
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('wb:tasks')??'[]'))).toEqual([])
})

test('天气时间轴、空气失败独立处理、任务分步与移动布局',async ({page})=>{
  const time=(i=0)=>new Date(Date.now()+(8+i)*3600000).toISOString().slice(0,16)
  const hours=Array.from({length:24},(_,i)=>time(i+1).slice(0,14)+'00')
  const temps=[12,12,13,14,15,14]
  let calls=0
  await page.route('**/api/weather',route=>{
    calls++
    return route.fulfill({json:{
      current:{time:time(),temperature_2m:12,weather_code:61,apparent_temperature:9,is_day:1},
      hourly:{time:hours,weather_code:hours.map(()=>61),temperature_2m:temps,precipitation_probability:[20,50,70,60,30,10],precipitation:[0,1,2,1,1,0],wind_gusts_10m:[11,14,16,16,14,18]},
      daily:{time:[0,24,48].map(i=>time(i).slice(0,10)),weather_code:[61,3,2],temperature_2m_max:[15,18,20],temperature_2m_min:[9,10,11]},
    }})
  })
  await page.route('**/api/air-quality',route=>route.fulfill({body:'not json'}))
  await page.goto('/')
  const card=page.locator('[aria-label="重庆天气"]:visible')
  await expect(card.getByText(/降水概率最高 70/)).toBeVisible()
  await card.getByRole('button',{name:/气温/}).first().press('ArrowRight')
  await expect(card.getByText(/50% \/ 1 mm/)).toBeVisible()
  await card.getByLabel('查看天气详情').click()
  await expect(page.getByRole('dialog').getByText(/阵风 14 km/)).toBeVisible()
  await page.keyboard.press('Escape')
  expect(calls).toBe(1)
  await card.getByText('三天').click()
  await expect(card.getByText('18° / 10°')).toBeVisible()
  await card.getByText('小时').click()
  for(const width of [1366,768,375,320]){
    await page.setViewportSize({width,height:840})
    await expect(card).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    if(shots) await card.screenshot({path:shots+'/river-'+width+'.png',animations:'disabled'})
    expect(await card.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.goto('/tasks')
  const quick=page.getByLabel('快速添加任务')
  await quick.fill('整理答辩材料#学习#焦点#重要\n核对数据\n补图\n试讲')
  await page.getByText('拆成子任务').click()
  const modal=page.getByRole('dialog')
  await expect(modal.getByText('子任务 0/3')).toBeVisible()
  await capture(page,'steps320')
  await modal.getByRole('button',{name:'勾选',exact:true}).first().click()
  await modal.getByRole('button',{name:'添加',exact:true}).click()
  await expect(page.getByText(/下一步 · 补图/)).toBeVisible()
  await page.reload()
  await page.setViewportSize({width:375,height:840})
  await quick.fill('明天 9：05 交报告#学习#重要#焦点')
  await capture(page,'quick375')
  await quick.fill('')
  await page.getByText(/下一步 · 补图/).click()
  await page.emulateMedia({colorScheme:'dark'})
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await capture(page,'tasks375')
  await page.setViewportSize({width:1366,height:850})
  await capture(page,'tasks1366')
})

test('三档开场在前台的总时长',async ({page})=>{
  test.setTimeout(90000)
  await page.goto('/settings')
  for(const seconds of [1,2,3]){
    await page.getByRole('button',{name:seconds+' 秒'}).click()
    const times=await page.evaluate(async()=>{
      const button=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='预览一次')!
      const values:number[]=[]
      for(let i=0;i<5;i++){
        const elapsed=await new Promise<number>(resolve=>{
          let start=0
          const watch=new MutationObserver(()=>{
            if(document.querySelector('.boot-demo')) {
              if(!start)start=performance.now()
            } else if(start) {
              watch.disconnect()
              resolve(Math.round(performance.now()-start))
            }
          })
          watch.observe(document.body,{childList:true,subtree:true})
          button.click()
        })
        values.push(elapsed)
      }
      return values
    })
    console.log(seconds+'s',times)
    expect(Math.abs(times.sort((a,b)=>a-b)[2]-seconds*1000)).toBeLessThanOrEqual(100)
  }
})

for (const reducedMotion of ['reduce','no-preference'] as const) {
  test('AI 整理弹窗和遮罩遵循动态效果偏好 '+reducedMotion,async({page})=>{
    await page.emulateMedia({reducedMotion})
    await page.goto('/settings')
    await page.getByText('体验 AI 整理示例').click()
    const dialog=page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    for(const slot of ['dialog-content','dialog-overlay']){
      const element=page.locator('[data-slot="'+slot+'"]').last()
      await expect(element).toHaveCSS('animation-name',reducedMotion==='reduce'?'none':'enter')
      const exit=await element.evaluate(el=>{
        const clone=el.cloneNode(false) as HTMLElement
        clone.removeAttribute('data-open')
        clone.setAttribute('data-closed','')
        document.body.appendChild(clone)
        const name=getComputedStyle(clone).animationName
        clone.remove()
        return name
      })
      expect(exit).toBe(reducedMotion==='reduce'?'none':'exit')
    }
    await dialog.getByRole('button',{name:'返回'}).click()
    await expect(dialog).toHaveCount(0)
  })
}
