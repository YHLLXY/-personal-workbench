# 个人工作台（Personal Workbench）

[![CI](https://github.com/YHLLXY/-personal-workbench/actions/workflows/ci.yml/badge.svg)](https://github.com/YHLLXY/-personal-workbench/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![Tailwind CSS v4](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-installable%20%7C%20offline-5a0fc8?logo=pwa&logoColor=white)

> 一个给「一个人」用的效率工作台 PWA：待办、学习、健康、复盘、资料、提醒、项目看板——全部装进一个手机秒开、离线可用、数据完全自有的 Web 应用。

## 这是个什么项目

为单一用户（我自己）定制的个人效率系统，替代「效率工具一大堆、数据散落各处」的状态。几个核心取向：

- **数据完全自有**：本地模式数据存在浏览器 IndexedDB；云端模式存在自己的 Supabase（PostgreSQL + 行级安全），不存在任何第三方效率服务的数据库里。
- **移动端优先的 PWA**：添加到主屏幕即像原生应用一样使用，支持离线、系统通知、Web Push 推送；首屏体积有体检脚本留底（只拦灾难线，不拦功能）。
- **单用户设计**：没有多租户、没有权限体系，一切取舍以「稳定 > 完美，实用 > 花架子」为准绳。

## 功能模块

| 模块 | 路径 | 说明 |
|---|---|---|
| 工作台总览 | `/` | 桌面端卡片网格首页（跨度/顺序可配），问候语、七日计划兑现率与专注分钟、各模块核心卡片一屏尽览 |
| 任务 | `/tasks` | 今天、未来七天、以后，跨日星标和进行中，按日快录、清单下一步、整理今日余项 |
| 学习管理 | `/study` | 学习目标（步进/速率两种推进方式 + 里程碑庆祝）、考试倒计时与到期提醒 |
| 番茄钟 | `/pomodoro` | 绑定学习主题的专注计时、提示音、完成庆祝、专注时长统计 |
| 自我提升 | `/growth` | 行动打卡（连击激励/完成庆祝）、行动详情与周趋势 |
| 运动健康 | `/health` | 习惯打卡（与「自我提升」打卡归属单一入口分离）、体重/睡眠/运动记录、14 天热力图 |
| 复盘 | `/review` | 每日复盘、明日计划一键转待办、心情/评分趋势、连续天数 |
| 今日热点 | `/hot` | **AI 日报**（默认 Tab：每天自动生成的资讯简报）+ 多平台热榜聚合、已读标记、一键存为速记 |
| 灵感速记 | `/notes` | 快速记录、搜索、多标签、归档 |
| 资料库 | `/papers` | 论文库：文件夹树、想读/在读/读完状态、评分、BibTeX 引用导出 |
| 提醒中心 | `/reminders` | 任务/考试到期提醒，应用内横幅 + Web Push 双通道，侧边栏未读角标 |
| 我的项目 | `/projects` | 私有知识库「门户口」文档的只读镜像（10 分钟缓存），详情页展示 |
| 我的 | `/settings` | 身份卡、累计统计、周趋势、外观主题、通知与推送配置、数据导入导出、更新日志与 PWA 安装 |

**跨模块通用能力**：⌘K 命令面板（全局搜索任务/笔记/热点/导航）、快速捕获（全局快捷键 + 移动端 FAB）、浅色/深色主题、随重庆天气和时段变化的江景开场（设置 → 外观可关）、JSON 数据备份与恢复、桌面侧边栏 / 移动端底部 Tab + 悬浮按钮的响应式布局。

## 每日安排

- 在任务页或快速捕获里输入「明天 14:30 交报告 #学习」。日期和时间写在开头，用空格分开，标签放在末尾。提交前可切回原文。单独使用“今天”“明天”“后天”或 24 小时时间也可以。
- 点未来七天中的一天查看安排，快录和新建默认选中这一天。手机从“明天及近期”进入。任务页的跨模块快速捕获在手机顶栏。
- 星标和进行中跨日期可见。收尾整理全天余项，搜索不会缩小范围。已改期的计划仍在原计划日分母中。
- 冷启动可以点击或按 Esc 跳过。返回前台不会重播，减弱动态设置优先。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | React 19 · TypeScript（strict）· Vite 8 · React Router 7 |
| 样式/UI | Tailwind CSS v4 · shadcn 风格组件（base-ui 底座）· lucide-react 图标 |
| 状态/数据 | TanStack React Query v5 · Zustand |
| 后端 | Supabase（PostgreSQL + RLS + Auth）· Vercel Serverless Functions |
| PWA | vite-plugin-pwa（Workbox injectManifest） |
| 测试/质量 | Vitest + Testing Library · Playwright · oxlint · GitHub Actions CI |

## 架构

### 数据流

```
组件（src/modules/*）
  │  useQuery / useMutation —— modules/*/api.ts（queryKey 常量导出，mutation onSuccess 失效缓存）
  ▼
仓储接口（src/lib/db/types.ts）
  │  按 isCloudMode 自动分流
  ├─▶ LocalRepository      ── IndexedDB + localStorage（离线使用 / 本地开发 / 全量测试）
  └─▶ SupabaseRepository   ── Supabase Postgres + RLS + Auth（云端同步）
                                 ▲
Vercel Functions（api/*.ts）────┘  定时提醒扫描 + Web Push / 天气与空气质量代理
                                   / 多源热榜聚合 / 知识库门户口镜像
```

UI 不直接触碰仓储实现细节，全部经 React Query hooks 走仓储接口。

### 模块注册表

侧边栏、移动端底部 Tab、路由、首页卡片**全部由 `src/registry.ts` 一处注册生成**——新增一个页面只需在注册表加一条（路径 + 懒加载组件），导航和首页卡片自动出现。页面组件经 `lazyRetry` 懒加载（chunk 加载失败自动重试 + 防死循环守卫）。

### 双仓储同构

- 未配置 Supabase 环境变量时自动进入**本地模式**（IndexedDB/localStorage）；配置后走**云端模式**。
- 两套实现**必须行为一致**：`tests/repository-contract.test.ts` 用同一段操作脚本分别驱动两个仓储并对比结果，防止云端/本地行为漂移。

### Serverless 单文件约束

`api/*.ts` 每个端点一个自包含文件——Vercel 运行时不支持跨文件相对导入，业务逻辑写在同文件内（npm 包导入不受限）。

## PWA 与离线能力

- **预缓存 + 自动升级**：全部构建产物 Workbox precache；`skipWaiting + clientsClaim` 的 autoUpdate 模式让手机下次打开即用上新版本。
- **运行时缓存**：自家 `/api/*` GET 走 StaleWhileRevalidate（弱网秒开，1 小时内最多 10 条）；跨域图片 CacheFirst（30 天，最多 50 张）。
- **离线回退**：导航请求失败时返回缓存的 index.html，断网可继续使用本地数据。
- **Web Push**：VAPID 密钥体系；Service Worker 的 `push` 事件弹系统通知、`notificationclick` 聚焦/打开窗口；前台到期提醒走 `registration.showNotification`（Chrome 与 iOS 唯一共同合法路径），通知失败静默降级为应用内提醒。
- **安装**：桌面/安卓在「我的」页一键安装，iOS 走添加到主屏幕指引。

## 本地开发

```bash
npm install
npm run dev            # http://localhost:5173 —— 无环境变量即本地模式，数据存浏览器
npm test               # vitest 全量
npm run lint           # oxlint
npm run build          # tsc -b && vite build
npm run check:bundle   # 体积体检（只拦灾难线，不拦功能）
npm run test:e2e       # Playwright 冒烟（本地 IndexedDB 模式，无需任何环境变量）
```

## 质量门禁

每次 push / PR 由 GitHub Actions 跑两个 job：**ci**（oxlint + vitest + build + 体积体检）与 **e2e**（Playwright 冒烟）。本地提交前同样全量验证；发版用一条命令：

```bash
node scripts/release.mjs --yes --title="..."   # 依次过 lint → test → build，任一失败自动回滚
```

几条特别的门禁：

- **体积体检**（`scripts/check-bundle.mjs`，2026-11-16 从「预算门禁」降级为「烟雾报警器」）：
  - 只拦**灾难线**：首屏（brotli）> 400KB / 总量（raw）> 2500KB / 单 chunk > 800KB。正常加功能不会红。
  - 每次构建打印真实数字：2026-11-16 实测 入口 306KB raw = **83KB brotli**（每次发版真正重下的）、
    首屏 726KB = **192KB**、全站 1151KB = **324KB**、最大 chunk 306KB。
  - 为什么降级：旧口径「总量 ≤ 1150KB」在 v1.31 之后只剩 1KB 余量，任何一次修复都会红——
    它开始挡开发而不是挡事故；而且它把懒加载 chunk 与纯数据（changelog 42KB）也算进「体验」。
    已安装 PWA 的 SW 预缓存全部 chunk，发版只重下变了的。历史上确实靠它挡过 recharts（-312KB），
    但那次的问题是「进了关键路径」，不是「总量大」——现在这条仍由首屏线守着。
- **双仓储契约测试**：改动任一仓储实现必须跑 `tests/repository-contract.test.ts`，同脚本双实现对比，防行为漂移。
- **真机语义测试桩**：涉及平台能力（通知/权限/Service Worker）的测试桩模拟最严格真机行为（如构造器抛 `TypeError`），而不是理想语义。

## 部署（Vercel + Supabase）

1. **Supabase**：建项目，SQL Editor 按序执行 `supabase/migrations/` 全部迁移（001→018，002 编号重复系历史既成；全部幂等，可重复执行）。**升级到 v1.32 时注意顺序：先执行 018，再部署**——新代码读写 `wb_reminders.sent_channels`，缺列会让 cron / check 直接 500。
2. **Web Push 密钥**：`npx web-push generate-vapid-keys` 生成密钥对。
3. **Vercel**：导入仓库（框架预设 Vite，构建命令 `npm run build`），按下表配置环境变量。
4. **定时提醒**：三层触发，缺一不可。

   | 层 | 谁在跑 | 精度 | 说明 |
   |---|---|---|---|
   | ① 页面开着 | 前端 `useReminderTimer` | 准点 | 到「下一条提醒的计划时刻」自动重查 `/api/check-reminders`，服务端顺手生成+发送 |
   | ② 外部定时（**主触发器**） | Supabase Cron（pg_cron + pg_net） | ~5 分钟 | 不用新账号，SQL 见 `supabase/cron/reminders-5m.sql` |
   | ③ GitHub Actions 兜底 | `.github/workflows/reminders.yml` | **实测中位 199 分钟、最长 410 分钟** | 2026-10-15~19 的 25 次运行，没有一个间隔 ≤ 60 分钟 |

   **② 怎么配**：把 `supabase/cron/reminders-5m.sql` 里的 `<CRON_SECRET>` 换成真值，在 Supabase → SQL Editor 整段跑一次。它建一个 `*/5 * * * *` 的 job，用 `net.http_post` 打 `/api/cron-notify`。
   自检：等 1 分钟，执行 `select id, status_code, error_msg from net._http_response order by id desc limit 5;` —— 200 = 通了，401 = 密钥不对。
   **为什么不用第三方 ping**：cron-job.org 这类服务的注册在部分网络下走不通（本项目就卡过）；Vercel Cron 的 Hobby 档只允许**每天一次**且按小时精度（±59 分钟），做不了分钟级提醒。Supabase Cron 跑在自己库里，没有这两类问题。
   **备选（当 Supabase Cron 不可用时）**：本机 Windows 任务计划每 5 分钟调一次同一接口——
   `schtasks /Create /SC MINUTE /MO 5 /TN wb-reminders /TR "curl -s -X POST -H \"Authorization: Bearer <CRON_SECRET>\" https://<你的域名>/api/cron-notify"`。缺点是电脑关机时这一层不工作（此时仍有 ① 和 ③）。

   **迟到不会丢**（v1.32）：新建提醒只有在「已过期超过 12 小时」时才标记为历史、不补发；其余一律补发，并在文案里注明「（补发）」。送达按通道记账（`wb_reminders.sent_channels`），成功的通道不重发、失败的下一轮只补它自己。

   辅助入口：`/api/check-reminders`（用户 JWT，返回提醒 + `scannedAt`）、`/api/test-notify`（用户 JWT，返回**逐通道**结果 `results[]`）。
5. **AI 日报**（v1.27，需先执行迁移 015 + 016）：外部定时器每天两次——**仓库里已经配好了 `.github/workflows/digest.yml`**：每天北京时间 **04:00** 由一个 GitHub Actions job 依次跑「抓取 → 等 30 秒 → 再抓一次 → 编排日报」。（三步放在**同一个 job**里，顺序是确定的；拆成三个独立定时任务的话，各自的调度延迟会把 build 排到 enrich 前面。）手动触发：Actions 页面选「AI 日报」→ Run workflow。两条命令分别是 `GET /api/digest-enrich`（抓取 → 落库 → 逐条 AI 摘要 → 事件聚簇）与 `GET /api/digest-build`（编排当日日报），均 Bearer `CRON_SECRET`。**为什么是 04:00 而不是 06:00**：GitHub 的计划任务不保证准时（首次实测排 06:00、实际 07:57 才跑，晚近 2 小时），提前 2 小时起跑，用户起床时才真的看得到——生成得早没有副作用，晚才有。**时间排在 DeepSeek 空闲时段**（高峰 = 北京周一至周五 9:00–12:00 / 14:00–18:00，其余半价）。详见 [docs/plans/PLAN_V127_AI日报接入.md](./docs/plans/PLAN_V127_AI日报接入.md)。

   **上线前先跑一次自检**：`GET /api/digest-selftest`（同样 Bearer `CRON_SECRET`）会逐项探测环境变量 / 4 张表 / 归属用户（含用户总数与来源）/ Telegram / 热榜抓取 / 模型连通，任何一项失败都不影响其余项，一次调用就能定位「到底哪儿没配好」。**只报有没有与长度，不回显任何密钥。**

### 环境变量

| 变量 | 用在 | 说明 |
|---|---|---|
| `VITE_SUPABASE_URL` | 前端 + API | Supabase 项目地址 |
| `VITE_SUPABASE_ANON_KEY` | 前端 + API | 匿名 key（会打进前端包，安全性由 RLS 保证） |
| `SUPABASE_SERVICE_ROLE_KEY` | 仅 API | 定时提醒扫描使用，绕过 RLS，绝不暴露给前端 |
| `GITHUB_TOKEN` | 仅 API | 读取私有知识库仓库「门户口」文档（项目页只读镜像） |
| `CRON_SECRET` | 仅 API | 定时入口 Bearer 鉴权 |
| `VITE_VAPID_PUBLIC_KEY` | 前端 | Web Push 公钥 |
| `VAPID_PRIVATE_KEY` | 仅 API | Web Push 私钥 |
| `LLM_API_KEY` | 仅 API | AI 日报的模型 Key（缺省回落到 `DEEPSEEK_API_KEY`） |
| `LLM_MODEL` | 仅 API | 默认 `deepseek-flash`。**写在环境变量里不要硬编码**——模型名会变 |
| `LLM_BASE_URL` | 仅 API | 默认 `https://api.deepseek.com`；任何 OpenAI 兼容端点都可以，换供应商只改这一个 |
| `LLM_THINKING` | 仅 API | 默认**不发思考**（仅对 DeepSeek 端点生效）；设 `on` 可打开思考模式。**为什么默认关**：DeepSeek 的思考 token 计入 `max_tokens`，线上实测 18 条真实标题的日报请求在 2000 额度里被 reasoning 吃掉 1925，正文只剩 100 出头 → `finish_reason=length` → JSON 截断；而逐条摘要那条路径**不报错**，只会静默套用兜底值、让摘要质量悄悄变差。关掉后不再产生 reasoning token，实测快 2~4 倍 |
| `DIGEST_USER_ID` | 仅 API | AI 日报归属用户。**没配就取「库里的第一个用户」——多用户时它未必是你在应用里登录的那个**：日报会写到你看不到的账号下，前端被 RLS 过滤后只显示「还没有日报」，而库里明明有那一行。自检会报出用户总数与来源，多用户且未配置时直接告警 |
| `DIGEST_ENRICH_LIMIT` | 仅 API | 单次最多处理多少条（默认 35）。**这是成本闸门** |
| `DIGEST_CONCURRENCY` | 仅 API | 逐条摘要的并发数（默认 5） |
| `DIGEST_PER_CATEGORY` | 仅 API | 日报里**非重点分类**每类最多几条（默认 4） |
| `DIGEST_FOCUS_CATEGORY` | 仅 API | 重点分类（默认 `科技`），它用下面那个更宽的配额。设成别的分类名可改焦点 |
| `DIGEST_FOCUS_PER_CATEGORY` | 仅 API | **重点分类**每类最多几条（默认 12）。热榜约 85% 是科技/AI，统一按 4 条切的话砍掉的正好是最想看的那块 |
| `DIGEST_BUDGET_MS` | 仅 API | 单次 enrich 的时间预算（默认 50000 ≈ 50 秒）。**抓取结束后按「剩余」时间 60/40 拆：摘要 60%、事件聚簇 40%**——否则摘要吃满预算后聚簇颗粒无收，日报会是空的。**超预算的条目会放回 pending，下次调用接着跑**；Vercel 函数超时限制紧时调小它；设为 0 等于「只抓取落库、不做 AI 处理」。默认值依据：线上自检实测 12.4 秒返回，其中 `/api/hot` 抓 25 个源约占 11 秒（固定开销），20 秒预算下留给模型的时间不到 1 秒 |

未配置 Supabase 变量时应用自动降级为纯本地模式——CI 的全部测试就是在无云端环境下跑的。

## 目录结构

```
├── api/                    # Vercel Serverless Functions（单文件约束）：auth / hot / projects / reminders / weather / air-quality / digest
├── e2e/                    # Playwright 冒烟测试
├── scripts/                # release.mjs 发版 · check-bundle.mjs 体积门禁
├── supabase/migrations/    # 001–018 幂等 SQL 迁移
├── src/
│   ├── app/                # 应用壳层：布局导航 / 首页 / 主题 / 认证 / 命令面板 / 快速捕获 / 全局状态
│   ├── registry.ts         # 模块注册表（路由 + 侧边栏 + 底部 Tab + 首页卡片）
│   ├── modules/            # 业务模块：overview / study / growth / health / review / news / projects / reminders / me
│   ├── lib/db/             # 仓储层：types.ts（模型+接口）· local-repository.ts · supabase-repository.ts
│   ├── lib/                # 纯函数工具（stats / heatmap / backup / pomodoro / weather …）
│   ├── components/ui/      # shadcn 风格组件（base-ui 底座）
│   └── sw.ts               # Service Worker：预缓存 / 运行时缓存 / Web Push / 离线回退
└── tests/                  # vitest：组件测试 + 纯函数测试 + 双仓储契约测试
```

## 设计原则

1. **稳定 > 完美，实用 > 花架子**——判断一切取舍的准绳。
2. **体积只盯关键路径**——只有会进入口 chunk 的依赖才需要掂量；懒加载页面里的成熟库放心用。
3. **最简实现**——不加兼容层、不做预防性抽象；**架构决策往长了做**——不留「先这样以后再换」。
4. **优先成熟库**，动手前先翻已有依赖；新功能先调研成熟产品的已验证模式。
5. **增量生长**——先跑通最小端到端版本，绝不为了未完成的复杂度拆掉能跑的东西。

完整的工程约定（含面向编码 agent 的硬性规则与避坑清单）见 [AGENTS.md](./AGENTS.md)。

## 版本

语义化版本：`feat` → minor / `fix` → patch / 破坏性 → major，`docs` / `chore` / `refactor` 不发版。更新日志见 [src/app/changelog.ts](./src/app/changelog.ts)（应用内「我的 → 关于」同步展示），判级规则与发版 checklist 见 [VERSIONING.md](./VERSIONING.md)。

## 文档索引

| 文档 | 内容 |
|---|---|
| [AGENTS.md](./AGENTS.md) | 工程宪法：硬性约定、避坑清单、协作 SOP |
| [VERSIONING.md](./VERSIONING.md) | 版本判级表 + 发版 checklist |
| [docs/plans/](./docs/plans/) | 历次调研与实施计划归档 |
| [经验总结-审查核实与功能迭代执行.md](./经验总结-审查核实与功能迭代执行.md) | 跨版本踩坑与排障复盘（十四节） |

## 说明

本项目为个人自用的单用户应用，不提供多租户与权限体系，代码与文档仅供学习交流。应用不含任何遥测统计：数据要么在你的浏览器里（本地模式），要么在你自己的 Supabase 项目里（云端模式）。
