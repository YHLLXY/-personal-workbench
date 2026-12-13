# 工作台六项优化调研记录

2026-12-13 · v1.39.0 · 代码基线 `dc465bd` · [查看待确认的开发计划](PLAN_2026-12-13_任务快录与子任务、DeepSeek及天气体验.md)

**最值得先改的是任务入口。** 现在可以正确保存「交报告 #学习」，少一个空格、换成全角井号，结果就不同。用户说的「属性没有体现」还涉及星标、优先级与标签的区别。子任务也有类似的问题，操作面板能添加清单，新建和编辑表单却没有入口。

## 1. 快录实测

通过仓库已有的 tsx 在内存调用 `src/modules/overview/task-planning.ts → parseQuickTask`，本地今天和默认日均设为 2026-12-13。下表是原函数输出，未提交到用户数据库。没有拿到用户当时输入的原句，不能据此断定他触发了哪一项。

|输入|解析出的标题|标签或其他结果|
|---|---|---|
|交报告 #学习|交报告|学习|
|交报告#学习|原文|无标签|
|交报告 ＃学习|原文|无标签|
|#学习 交报告|原文|无标签|
|交报告 #学习#论文|原文|无标签|
|交报告 #学习。|交报告|标签夹带句号「学习。」|
|交报告 #焦点 #重要|交报告|焦点、重要两个普通标签，未生成 focus 或 priority|
|交报告 #学习 #论文|交报告|学习、论文|
|交报告 #|原文|无标签，界面没有候选|
|处理 #7 的回复|原文|无标签|
|交报告 #7|交报告|7，同一编号在末尾含义改变|
|学习 C#|原文|无标签|
|查 https://a.cn/#demo|原文|无标签|
|明天 14：30 交报告 #学习|交报告|12 月 14 日 14:30，学习|

**三个入口要一起验。** `task-planner.tsx` 预览日期、时间与标签。`src/app/quick-capture.tsx` 勾选「将来」会绕开解析，直接保存原标题。`task-form.tsx` 的标题走原文，标签框只按中英文逗号分隔，手填井号可能得到双井号。任务行用 `#` 加标签名展示，`overview/api.ts → filterTasks` 搜索的是裸名称。即使保存正确，搜索「#学习」也可能找不到它。双仓储 create 已接收 tags、priority、focus、checklist，不能将上述表现一概归为数据库丢字段。

## 2. 子任务的真实边界

|核查位置|代码事实|设计约束|
|---|---|---|
|`src/lib/db/types.ts`、迁移 011、双仓储|每个 ChecklistItem 有 id、text、done，随任务存储|可以复用一层子任务，独立排期与跨任务依赖另议|
|`task-actions-sheet.tsx`、`today-tasks.tsx`、`task-item.tsx`|空清单默认折叠。面板可以增删勾选，回调只写 checklist。列表能看到进度和下一步|进度变入口，最后一勾接入完成动作。保留按 ID 找最新任务、防重复提交与失败保稿|
|`task-form.tsx`、`task-dialog.tsx`|桌面弹窗与手机底部表单共用 TaskForm，提交未包含 checklist|新增与编辑只做一套草稿，取消不写。更新未碰的字段时避免用旧清单覆盖新值|
|`task-rules.ts`、`use-task-actions.ts`|普通完成与重复任务推进不同。completeMany 另算补丁。当前撤销校验对字段使用严格相等|数组重新查询会换引用，撤销必须按有序内容比较。防重复提交也要覆盖不同入口|
|`day-plan-api.ts`、`src/lib/day-plan.ts`、迁移 019、020|完成按推进前计划日记账，无日期完成时现有函数用当天。学习量取父任务。撤销按当天完成记录检索|不改历史统计口径。当天之外的旧完成不要直接撤回。任务保存和计划记账是两次操作|
|`src/lib/db/types.ts → applyTaskPatch`、云端 updateTask|传入 status 会派生或清空 completedAt。重复任务完成同一行滚到下一期|全部完成不能统一写 done。新建和编辑时要专测时间戳、重复与状态字段的组合|

**复审衔接。** 读过 12 月 7 日复审、12 月 8 日交接和 12 月 12 日计划。当前仓库迁移到 020，前案中 021–023 的任务链、撤权和 AI 方案尚无对应迁移。任务主键是 id，计划主键为 user_id、plan_date、task_id。子任务没有独立记录，不需要先做依赖图。独立 AI 草稿与后续确认可以分开设计，涉及配额和批量落库的数据库验证仍须在隔离库完成。

## 3. 其他模块的核查结果

- **开场**。`src/app/boot-scene.ts` 固定 1650 ms 播放、280 ms 淡出。`boot-animation.css` 的江岸入场 2.2 s、文字 0.48 s。只替换定时器会令一秒档在构图未稳定时结束。设置页 AppearanceSection 已有本机开关，开场已支持点按、键盘、切后台结束和减少动态效果。
- **天气**。`api/weather.ts` 已要了重庆时区的实况、逐时和 8 天日数据，详情有 24 小时、日月轨迹及空气等，周列表标题写七日但截取上限为 8 条。`weather-card.tsx` 重复标重庆，缺高低温用 0，外层是带 role 的 div，缺原生按键交互。`src/lib/weather.ts` 在小时序列过期时回到首项，未知天气码默认晴。开场的校验更严格，但缓存记录的是取回时间。CDN 可返回旧响应，须核对源数据时刻。
- **天气的两条请求**。`weather-data.ts` 用 Promise.allSettled 等待天气与空气，空气即使是可选也会拖慢首屏，成功 HTTP 下的坏 JSON 仍会抛错。开场与首页已有 `forecast.ts` 在途合并。首页在 `src/app/home.tsx` 和 `overview-home.tsx` 分别挂载桌面与手机卡片，需核查隐藏副本的请求、弹层和可访问性。
- **DeepSeek**。`api/digest.ts` 已有服务端模型配置、JWT 校验、JSON 输出与截断判断。当前 chat() 的响应读取没有提取 usage，不能假定已记录用量。没有读取密钥、调用付费模型或核实线上环境变量。待办输入可能含私人内容，必须明确发送时机。
- **日报**。`daily-digest.tsx` 可以选历史日、复制 Markdown、查看来源并重新生成。前端 useRebuildDigest 未带日期，服务端 force 用 todayShanghai()。看历史日报时出现「重新生成」易误解。已有 ai_summary 参与编排，可以直接改善阅读和来源回查，无需多一次模型调用。

