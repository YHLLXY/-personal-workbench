import { test, expect, type Page } from '@playwright/test'

/** 关键链路 E2E 冒烟（本地 IndexedDB 模式，每个用例独立 localStorage 上下文） */

// 与 playwright.config 的 E2E_PORT 逃生口同步（手动 newContext 不经 config.use 合并，需显式传 baseURL）
const BASE_URL = process.env.E2E_BASE_URL ?? (process.env.E2E_PORT ? `http://localhost:${process.env.E2E_PORT}` : 'http://localhost:5173')

// 每个用例独立上下文 → 新手引导弹层每次都会出现并拦截点击，加载前直接标记已完成；
// 启动动画同理打跳过钩子（wb-boot-skip），否则每个用例都要多等约 2 秒；
// /api/* 一律拦断（502）——动画/天气卡自带降级链，E2E 不依赖外网、不受上游抖动影响
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 502, body: '{}' }))
  await page.addInitScript(() => {
    localStorage.setItem('wb-onboarded', '1')
    localStorage.setItem('wb-boot-skip', '1')
  })
})

async function goto(page: Page, path: string) {
  await page.goto(path)
  // 侧边栏出现即应用挂载完成
  await expect(page.getByText('我的工作台')).toBeVisible()
}

test('首页加载：侧边栏导航渲染（KPI 卡在移动端容器，桌面视口不显示）', async ({ page }) => {
  await goto(page, '/')
  await expect(page.getByRole('link', { name: '工作台总览' })).toBeVisible()
  await expect(page.getByRole('link', { name: '任务' })).toBeVisible()
})

test('待办闭环：新建 → 显示 → 勾选完成 → toast 撤销 → 再完成 → 方块撤销', async ({ page }) => {
  await goto(page, '/tasks')
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByLabel('任务内容').fill('E2E 冒烟任务')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  // v1.35 头部口径：今天 N · 完成 M · 剩余 K（替代旧的「今日 N 项」）
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
  // 勾选完成 → 移入「已完成」分区（划线保留，不消失），剩余归零，toast 给出撤销入口
  await page.getByLabel('完成', { exact: true }).first().click()
  await expect(page.getByText(/今天 1 · 完成 1 · 剩余 0/)).toBeVisible()
  await expect(page.getByText('今天完成 1 项 · 点勾撤销')).toBeVisible()
  await expect(page.getByText('「E2E 冒烟任务」', { exact: true })).toBeVisible()
  // 撤销路径一：toast「撤销」按钮（Todoist 式），任务回到今日计划
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
  // 再完成，撤销路径二：已完成区方块悬停为撤销图标（aria-label 撤销完成）
  await page.getByLabel('完成', { exact: true }).first().click()
  await expect(page.getByText('今天完成 1 项 · 点勾撤销')).toBeVisible()
  await page.getByLabel('撤销完成').click()
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
})

test('重复任务：新建每天 → 完成滚动进已完成区（含徽章）→ toast 撤销回今日', async ({ page }) => {
  await goto(page, '/tasks')
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByLabel('任务内容').fill('E2E 每日任务')
  // v1.35：重复在「更多设置」里（首屏只有标题 + 日期）
  await page.getByRole('button', { name: /更多设置/ }).click()
  // 重复 Select（base-ui combobox）：不重复 → 每天
  await page.getByRole('combobox').filter({ hasText: '不重复' }).click()
  await page.getByRole('option', { name: '每天', exact: true }).click()
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
  // 行内 repeat 徽章（限定任务行作用域：Dialog 关闭后 select 节点仍留 DOM，裸 getByText 会 strict 冲突）
  const repeatBadge = page.locator('[data-flip-id]').getByText('每天', { exact: true })
  await expect(repeatBadge).toBeVisible()
  // 完成 → 同一行滚动（status 保持 todo，completedAt 记今天 + dueDate 推进）：进已完成区，toast 带下次日期
  await page.getByLabel('完成', { exact: true }).first().click()
  await expect(page.getByText(/今天 1 · 完成 1 · 剩余 0/)).toBeVisible()
  await expect(page.getByText('今天完成 1 项 · 点勾撤销')).toBeVisible()
  await expect(page.getByText(/「E2E 每日任务」下次：\d{4}-\d{2}-\d{2}/)).toBeVisible()
  // toast 撤销（闭包原 dueDate 精确恢复）：回今日计划，徽章仍在
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
  await expect(repeatBadge).toBeVisible()
})

