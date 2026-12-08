# AGENTS.md — 工程宪法（每次会话开工前必读）

> 面向在本仓库工作的任何编码 agent。本文浓缩了项目全部硬性约定与踩坑教训（2026-08 沉淀，2026-09 增补工程准则）。
> **冲突裁决顺序**：本文 > README.md > VERSIONING.md > 经验总结 > 你的直觉；**本文文内冲突，以「工程准则（2026-09 增补）」一节为准**。

## 项目定位

个人自用效率工作台 PWA（单用户！）：React 19 + Vite + TS + Tailwind v4 + React Query + Supabase + Vercel。
判断一切取舍的准绳：**稳定 > 完美，实用 > 花架子，体积只盯关键路径**（2026-11-16 起，见下方「体积体检」）。

## 工程准则（2026-09-02 增补）

> 用户钦定的 8 条工作准则。**与本文旧条目冲突时以本节为准**；与既有约定的衔接裁决见节末。

1. **不保留向后兼容**：过时的直接删，别加兼容层、别写 migration、别留 fallback。
2. **最简实现**：选能满足当前需求的最简单实现；不要预防性抽象，不要多此一举的配置层。
3. **增量生长**：先跑通一个最小的端到端版本，再往上加东西；绝不为了未完成的复杂度拆掉能跑的东西。
4. **模块化**：组件保持模块化，关注点分离。
5. **优先成熟库**：优先用成熟的、有人维护的库；没有明确理由别自己重写。
6. **先翻已有依赖**：先翻项目里已有的依赖能做什么，再考虑加新包或自己写；别上来就假设库里没有。
7. **架构决策往长了做**：不接受「先这样以后再换」的临时方案。
8. **先看成熟产品**：先看成熟产品怎么解决同一个问题，用已验证的模式，别从零发明。

### 与旧文的衔接（对撞裁决，勿误读）

- **#5/#6 vs 体积（2026-11-16 改）**：顺序固定为——先翻已有依赖（#6）→ 成熟库（#5）→ 都不行才手写。
  **体积不再是否决成熟库的理由**：只有「会进入口 chunk / 首屏静态闭包」的依赖才需要掂量；懒加载页面里的依赖随便用。
  历史上两次手写替代（v1.19 recharts→手绘 SVG、v1.21 Motion→手写 FLIP）是当时口径过严的产物，
  **不构成「该手写」的先例**——手写换来的边界 bug 比省下的 KB 贵得多。
- **#1 的「别写 migration」**指不为旧数据格式写续命/兼容迁移；云端库的**结构性**变更仍按硬性约定走幂等迁移文件 + 用户在场执行（Supabase schema 变更没有替代机制）。
- **#1 vs 避坑清单「前端字段 optional 兼容 CDN 旧缓存」**：该条防的是外部 CDN 在途旧 JSON（部署后 TTL 内数据源暂时缺新字段），属运行时防御而非历史兼容层，保留。
- **#3 vs #7 不矛盾**：#3 管功能范围（先小步跑通端到端），#7 管决策质量（跑通的架构不留一次性脚手架）。
- **#8 升格既有惯例**：新功能先调研成熟方案、成档 `docs/plans/`（RESEARCH_* + PLAN_*）再动手——自 v1.21 起已执行，现为固定准则。

## 文档索引

| 文档 | 内容 |
|---|---|
| `README.md` | 部署、环境变量、模块清单 |
| `VERSIONING.md` | 版本判级表 + 发版 checklist（可用 `node scripts/release.mjs --dry-run` 辅助） |
| `经验总结-审查核实与功能迭代执行.md` | 审查报告核实教训、执行 agent 翻车案例、协作流程 |
| `docs/plans/` | 历次实施计划归档（改某模块前先看有没有对应计划） |

## 架构速查

```
src/
  app/            壳层：layout(导航) auth theme(主题) quick-capture command-palette store(zustand)
  registry.ts     模块注册表：所有页面在此注册（path + lazyRetry 组件）
  modules/        业务模块（overview/study/growth/health/review/news/projects/reminders/me）
    */api.ts      React Query hooks（queryKey 常量导出，mutation onSuccess 里 invalidate）
  lib/db/         仓储层：types.ts(模型+接口) local-repository.ts(IndexedDB/localStorage)
                  supabase-repository.ts(云端) —— 双实现必须行为一致
  lib/            纯函数工具（heatmap/celebrate/pomodoro/hot/backup/stats…）
  components/ui/  shadcn 组件（base-ui 底座，非 radix）
  sw.ts           Service Worker（Workbox injectManifest）
api/              Vercel Serverless Functions（auth/hot/projects/reminders/weather/air-quality/digest）—— 单文件约束！
supabase/migrations/  001-016 共 17 个文件（002 编号重复：002_add_folders / 002_subscriptions，历史既成不改名）；全部幂等可重复执行（003_reminders 自述策略块除外）
tests/            vitest（组件测试 jsdom + 纯函数测试；无云端 env 时走本地仓储真库）
```