## 4. 参考产品、开源工程与技能

以下为 2026-12-13 访问的官方说明或项目仓库，只借鉴交互与工程方法。没有安装第三方技能、引入依赖或复制素材。

|参考|值得借鉴的部分|在工作台的取舍|
|---|---|---|
|[Vikunja Quick Add Magic](https://vikunja.io/help/quick-add-magic/) 与 [Todoist 快捷语法](https://www.todoist.com/help/todoist/features/use-keyboard-shortcuts-in-todoist-Wyovn2)|输入时可以明确指定多种属性，各产品的符号含义不同|保留本项目井号标签习惯，把「属性」和「标签」分组显示，不把井号改为项目|
|[Todoist 多条粘贴](https://www.todoist.com/help/todoist/features/add-or-manage-multiple-tasks-in-todoist-PcPoskdUp) 与 [Task Capture Assist](https://www.todoist.com/help/todoist/todoist-and-ai/capture-tasks-from-text-images-and-documents-cAflh0WKe)|长文本可先检查、删改候选，再统一确认|保留普通保存。多行或长句就地展开，发给 DeepSeek 前有明确动作|
|[Super Productivity 子任务说明](https://github.com/super-productivity/super-productivity/blob/master/docs/wiki/4.11-Subtasks.md) 与 [Todoist 子任务](https://www.todoist.com/help/todoist/features/use-sub-tasks-in-todoist-kMamDo)|进度汇总、子项单独完成，重复父任务有重置需求|沿用一层清单。全勾自动完成由这次需求确定，避免套入独立子任务的计时、日期和多级排序|
|[Breezy Weather](https://github.com/breezy-weather/breezy-weather)|小组件与逐时、逐日信息分层|常驻卡负责近期决策，详细预报在弹层，保留重庆地貌|
|[Folo](https://github.com/RSSNext/Folo)|信息流与 AI 摘要并存|日报重点可直达原事件和来源，转任务时带回原文链接|
|[Vercel React Best Practices](https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md) 与 [Anthropic Webapp Testing](https://github.com/anthropics/skills/blob/main/skills/webapp-testing/SKILL.md)|并行取数、按需加载和用真实页面定位交互问题|沿用 Vite、React Query 和仓库 Playwright。只参考与当前技术栈相符的检查项|
|本机 write-spec、frontend-design|从用户场景推验收规则，先核对原有视觉语言|使用现有界面截图与设计变量审稿，本文与计划分开，审批前不改产品|

## 5. 有决策价值的接口细节

- [DeepSeek 对话接口](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/) 支持 JSON 输出及关闭思考。必须在提示中指定 JSON，仍需处理空白正文、截断、非预期结束和字段越界。保留 finish_reason 与 usage，具体模型按服务端配置核对[模型列表与计费](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。不在文案中承诺固定单价。
- [Supabase getUser](https://supabase.com/docs/reference/javascript/auth-getuser) 与[数据库函数](https://supabase.com/docs/guides/database/functions)说明了核验身份与数据库执行权限的边界。服务端验证本次令牌，库函数从当前身份判定归属，限制执行角色。配额不能只存在一个函数实例的内存。
- [Open-Meteo 逐小时字段](https://open-meteo.com/en/docs)明确温度是整点值，降水概率和降水量对应这个整点往前的一小时。以 15:00 行为例，应显示「14–15 时降水概率」，不能显示成「15–16 时」。[空气质量接口](https://open-meteo.com/en/docs/air-quality-api)的 us_aqi 应明确标为美标，页面说明数据来源 Open-Meteo 与 CAMS。
- [W3C 组合框](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)提供选择候选和退出列表的键盘行为。[文本对比](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)与[交互动效](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html)用于审查可读性、反馈与减少动态效果。

## 6. 视觉核对与证据范围

回看 v1.39.0 的 375px 任务页与桌面总览截图。手机首行同时有拖动柄、勾选框、星标、圆点、下一步、更多、焦点和清单文字。计划合并重复信号，腾出的空间给可点的子任务进度。天气卡与今日热点同排，手机在焦点和任务之前，应限制默认高度。旧截图使用演示数据，不能用它推断线上字段缺失。

按 `src/index.css` 实色令牌和 WCAG 相对亮度公式计算，浅色白卡上主绿约 3.94∶1、灰绿辅助字约 3.16∶1、深灰蓝前景约 8.81∶1。深色卡上主绿约 5.99∶1。浅色小字和按钮说明优先用深色前景，保留原绿做图形。若需绿字，候选深绿 #456C59 对白约 5.93∶1。最终验实际叠色、悬停与焦点态。

本轮实测覆盖原快录函数和颜色计算。子任务、日报和天气结论来自代码路径与过往界面，未在用户账号复现。所有新交互、时长、AI 质量和并发指标均为开发后的验收目标。