test('三段视图（v1.35）：改期到明天 → 回执 → 明天段可见 → 撤销回来', async ({ page }) => {
  await goto(page, '/tasks')
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByLabel('任务内容').fill('E2E 改期任务')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  // 卡片上只有一个操作入口 → 底部面板 → 改期「明天」
  await page.locator('[data-flip-id]').getByLabel('更多操作').first().click()
  await page.getByRole('button', { name: '明天', exact: true }).click()
  await expect(page.getByText('已改到明天')).toBeVisible()
  // 今天段不再显示；切到「明天」段立刻能核对（旧版改完当场消失、无法核对）
  await expect(page.locator('[data-flip-id]').getByText('E2E 改期任务')).toHaveCount(0)
  await page.getByRole('tab', { name: /明天/ }).click()
  await expect(page.locator('[data-flip-id]').getByText('E2E 改期任务')).toBeVisible()
  // 撤销回执：回到今天段
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.getByRole('tab', { name: /今天/ }).click()
  await expect(page.locator('[data-flip-id]').getByText('E2E 改期任务')).toBeVisible()
})

test('收尾（v1.35）：晚间逐条选去向 → 确认 → 明天段可见', async ({ page }) => {
  await goto(page, '/tasks')
  for (const title of ['E2E 收尾一', 'E2E 收尾二']) {
    await page.getByRole('button', { name: '新建' }).click()
    await page.getByLabel('任务内容').fill(title)
    await page.getByRole('button', { name: '添加', exact: true }).click()
  }
  // 默认「留在今天」→ 主按钮是完成整理；逐条选「明天」后才出现「应用 2 项调整」
  await page.getByRole('button', { name: '收尾', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: '完成整理' })).toBeVisible()
  await sheet.getByText('E2E 收尾一', { exact: true }).locator('..').getByRole('button', { name: '明天', exact: true }).click()
  await sheet.getByText('E2E 收尾二', { exact: true }).locator('..').getByRole('button', { name: '明天', exact: true }).click()
  await expect(sheet.getByText(/明天 2 · 其他日期 0 · 待安排 0 · 将来 0 · 保持 0/)).toBeVisible()
  await sheet.getByRole('button', { name: '应用 2 项调整' }).click()
  await expect(sheet.getByText(/已应用 2 项调整/)).toBeVisible()
  await sheet.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('tab', { name: /明天/ }).click()
  await expect(page.locator('[data-flip-id]').getByText('E2E 收尾一')).toBeVisible()
  await expect(page.locator('[data-flip-id]').getByText('E2E 收尾二')).toBeVisible()
})

test('提醒中心：完成 → 该行立刻消失（提醒是任务的投影）→ toast 撤销后回来', async ({ page }) => {
  // 本地模式没有服务端扫描，提醒行只能自己种：任务（今天 00:01 提醒）+ 对应的 wb:reminders 行
  await page.addInitScript(() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    localStorage.setItem('wb:tasks', JSON.stringify([{
      id: 'e2e-reminder-task', title: 'E2E 提醒任务', focus: false, priority: 'medium', status: 'todo',
      dueDate: today, dueTime: '00:01', focusDate: null, tags: [], sort: 1e13 + Date.now(), completedAt: null, createdAt: d.toISOString(),
    }]))
    localStorage.setItem('wb:reminders', JSON.stringify([{
      id: 'e2e-reminder-row', refType: 'task', refId: 'e2e-reminder-task', kind: 'due',
      scheduledAt: new Date(Date.now() - 3600_000).toISOString(), sentAt: null, createdAt: d.toISOString(),
    }]))
  })
  await goto(page, '/reminders')
  const row = page.getByText('任务「E2E 提醒任务」到点了，记得处理')
  await expect(row).toBeVisible()
  // 完成：投影立即生效（乐观更新 + effectiveRows 过滤），不必等下一轮服务端扫描
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await expect(page.getByText('暂无提醒')).toBeVisible({ timeout: 1500 })
  // 撤销：任务回到未完成 → 提醒行跟着回来（投影是唯一的真相，不需要额外恢复逻辑）
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(row).toBeVisible()
})