数据流：组件 → useQuery/useMutation（modules/*/api.ts）→ repository（src/lib/db，按 isCloudMode 选择实现）→ IndexedDB / Supabase。**UI 不直接触碰仓储实现细节。**

## 领域术语表

- **打卡归属单一入口**：`GrowthAction.habitId` 绑定的习惯只在「自我提升」打卡；健康模块三入口（今日打卡/快速打卡/习惯管理）用 `src/modules/health/derive.ts` 过滤。归属判定是**结构关系**（任意状态的绑定都算），与行动 active/paused 无关。
- **今日口径**：`isTodayScope`（overview/api.ts）= 仅 `dueDate` 等于用户本地今天；焦点与「进行中」只是跨日期筛选条件，历史逾期单独提示，绝不混入今日统计。
- **门户口**：知识库 `30-项目/<dir>/<dir> - 门户口.md`，项目页的只读数据源；`dir` 字段=知识库目录名（≠ frontmatter 的 project 名），详情按 dir 寻址。
- **本地模式 / 云端模式**：无 supabase env → `isCloudMode=false` → LocalRepository（测试全部跑这条链）；有 env → SupabaseRepository。**两边行为必须同步改**。
- **体积体检（2026-11-16 起，不再是红线）**：`npm run check:bundle` 从「预算门禁」降级为「烟雾报警器」——
  只拦灾难线（首屏 brotli > 400KB / 总量 > 2500KB / 单 chunk > 800KB），正常加功能**不会红**。
  实测口径（2026-11-16）：入口 306KB raw = **83KB brotli**（每次发版真正重下的）；首屏 726KB = **192KB**；全站 1151KB = **324KB**。
  已安装 PWA 的 SW 预缓存全部 chunk，发版只重下变了的。**别再用 KB 否决功能**；只有要把大依赖塞进壳层时才看一眼。

## 硬性约定（违反=事故）

1. **api/*.ts 单文件**：Vercel 函数不支持跨文件相对导入（2026-08-05 线上 FUNCTION_INVOCATION_FAILED 结论）。npm 包导入不受限，新增逻辑写在同文件内。
2. **知识库是唯一事实源**：项目页只读镜像（10min 缓存），编辑一律跳 github.dev，禁止双写。
3. **暴露私有内容的 API 必须鉴权**（anon client getUser JWT）；因鉴权而异的响应 `Cache-Control` 必须带 `private`。
4. **发版按 VERSIONING.md**：feat→minor / fix→patch / 破坏性→major；多 commit 归并取最高档；24h 内追加修复并入当前版本；`docs:/chore:/refactor:` 不发版。
5. **提交前验证**：`npm test` 全绿 + `npm run build` 通过 + `npm run lint` 警告 ≤ 基线 12 条（对比改动前后数量）；改动核心流程（待办/目标/速记/复盘/主题）时加跑 `npx playwright test`（e2e/ 冒烟，本地 IndexedDB 模式无需 env）。
5b. **双实现改动**：动 local-repository 或 supabase-repository 后必须跑 `tests/repository-contract.test.ts`——同脚本双仓储逻辑快照对比，防漂移（曾抓到云端速记不刷新 updated_at）。
5c. **本 IDE 里长命令会被掐断**（验证前必读）：`npm test` / `npm run build` / `npx playwright test` 常被判定为 watch 服务，**10 秒后返回空输出且进程被杀**，拿不到任何结果——不要误读为超时或失败。**解法**：`Start-Process` 后台启动并重定向输出到日志（stdout 与 stderr **必须**写不同文件，PowerShell 否则直接报错），再 `Start-Sleep 8~9` 后 `Get-Content` 轮询，重复几轮即可（全量 vitest 约 60s，E2E 约 30s）。两个连带坑：① **含中文路径的命令会被编码破坏**，改用 `Get-ChildItem -Recurse -Filter package.json` 定位目录再 `Set-Location`；② 因此**中文 commit message 不能走 `-m`**，改走 `git commit -F <UTF-8 文件>`，中文文件名的 `git add` 用 `git add -u`。详见 `经验总结-审查核实与功能迭代执行.md` 第十三节。
6. **前端表单防连击**：所有 create/update mutation 的提交按钮在 isPending 时禁用（历史上目标/身体记录都因此重复过）。

## 避坑清单（每条都真实踩过）

- **改任何字段语义前先 `grep` 全部消费方**，UI 文案是语义的最终依据（v1.9 曾把「累计完成」改成「当日」导致 UI 错误且提交红测试）。
- **写 SQL 前先核对 migrations 里的真实表结构**（wb_health_logs 无 created_at，42703 教训）；**任何数据库迁移必须用户在场执行**，agent 只写文件不碰线上库。
- 提醒的 dismiss/restore 用乐观更新且**不 invalidate**——否则触发 /api/check-reminders 全量重跑（扫三表+发推送），UI 卡数秒。
- react-router `useParams` 已解码，目录名含中文只需发起端 `encodeURIComponent`，勿二次解码。
- `api/projects.ts` 与 `src/modules/projects/api.ts` 各有一份 ProjectInfo 类型 + `public/projects-status.json` 快照，**改字段三处同步**；前端字段用 optional 兼容 CDN 旧缓存。
- 纯函数不要导出在组件文件里（fast-refresh 警告），放 `*-view.ts` / `*-utils.ts` / `lib/`。
- 测试里 mock 网络时注意 QueryClientProvider 包裹；hot 页等接了 mutation 的组件必须有 Provider。
- git 后台报 `multi-pack-index: Permission denied` / `geometric repack failed` 不影响 commit/push，用 `git log` + `git status` 确认即可，勿慌。
- **Web 平台 API 写前必查沙箱约束**（2026-09-04 v1.23.2 全站崩溃教训，详录经验总结第十四节）：前台系统通知一律走 `registration.showNotification()`——`new Notification` 在 SW 控制的页面（本项目 autoUpdate + skipWaiting/clientsClaim，所有页面必被控制）与 iOS 上抛 `TypeError: Illegal constructor`；通知类增强能力调用全程 catch 静默，绝不冒泡到 ErrorBoundary。layout 内层 ErrorBoundary 的 `key={pathname}` 路由重置勿删（删了单页错误会粘死全站）。
- **E2E 全挂先查 5173 被谁占**（2026-09-06 v1.24 教训，详录经验总结第十五节）：本机其他项目的 vite 占着 5173 + `reuseExistingServer` 静默复用，会让全部用例打在别人的应用上——连最稳的用例都秒挂且 error-context 快照不是本项目时就是它；用 `E2E_PORT=xxx npx playwright test` 换端口重跑，别急着重构代码。
- **e2e 文本断言收敛到业务锚点作用域**：base-ui Dialog 关闭后 select 触发器/隐藏 listbox 节点仍留在 DOM，裸 `getByText` 会 strict 冲突——断言限定在 `[data-flip-id]` 行等业务作用域内。
- **「刷新后看不到新版本」先分清是部署没到还是设备没换**（2026-09-11 v1.24.0 教训，详录经验总结第十六节）：应用里没有硬编码版本号（版本 = 打包进去的 `CHANGELOG[0]`），显示旧版本 ⇒ 跑的是旧包。判定顺序：① 用 GitHub deployment status 证部署（`api.github.com/repos/<owner>/<repo>/commits/<sha>/status`，仓库 public 无需 token）；② 本地复现更新握手（造两个构建覆盖同一服务目录，**一次真刷新就该换包**；复现要用自带 SPA 回退 + `max-age=0, must-revalidate` 的静态服务，别用 `vite preview` 默认头——SW 能否发现新版取决于 sw.js 的缓存策略）。**已知真实缺口**：更新检查只在页面加载时发生（`src/pwa.ts` 的 `registerSW({ immediate: true })`），而已安装 PWA 隐藏 ≥5 分钟恢复前台会重播启动动画——观感像刷新却没有导航，因此根本不检查更新；修法见 `docs/plans/FIX_PLAN_SW_UPDATE_ON_RESUME.md`。
- **构建产物 copy 前先断言「这次构建独有的标记」**：`npm run build` = `tsc -b && vite build`，tsc 失败（如 TS6133 声明未使用）时 `dist` 保持上一次产物，而 `cp -r dist xxx` 照样成功——「copy 成功」会被误读成「构建成功」。2026-09-11 排查 SW 更新时差点把构建 A 当成 B。
- **验证线上产物要「一次测量取完」**（2026-10-15 教训）：先取 `index.html` 抽 <script src>、过一会儿再去取那个 JS —— 两次请求之间 Vercel 可能已经滚到新部署，于是你拿旧 hash 去请求、拿到的是 SPA 回退的 `index.html`（**HTTP 200 + text/html**），很容易误判成「线上 JS 缺失、应用打不开」。**一个脚本里连着取**，并且核对 `Content-Type` 是不是 `application/javascript`。
- **别拿产物 hash 比对来证明「部署到了」**：部署时 `VITE_*` 会被内联进 bundle（本地是 local 模式、线上是 cloud 模式），字节不同、hash 必然不同。要证部署请用 GitHub deployment status（`api.github.com/repos/<owner>/<repo>/commits/<sha>/status`，仓库 public 无需 token）。
- **改源码前先停掉 dev server**（2026-10-15 教训）：vite 的文件监视会占住 `src/` 下的文件，此时 edit/write 的原子替换（Windows ReplaceFileW）报 `EIO (Win32 32)`——不是权限问题、也不是文件损坏，纯粹是同名替换失败，重试多少次都一样。**先 kill 掉 dev server 再改**，改完重新起。
- **探针/脚本类排查的环境坑**：① 本机 vite dev server 只监听 `localhost`（::1），连 `127.0.0.1:<port>` 报 ERR_CONNECTION_REFUSED 不是服务没起来；② 脚本用 `import.meta.url` 取项目路径必须 `decodeURIComponent`（中文目录被百分号编码 → 静态服务 500）；③ 沙箱网络是白名单（`api.github.com` 通，`vercel.com` / `*.vercel.app` 全挡，先 `curl` 探可达性再定验证方案）；④ 收工必须删净临时目录/脚本/日志（`git status` 不留 untracked 探针文件）并 kill 后台进程。
- **迁移里的 CHECK 约束与代码写入的字面量必须一致，而 JS 测试替身看不见数据库约束**（2026-10-15 v1.28.5 教训）：`015` 建表时把 `wb_hot_items.ai_status` 的状态机写成 `pending/done/skipped/failed` —— 漏了 `processing`，而**同一个文件**里的 `wb_claim_items()` 领取条目时正是把它置为 `processing`。于是这个函数每次调用都抛 `23514 check_violation`：条目一条也领不出来 → `/api/digest-enrich` 稳定 500 → `/api/digest-build` 只能回 `built:false`。**整套单测全绿** —— 因为 Supabase 替身是 JS 写的，只认逻辑、不认 CHECK。**对策**：`tests/digest-schema.test.ts` 直接解析迁移 SQL，断言「代码与 SQL 写进该列的每个取值，都落在**最新一次** CHECK 定义里」，先跑红再修。**凡是数据库能拒绝的写入，都不要指望 JS 替身替你发现。**
- **`err instanceof Error ? err.message : '...'` 会吞掉 PostgREST 的错误**（同上）：PostgREST 的报错是**普通对象** `{ message, code, details, hint }`，不是 Error 实例 —— 于是线上只看到一句 `internal error`，真正的原因（那个 `23514`）连影子都没有，只能靠猜。**对策**：`api/digest.ts` 的 `errText()` 把各种形态摊平成可读文本；enrich 分支还逐段打 `stage` 标签，500 时一并回传「哪一段炸的 + 真正的原因」。**错误信息被吞掉，等于没有错误信息。**
- **调用大模型要连 `finish_reason` 与 `usage` 一起取回来**（2026-10-15 v1.28.6 教训）：只取 `content` 的话，「输出被截断」和「模型乱答」在日志里长得一模一样，只能靠猜。本项目的 `deepseek-flash` **默认走思考模式，而思考 token 计入 `max_tokens`**——线上实测一份 18 条真实标题的日报请求在 2000 额度里被 reasoning 吃掉 1925，正文只剩 100 出头，`finish_reason=length`、JSON 截断。**而同一份 prompt 换短标题时 reasoning 只要 871、能过**，所以这是个随输入长度漂移的坑。对策：`chat()` 读 `finish_reason`，截断当场抛错；默认发 `thinking: { type: 'disabled' }` 关掉思考（实测 reasoning 归零、快 2~4 倍、质量不降）；`maxTokens` 留足余量（只是上限，不额外计费）。
- **`?? ''` 会变成一个「合法字符串」被送进数据库**（2026-10-15 v1.28.7 教训）：`force` 入口写的是 `(await sb.auth.getUser()).data.user?.id ?? ''`，而那个 `sb` 是 `persistSession: false` 的客户端、**不存 session**——不带参数调 `getUser()` 只会返回 `null`，于是空串被当 uuid 传给 Postgres，得 `22P02 invalid input syntax for type uuid: ""`。**「立即生成」按钮在线上从来没有成功过。** ① 鉴权函数把 `userId` 与客户端**一起返回**，别让调用方再猜；② **测试替身必须忠实**——原来的 fake 每次都回一个用户，所以这个 bug 在 22 个用例里完全不可见；改成「只有显式传 token 才拿得到用户」+「`eq('user_id', '')` 返回 22P02」之后，用例立刻先红（`expected 500 to be 200`）再绿。**替身比真库宽松的地方，就是 bug 的藏身处。**
- **「服务端生成了但前端看不到」先查归属账号**（同上）：服务端写日报时归属用户来自 `DIGEST_USER_ID`，没配就取「库里的第一个用户」——**它未必是你在应用里登录的那个**。写错账号时前端被 RLS 过滤掉，表现是「还没有日报」而库里明明有那一行。自检现在会报出用户总数与来源；多用户环境请显式配 `DIGEST_USER_ID`。**凡是服务端替用户猜身份的地方，都要让这个猜测可见。**
- **已经生成过、已经付过钱的数据，要检查它到底有没有被用上**（2026-10-15 v1.29 教训）：AI 日报「信息太少」，查下来信息源没问题（25 个源里 19 个是科技/AI），问题在编排时只把 `{eventId, title, category}` 发给了模型——**enrich 阶段花过钱的两三句摘要一个字都没传**，模型只能对着标题硬编。同类信号：`wb_hot_items.ai_summary` 写进去之后再没人读过。**每加一条「生成 → 存储」的链路，都要顺手确认下游真的读了它。**

## 交付纪律（**与代码改动同等强制**）

> 来源：知识库 `E:\knowledge home\AGENTS.md` 第十节（用户 2026-08-03 写入）+ 第十六节。
> **本条曾经只写在知识库那份 AGENTS.md 里，而 agent 在项目仓库工作时读不到它——
> 结果整整一轮开发（v1.28.4→v1.30.3）没有做任何沉淀。规则写在了执行者读不到的地方，等于没写。**

**准则：每个任务完成之后，自动总结并写成文档。** 不等用户提醒，不留到"下次"。**先总结，再交付。**

1. **时机**：任务交付结果**之前**完成总结落盘。
2. **内容四要素**：做了什么（目标→动作）· 关键决策与理由（含可回滚性）·
   验证方式与结果（量化指标优先，测试/复现证据）· 遗留事项与用户侧操作。
3. **写入三个位置（缺一不可）**：

   | 位置 | 路径 | 用途 |
   |---|---|---|
   | 项目内 | `docs/lessons-learned.md` | 项目专属经验，跟着仓库走（单文件，追加） |
   | Obsidian 知识库 | 项目经验 → `30-项目/个人工作台/`；<br>跨项目通用经验 → `40-经验教训/<主题>/` | 知识管理（**按主题，不按项目名镜像**） |
   | 操作流水 | `91-MOC/操作日志.md` 追加一行 | **必做** |

4. **格式**：vault 笔记 frontmatter 需含 `source: claude` + `type`（如 `t-经验`）+ `status`；
   正文按 **问题描述 → 根因 → 解决方案 → 如何避免** 组织；文件名用 `日期-主题`；
   新笔记**至少 1 条入链**（挂 `_Index` 或门户口），禁悬空链接。
5. **git**：vault 笔记 commit + push（**显式 add，禁 `git add -A`**）；项目源码按本仓库规则。

**自查问句**：这次改动有没有值得记录的经验？交付之前问一遍。

---

## 工作流程 SOP

- **常规修改**：计划 → 改 → 模块测试 → 全量验证 → 分模块 commit（`feat(scope)`/`fix(scope)`/`docs`）→ push。
- **夜间托管**：只做纯前端/纯新增文件/可测试验证的工作；**不做**任何需要迁移、需要真实数据验证、需要产品决策的事。
- **并行代理**：文件集必须互斥（含测试文件），代理不跑全局 build/test（由主线统一验证），任务书写明禁区清单与代码风格要求。
- **接手红测试**：先 `git log -p` 定位引入者，再看消费方定语义——恢复正确实现，不迁就错误实现改测试。
- **发现新问题**：只记录汇报，不顺手修（防止改动面扩散）。