test('任务备注（v1.25）：新建填备注 → 卡片标题下方显示备注', async ({ page }) => {
  await goto(page, '/tasks')
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByLabel('任务内容').fill('E2E 备注任务')
  await page.getByRole('button', { name: /更多设置/ }).click()
  await page.getByPlaceholder('补充细节、链接、背景…').fill('备注内容出现在卡片上')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await expect(page.getByText(/今天 1 · 完成 0 · 剩余 1/)).toBeVisible()
  // 断言限定任务行作用域（Dialog 关闭后残留节点不再参与匹配）
  await expect(page.locator('[data-flip-id]').getByText('备注内容出现在卡片上')).toBeVisible()
})

test('启动动画：冷启动播放 → 点击任意处跳过', async ({ browser }) => {
  // 独立上下文：不打 wb-boot-skip 钩子，让动画正常播放
  const ctx = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1280, height: 800 } })
  await ctx.route('**/api/**', route => route.fulfill({ status: 502, body: '{}' }))
  const p = await ctx.newPage()
  await p.addInitScript(() => localStorage.setItem('wb-onboarded', '1'))
  await p.goto('/tasks')
  await expect(p.locator('.boot')).toBeVisible()
  await p.locator('.boot').click()
  await expect(p.locator('.boot')).toHaveCount(0, { timeout: 2500 })
  await ctx.close()
})

test('启动动画：不操作则播放结束自动淡出卸载', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1280, height: 800 } })
  await ctx.route('**/api/**', route => route.fulfill({ status: 502, body: '{}' }))
  const p = await ctx.newPage()
  await p.addInitScript(() => localStorage.setItem('wb-onboarded', '1'))
  await p.goto('/tasks')
  await expect(p.locator('.boot')).toBeVisible()
  await expect(p.locator('.boot')).toHaveCount(0, { timeout: 5000 }) // 1.65s 播放 + 0.28s 淡出 + 测试环境余量
  await ctx.close()
})

test('学习目标：新建 → +10 步进 → 精确进度显示', async ({ page }) => {
  await goto(page, '/study')
  // 考试/目标管理折在二级列表里；首屏是「下一场考试 / 还差多少 / 今天做什么」
  await page.getByText(/考试与目标管理/).click()
  const manage = page.locator('details')
  await manage.getByRole('tab', { name: '学习目标' }).click()
  await manage.getByRole('button', { name: '新建目标' }).click()
  await page.locator('#goal-title').fill('E2E 刷题')
  await page.locator('#goal-target').fill('50')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await expect(manage.getByText('E2E 刷题')).toBeVisible()
  await manage.getByLabel('进度 +10').click()
  await expect(manage.getByText('10 / 50')).toBeVisible()
})

test('主题切换：一击必变（html.dark 切换）', async ({ page }) => {
  await goto(page, '/')
  const root = page.locator('html')
  await page.getByRole('button', { name: /切换主题/ }).click()
  await expect(root).toHaveClass(/dark/)
  await page.getByRole('button', { name: /切换主题/ }).click()
  await expect(root).not.toHaveClass(/dark/)
})

test('速记：新建自动保存 → 归档 → 归档箱可见', async ({ page }) => {
  await goto(page, '/notes')
  await page.getByRole('button', { name: '速记', exact: true }).click() // 打开编辑器
  await page.getByPlaceholder('想到什么就写什么，支持 Markdown…').fill('E2E 速记内容')
  await expect(page.getByText(/已保存/)).toBeVisible({ timeout: 10_000 }) // 停笔 1.2s 自动保存
  await page.getByLabel('归档').first().click({ force: true }) // 归档按钮 hover 才显示
  await expect(page.getByText(/归档箱/)).toBeVisible()
})

test('复盘：展开成就分区 → 填写保存 → 成功反馈', async ({ page }) => {
  await goto(page, '/review')
  await page.getByRole('button', { name: '今日成就' }).click() // 展开折叠分区
  await page.getByPlaceholder('今天完成了什么？值得记录的小胜利…').fill('跑通 E2E 冒烟')
  await page.getByPlaceholder('今天做了什么？有什么收获和遗憾？').fill('一切顺利')
  await page.getByRole('button', { name: '保存复盘' }).click()
  await expect(page.getByText('今日复盘已保存')).toBeVisible()
})

test('项目：刷新有回音（离线快照要说清），不只是图标转圈（v1.34 图三）', async ({ page }) => {
  await goto(page, '/projects')
  await expect(page.getByRole('heading', { level: 1, name: '我的项目' })).toBeVisible()
  await page.getByRole('button', { name: '刷新' }).click()
  // E2E 拦断了 /api/**，所以这里走的是 public/projects-status.json 快照 → 文案必须说清
  await expect(page.getByRole('status')).toHaveText('网络不可用，当前为离线快照')
})

test('复盘：明日计划两段式（预览 → 结果卡片 → 已存在跳过 → 去待办查看）', async ({ page }) => {
  await goto(page, '/review')
  await page.getByPlaceholder('明天最重要的 1-3 件事…').fill('E2E 复盘任务 A\nE2E 复盘任务 B')
  await page.getByRole('button', { name: /生成明日待办/ }).click()
  // 预览：每条一个勾选框，默认全选
  await expect(page.getByRole('checkbox')).toHaveCount(2)
  await page.getByRole('button', { name: '确认生成 2 条' }).click()
  const card = page.getByRole('status')
  await expect(card).toContainText('已生成 2 条明日待办')
  await expect(card).toContainText('E2E 复盘任务 A')
  // 再生成同一批 → 全部命中「已存在」，且明说跳过了几条
  await page.getByRole('button', { name: /生成明日待办/ }).click()
  await page.getByRole('button', { name: '确认生成 2 条' }).click()
  await expect(card).toContainText('跳过 2 条（已存在）')
  await card.getByRole('link', { name: /去待办查看/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: '任务' })).toBeVisible()
})

test('今日热点：日报不可用时默认落热榜，日报 Tab 说清原因（v1.27.1）', async ({ page }) => {
  await goto(page, '/hot')
  // 默认 Tab 由日报是否可用决定：本地模式没有服务端生成链路 → 落热榜，而不是打开一个空页面
  await expect(page.getByRole('tab', { name: '热榜' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: '日报' }).click()
  await expect(page.getByText('还没有日报')).toBeVisible()
})

test('我的页：五段式渲染 → 版本号动态展示 → 更新日志弹窗可见', async ({ page }) => {
  await goto(page, '/settings')
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
  await expect(page.getByText('累计统计')).toBeVisible()
  await expect(page.getByText('💾 本地存储')).toBeVisible()
  // v1.23：关于区版本号动态读取 CHANGELOG（修复硬编码 v1.2）
  await expect(page.getByText(/我的工作台 v1\.\d+/)).toBeVisible()
  // v1.32：更新日志从弹窗改成整页（弹窗内部滚动在 PC 上又窄又挤）
  await page.getByRole('link', { name: '查看更新日志' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '更新日志' })).toBeVisible()
  await expect(page.getByText(/^v1\.\d+\.\d+$/).first()).toBeVisible()
})

test('返回键先关浮层：命令面板不把背后的页面翻走（v1.33.1）', async ({ page }) => {
  await goto(page, '/')
  // 制造一条应用内历史记录（react-router pushState，不整页重载）
  await page.getByRole('link', { name: '任务' }).click()
  await expect(page).toHaveURL(/\/tasks$/)
  await page.keyboard.press('Control+K')
  const input = page.getByPlaceholder('输入命令或搜索…')
  await expect(input).toBeVisible()
  await page.goBack()
  await expect(input).toBeHidden()
  // 没进浮层历史的话，返回键会把 URL 退回 / —— 这正是手机上「页面反复横跳、浮层退不出来」
  await expect(page).toHaveURL(/\/tasks$/)
})

test.describe('移动端浮层 & 返回键', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('快速捕获：X 能关；返回键也能关且不翻走背后的页面（v1.33.1）', async ({ page }) => {
    // 移动端没有侧边栏（md 以下隐藏），不能复用 goto() 的「我的工作台」就绪判断
    await page.goto('/')
    // 首页同时有「宫格入口」和右下角 FAB，两个同名按钮 —— FAB 在 DOM 里靠后
    const fab = page.getByRole('button', { name: '快速捕获' }).last()
    await fab.waitFor({ state: 'visible', timeout: 20_000 })
    await page.getByRole('button', { name: '学习管理' }).tap()
    await expect(page).toHaveURL(/\/study$/)
    await page.getByRole('button', { name: '工作台总览' }).tap()
    await expect(page).toHaveURL(/\/$/)

    const sheet = page.getByPlaceholder('要做什么？今天到期')
    await fab.tap()
    await expect(sheet).toBeVisible()
    await page.getByRole('button', { name: '关闭快速捕获' }).tap()
    await expect(sheet).toBeHidden()

    await fab.tap()
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(/\/$/)
  })
})

test.describe('动效（v1.34 C：克制档 + reduced-motion 全量降级）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('reduced-motion 下页面入场与浮层动画都为 none', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const fab = page.getByRole('button', { name: '快速捕获' }).last()
    await fab.waitFor({ state: 'visible', timeout: 20_000 })
    const pageAnim = await page.locator('.page-enter').first().evaluate(el => getComputedStyle(el).animationName)
    expect(pageAnim).toBe('none')
    await fab.tap()
    await expect(page.getByPlaceholder('要做什么？今天到期')).toBeVisible()
    const sheetAnim = await page.locator('.sheet-enter').evaluate(el => getComputedStyle(el).animationName)
    expect(sheetAnim).toBe('none')
  })

  test('默认（不减少动效）时浮层有入场动画，时长在 140–200ms 克制档内', async ({ page }) => {
    await page.goto('/')
    const fab = page.getByRole('button', { name: '快速捕获' }).last()
    await fab.waitFor({ state: 'visible', timeout: 20_000 })
    await fab.tap()
    await expect(page.getByPlaceholder('要做什么？今天到期')).toBeVisible()
    const anim = await page.locator('.sheet-enter').evaluate(el => {
      const s = getComputedStyle(el)
      return { name: s.animationName, ms: parseFloat(s.animationDuration) * 1000 }
    })
    expect(anim.name).toBe('sheet-in')
    expect(anim.ms).toBeGreaterThanOrEqual(140)
    expect(anim.ms).toBeLessThanOrEqual(200)
  })
})

test('今日概览：桌面双栏 820，长标题不会撑出横向滚动条（v1.33）', async ({ page }) => {
  await goto(page, '/tasks')
  await page.getByRole('button', { name: '新建' }).click()
  const title='把这一周所有实验数据按样本重新对齐，并逐条核对异常值与缺失值'.repeat(2)
  await page.getByLabel('任务内容').fill(title)
  await page.getByRole('button', { name: '添加', exact: true }).click()
  // 仓储可能正在等待跨页写锁，提交点击不能作为任务已经保存的证据。
  await expect(page.locator('[data-flip-id]').filter({hasText:title})).toBeVisible()
  await goto(page, '/')
  const dlg = page.locator('[data-slot="dialog-content"]').first()
  await expect(dlg).toBeVisible()
  await expect(dlg.getByText(title, {exact:true})).toBeVisible()
  // 量的是真实布局，不是 class：宽度 820、两栏、无横向溢出
  const m = await dlg.evaluate(el => {
    const grid = el.querySelector('.grid')
    return {
      width: Math.round(el.getBoundingClientRect().width),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
    }
  })
  expect(m.width).toBeGreaterThan(700) // 旧版是 448 单栏；这里只防「又退回窄弹窗」
  expect(m.columns).toBe(2)
  expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1)
})
