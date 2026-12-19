import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LocalRepository } from '../src/lib/db/local-repository'
import { SupabaseRepository } from '../src/lib/db/supabase-repository'
import type { WorkbenchRepository } from '../src/lib/db/types'

// 构造函数会走 getSupabaseClient（无 env 时真实 createClient 抛错）——注入每用例新建的 fake
const holder = vi.hoisted(() => ({ fake: null as unknown as SupabaseClient }))
vi.mock('../src/lib/db/supabase-client', () => ({ getSupabaseClient: () => holder.fake }))

/**
 * 仓储契约测试：同一套业务操作脚本分别跑在 LocalRepository 与 SupabaseRepository（有状态 fake）上，
 * 断言两者的「逻辑快照」一致。双实现是手写同步的，这类测试防止一处改了另一处漂移
 * （如 v1.11 身体记录「当日覆盖」就曾需要两边各改一遍）。
 *
 * fake 语义映射（对应真实 Supabase 行为）：
 * - insert 自动补 created_at/updated_at（真实库有 default now()）
 * - upsert 按 onConflict 键合并：保留旧行 id/created_at，JSON 序列化丢弃 undefined 键（supabase-js 真实行为）
 * - delete wb_habits 级联清理 wb_habit_logs（迁移 001 的 on delete cascade）
 * - update(...) 不带 select 的直接 await（deleteHabit 的行动解绑）与带 .select().single() 的返回行，两种都要支持
 */

type Row = Record<string, unknown>

function fakeSupabase(): SupabaseClient {
  const db: Record<string, Row[]> = {}
  const rowsOf = (name: string): Row[] => (db[name] ??= [])
  const dropUndefined = (p: Row): Row => JSON.parse(JSON.stringify(p))
  // 真实库 default now() 的列：insert 未带时自动补
  const withDefaults = (name: string, p: Row): Row => {
    const now = new Date().toISOString()
    const out: Row = { ...p }
    if (['wb_tasks', 'wb_habits', 'wb_notes', 'wb_exams', 'wb_focus_sessions', 'wb_papers'].includes(name) && out.created_at == null) out.created_at = now
    if (name === 'wb_notes' && out.updated_at == null) out.updated_at = now
    if (name === 'wb_focus_sessions' && out.start_at == null) out.start_at = now
    if (name === 'wb_reviews' && out.updated_at == null) out.updated_at = now
    if (name === 'wb_folders' && out.sort == null) out.sort = 0
    if (['wb_push_subscriptions', 'wb_reminders', 'wb_plan_items'].includes(name) && out.created_at == null) out.created_at = now
    return out
  }
  const applyUpdate = (name: string, payload: Row, col: string, val: unknown): Row[] => {
    const rows = rowsOf(name)
    const merged: Row[] = []
    for (const r of rows) {
      if (r[col] === val) { const next = { ...r, ...dropUndefined(payload) }; rows.splice(rows.indexOf(r), 1, next); merged.push(next) }
    }
    return merged
  }
  const cmp = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? '')))

  function from(name: string): Record<string, unknown> {
    const ctx = { filters: [] as Array<(r: Row) => boolean> }
    const matched = () => rowsOf(name).filter(r => ctx.filters.every(f => f(r)))
    const b: Record<string, unknown> = {
      select: () => {
        ctx.filters = []
        // 支持链式多列 .order().order()：依次做稳定排序（后序 key 优先级低），语义与 PostgREST 一致
        const sorts: Array<{ col: string; asc: boolean }> = []
        const apply = (rows2: Row[]) => {
          let out = [...rows2]
          for (const { col, asc } of [...sorts].reverse()) {
            out = out.sort((a, b2) => (asc ? cmp(a[col], b2[col]) : -cmp(a[col], b2[col])))
          }
          return out
        }
        const node: Record<string, unknown> = {
          order: (col: string, o?: { ascending?: boolean }) => { sorts.push({ col, asc: o?.ascending !== false }); return node },
          eq: (c: string, v: unknown) => { ctx.filters.push(r => r[c] === v); return node },
          limit: () => node,
          // 必须与 then 一样先 apply(sorts)：真实 PostgREST 的 order 对 maybeSingle 同样生效，
          // mock 不排序会让「更新到任意一行」这类缺陷测不出来（v1.26 补）
          maybeSingle: () => Promise.resolve({ data: apply(matched())[0] ?? null, error: null }),
          then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve({ data: apply(matched()), error: null }).then(res, rej),
        }
        return node
      },
      insert: (payload: Row) => {
        const row = withDefaults(name, dropUndefined(payload))
        rowsOf(name).push(row)
        return { select: () => ({ single: () => Promise.resolve({ data: row, error: null }) }) }
      },
      update: (payload: Row) => ({
        eq: (col: string, val: unknown) => {
          const updated = applyUpdate(name, payload, col, val)
          return {
            select: () => ({ single: () => Promise.resolve({ data: updated[0] ?? null, error: null }) }),
            then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ error: null }).then(res, rej),
          }
        },
        // deleteFolder 用 .in 批量清 folder_id（v1.24 子树对齐）
        in: (col: string, vals: unknown[]) => {
          const updated: Row[] = []
          for (const val of vals) updated.push(...applyUpdate(name, payload, col, val))
          return {
            select: () => ({ single: () => Promise.resolve({ data: updated[0] ?? null, error: null }) }),
            then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ error: null }).then(res, rej),
          }
        },
      }),
      upsert: (payload: Row, opts?: { onConflict?: string }) => {
        const keys = (opts?.onConflict ?? '').split(',').map(s => s.trim()).filter(Boolean)
        const clean = dropUndefined(payload)
        const existing = keys.length ? rowsOf(name).find(r => keys.every(k => r[k] === clean[k])) : undefined
        let merged: Row
        if (existing) {
          merged = { ...existing, ...clean } // 冲突合并保留旧行 id/created_at（真实主键 upsert 行为）
          rowsOf(name).splice(rowsOf(name).indexOf(existing), 1, merged)
        } else {
          merged = withDefaults(name, clean)
          rowsOf(name).push(merged)
        }
        return {
          select: () => ({ single: () => Promise.resolve({ data: merged, error: null }) }),
          then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ error: null }).then(res, rej),
        }
      },
      // delete 支持链式 eq（v1.35：deletePlanItem 用 .eq('plan_date').eq('task_id') 双条件）、
      // 批量 .in（deleteFolder 删子树）与直接 await（importAll 的 .neq('id','')）
      delete: () => {
        const build = (conds: Array<[string, unknown]>): Record<string, unknown> => ({
          eq: (col: string, val: unknown) => build([...conds, [col, val]]),
          in: (col: string, vals: unknown[]) => {
            const rows = rowsOf(name)
            for (const r of [...rows]) if (vals.includes(r[col])) rows.splice(rows.indexOf(r), 1)
            return Promise.resolve({ error: null })
          },
          then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
            const rows = rowsOf(name)
            for (const r of [...rows]) if (conds.every(([c, v]) => r[c] === v)) rows.splice(rows.indexOf(r), 1)
            // 迁移 001：wb_habit_logs.habit_id 对 wb_habits on delete cascade
            if (name === 'wb_habits') {
              const id = conds.find(([c]) => c === 'id')?.[1]
              db['wb_habit_logs'] = rowsOf('wb_habit_logs').filter(l => l.habit_id !== id)
            }
            return Promise.resolve({ error: null }).then(res, rej)
          },
        })
        return build([])
      },
    }
    return b
  }
  const receipts = new Map<string,Row[]>()
  const issued=new Set<string>()
  async function rpc(name:string,args:{k?:string;payload?:Row[];kind?:string;item?:Row;item_id?:string;day_key?:string}={}) {
    const {k,payload,kind,item,item_id,day_key}=args
    if(name==='wb_merge_item' && kind && item){
      const keys:Record<string,string[]>={wb_tasks:['id'],wb_reviews:['review_date'],wb_habit_logs:['habit_id','log_date'],wb_plan_items:['plan_date','task_id']}
      const clean=dropUndefined(item)
      const row=rowsOf(kind).find(r=>keys[kind].every(key=>r[key]===clean[key]))
      if(row){
        if(kind!=='wb_tasks') Object.assign(row,clean,{id:row.id})
        return {data:row,error:null}
      }
      const created=withDefaults(kind,clean)
      rowsOf(kind).push(created)
      return {data:created,error:null}
    }
    if(name==='wb_delete_item' && kind && item_id){
      const ids=new Set([item_id])
      if(kind==='wb_folders'){
        let size=0
        while(size!==ids.size){
          size=ids.size
          for(const f of rowsOf(kind)) if(ids.has(String(f.parent_id))) ids.add(String(f.id))
        }
        for(const p of rowsOf('wb_papers')) if(ids.has(String(p.folder_id))) p.folder_id=null
      }
      if(kind==='wb_habits'){
        db.wb_habit_logs=rowsOf('wb_habit_logs').filter(l=>l.habit_id!==item_id)
        applyUpdate('wb_growth_actions',{habit_id:null},'habit_id',item_id)
      }
      db[kind]=rowsOf(kind).filter(r=>kind==='wb_plan_items'?r.plan_date!==day_key||r.task_id!==item_id:!ids.has(String(r.id)))
      return {data:true,error:null}
    }
    if (name==='wb_issue_batch_v2') {
      const data=crypto.randomUUID()
      issued.add(data)
      return {data,error:null}
    }
    if (!k) throw Error('missing key')
    const original=receipts.get(k)
    if (name==='wb_lookup_batch_v2') return {data:original?{status:'created',ids:original.map(r=>r.id)}:issued.has(k)?{status:'pending'}:null,error:null}
    if (name!=='wb_submit_batch_v2' || !issued.has(k) || !payload) throw Error('unknown')
    if (original && JSON.stringify(payload)!==JSON.stringify(original)) return {error:new Error('conflict')}
    if (!original) { rowsOf('wb_tasks').push(...payload); receipts.set(k,structuredClone(payload)) }
    return {data:{status:'created',ids:payload.map(r=>r.id)},error:null}
  }
  const client = { rpc, from: (name: string) => from(name), auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) } }
  // 测试专用后门：直接铺行，用来构造「库里已存在历史重复行」这种经公开接口造不出来的场景（v1.26）
  return Object.assign(client, { __seed: (n: string, rows: Row[]) => { db[n] = rows } }) as unknown as SupabaseClient
}

const TODAY = '2026-08-29'

/** 业务脚本：日常高频操作全链路，返回与 id 无关的逻辑快照 */
async function runScript(repo: WorkbenchRepository) {
  // —— 习惯与打卡：创建 2 个 → 同日覆盖 → 删除一个（级联）——
  const h1 = await repo.createHabit({ name: '运动', targetPerDay: 1 })
  const h2 = await repo.createHabit({ name: '阅读', icon: '📖' })
  await repo.setHabitLog(h1.id, TODAY, 1)
  await repo.setHabitLog(h1.id, TODAY, 2) // 同habit同日 upsert 覆盖
  await repo.setHabitLog(h2.id, TODAY, 1)
  const logs = await repo.listHabitLogs()
  const habitSnap = [h1, h2].map(h => ({ name: h.name, icon: h.icon, targetPerDay: h.targetPerDay, count: logs.find(l => l.habitId === h.id && l.logDate === TODAY)?.count ?? null }))
  await repo.deleteHabit(h2.id)
  const logsAfterDelete = await repo.listHabitLogs()
  const habitCascade = { habitRows: (await repo.listHabits()).length, logsForH2: logsAfterDelete.filter(l => l.habitId === h2.id).length }

  // —— 任务：创建 → 完成 → 焦点 → 删除 ——
  const t1 = await repo.createTask({ title: '写周报', dueDate: TODAY })
  const t2 = await repo.createTask({ title: '背单词', dueDate: TODAY, tags: ['英语'] })
  await repo.updateTask(t1.id, { status: 'done' })
  await repo.updateTask(t2.id, { focus: true })
  await repo.deleteTask(t1.id)
  const tasks = await repo.listTasks()
  const taskSnap = tasks.filter(t => [t1.id, t2.id].includes(t.id)).map(t => ({
    title: t.title, status: t.status, dueDate: t.dueDate, focus: t.focus, tags: t.tags, hasCompletedAt: t.completedAt != null,
  }))

  // —— 任务 v1.24：repeat/checklist 往返（含部分更新只动 checklist）——
  const rt = await repo.createTask({
    title: '重复任务', dueDate: TODAY,
    repeat: { freq: 'weekly', interval: 1, weekdays: [1, 3], anchor: 'due' },
    checklist: [{ id: 'c1', text: '第一步', done: false }, { id: 'c2', text: '第二步', done: true }],
  })
  await repo.updateTask(rt.id, { checklist: [{ id: 'c1', text: '第一步', done: true }] })
  const rtAfter = (await repo.listTasks()).find(t => t.id === rt.id)
  const repeatSnap = { repeat: rt.repeat ?? null, checklistLen: rt.checklist?.length ?? 0, checklistAfter: rtAfter?.checklist ?? [] }

  // —— 任务 v1.25：备注往返（创建带 note → 不带 note 键的 patch 须保留 → 显式 null 须清空）——
  const nt = await repo.createTask({ title: '带备注任务', dueDate: TODAY, note: '先查资料再动手' })
  await repo.updateTask(nt.id, { focus: true }) // 不带 note 键：备注必须原样保留（本地 spread / 云端丢 undefined 键两条路径都对齐）
  const noteKept = (await repo.listTasks()).find(t => t.id === nt.id)?.note ?? null
  await repo.updateTask(nt.id, { note: null }) // 显式 null：清空
  const noteCleared = (await repo.listTasks()).find(t => t.id === nt.id)?.note ?? null
  const taskNoteSnap = { created: nt.note ?? null, kept: noteKept, cleared: noteCleared }

  // —— 任务 v1.24：sort 烘焙排序（高→中→低）+ 中点手动排序（低插到高/中之间）——
  const hi = await repo.createTask({ title: '高优先', priority: 'high', dueDate: TODAY })
  const md = await repo.createTask({ title: '中优先', priority: 'medium', dueDate: TODAY })
  const lo = await repo.createTask({ title: '低优先', priority: 'low', dueDate: TODAY })
  const titlesByIds = async (ids: string[]) => (await repo.listTasks()).filter(t => ids.includes(t.id)).map(t => t.title)
  const bakedOrder = await titlesByIds([hi.id, md.id, lo.id])
  const afterBake = await repo.listTasks()
  const hiSort = afterBake.find(t => t.id === hi.id)!.sort
  const mdSort = afterBake.find(t => t.id === md.id)!.sort
  await repo.updateTask(lo.id, { sort: (hiSort + mdSort) / 2 })
  const movedOrder = await titlesByIds([hi.id, md.id, lo.id])
  const orderSnap = { bakedOrder, movedOrder }

  // —— 任务 v1.24：半序稳健性——两锚点间连续 50 次中点插入，全程严格降序（double 精度余量）——
  const anchorTop = await repo.createTask({ title: '锚顶', dueDate: TODAY })
  const anchorBottom = await repo.createTask({ title: '锚底', dueDate: TODAY })
  await repo.updateTask(anchorTop.id, { sort: 3e13 })
  await repo.updateTask(anchorBottom.id, { sort: 1e13 })
  const insertedIds: string[] = []
  let lower = 1e13
  for (let i = 0; i < 50; i++) {
    const t = await repo.createTask({ title: `插入${i}`, dueDate: TODAY })
    const mid = (3e13 + lower) / 2
    await repo.updateTask(t.id, { sort: mid })
    lower = mid
    insertedIds.push(t.id)
  }
  const halfSorts = (await repo.listTasks())
    .filter(t => [anchorTop.id, anchorBottom.id, ...insertedIds].includes(t.id))
    .map(t => t.sort)
  const halfSnap = { count: halfSorts.length, strictlyDesc: halfSorts.every((v, i) => i === 0 || v < halfSorts[i - 1]) }

  // —— 删除撤销 v1.35：restoreTask 必须保留原 id（计划项 / 专注记录都按 id 引用它）——
  const delTarget = await repo.createTask({ title: '误删的任务', dueDate: TODAY })
  await repo.deleteTask(delTarget.id)
  const goneAfterDelete = (await repo.listTasks()).some(t => t.id === delTarget.id)
  await repo.restoreTask(delTarget)
  const restored = (await repo.listTasks()).find(t => t.id === delTarget.id)
  await repo.restoreTask(delTarget) // 连点两次撤销必须幂等，不产生第二行
  const restoreSnap = {
    goneAfterDelete,
    sameId: restored?.id === delTarget.id,
    title: restored?.title,
    rowsWithId: (await repo.listTasks()).filter(t => t.id === delTarget.id).length,
  }

  // —— 每日计划项 v1.35：物化幂等 → 完成 → 只写传入字段（不清 moved_to） → 撤销 → 改期 → 撤销改期 ——
  const planRows = async () => (await repo.listPlanItems())
    .filter(i => i.taskId === 'plan-t1')
    .map(i => ({ planDate: i.planDate, title: i.title, goalId: i.goalId, amount: i.amount, done: i.doneAt !== null, movedTo: i.movedTo }))
    .sort((a, b) => a.planDate.localeCompare(b.planDate))
  await repo.upsertPlanItem({ planDate: TODAY, taskId: 'plan-t1', title: '写实验报告', amount: 5 })
  await repo.upsertPlanItem({ planDate: TODAY, taskId: 'plan-t1', title: '写实验报告', amount: 5 }) // 幂等：仍只有一行
  const planAfterMaterialize = await planRows()
  await repo.upsertPlanItem({ planDate: TODAY, taskId: 'plan-t1', doneAt: '2026-08-29T10:00:00.000Z' }) // 只写 done_at
  const planAfterDone = await planRows()
  await repo.upsertPlanItem({ planDate: '2026-08-30', taskId: 'plan-t1', title: '写实验报告', movedTo: null }) // 改期后的新行
  await repo.upsertPlanItem({ planDate: TODAY, taskId: 'plan-t1', movedTo: '2026-08-30' })
  const planAfterMove = await planRows()
  await repo.deletePlanItem('2026-08-30', 'plan-t1') // 撤销改期：抹掉目标日那条
  await repo.upsertPlanItem({ planDate: TODAY, taskId: 'plan-t1', movedTo: null })
  const planAfterUnmove = await planRows()
  const planSnap = { planAfterMaterialize, planAfterDone, planAfterMove, planAfterUnmove }

  // —— 身体记录：体重当日覆盖 / 运动多条 ——
  await repo.createHealthLog({ logDate: TODAY, type: 'weight', value: 62.5 })
  await repo.createHealthLog({ logDate: TODAY, type: 'weight', value: 63.1 })
  await repo.createHealthLog({ logDate: TODAY, type: 'weight', value: 63.4 })   // 第 3 次：必须仍只有 1 行（v1.26）
  await repo.createHealthLog({ logDate: TODAY, type: 'exercise', value: 30 })
  await repo.createHealthLog({ logDate: TODAY, type: 'exercise', value: 45 })
  const health = await repo.listHealthLogs().then(ls => ls.filter(l => l.logDate === TODAY))
  const healthSnap = {
    weightRows: health.filter(l => l.type === 'weight').map(l => l.value),
    exerciseRows: health.filter(l => l.type === 'exercise').map(l => l.value).sort((a, b) => a - b),
  }

  // —— 学习目标：创建 → 进度推进 → 完成 → 恢复 → 显式 completedAt 采纳（v1.24 对齐云端丢弃的漂移）——
  const g = await repo.createStudyGoal({ title: '刷题 50 道', target: 50, deadline: '2026-09-15', note: '每天 5 道' })
  await repo.updateStudyGoal(g.id, { progress: 10 })
  await repo.updateStudyGoal(g.id, { progress: 50 })
  await repo.updateStudyGoal(g.id, { status: 'done' })
  const goalAfterDone = (await repo.listStudyGoals()).find(x => x.id === g.id)
  await repo.updateStudyGoal(g.id, { status: 'active' })
  const goalAfterReopen = (await repo.listStudyGoals()).find(x => x.id === g.id)
  await repo.updateStudyGoal(g.id, { completedAt: '2026-01-01T00:00:00.000Z' })
  const goalAfterExplicit = (await repo.listStudyGoals()).find(x => x.id === g.id)
  const goalSnap = {
    doneAt: goalAfterDone?.completedAt != null,
    reopenCleared: goalAfterReopen?.completedAt == null,
    explicitCompletedAt: goalAfterExplicit?.completedAt === '2026-01-01T00:00:00.000Z',
    fields: { title: goalAfterExplicit?.title, target: goalAfterExplicit?.target, progress: goalAfterExplicit?.progress, deadline: goalAfterExplicit?.deadline, note: goalAfterExplicit?.note },
  }

  // —— 论文：finishedAt 跟随状态 ——
  const p1 = await repo.createPaper({ title: '契约论文', authors: 'Someone', arxivId: null, url: null, status: 'reading', rating: 4, note: null, type: 'paper', folderId: null, tags: [], content: null, summary: null, keywords: [], source: null })
  await repo.updatePaper(p1.id, { status: 'done' })
  const afterDone = (await repo.listPapers()).find(x => x.id === p1.id)
  await repo.updatePaper(p1.id, { status: 'reading' })
  const afterReopen = (await repo.listPapers()).find(x => x.id === p1.id)
  const paperSnap = { doneAt: afterDone?.finishedAt != null, reopened: afterReopen?.finishedAt == null }

  // —— 速记：创建/标签/归档（间隔数毫秒避免同毫秒时间戳碰撞的排序抖动）——
  const tick = () => new Promise(r => setTimeout(r, 3))
  const n1 = await repo.createNote('灵感一闪', '想法')
  await tick()
  await repo.updateNote(n1.id, { tags: ['想法', '灵感'] })
  await tick()
  await repo.createNote('随手记')
  await tick()
  await repo.updateNote(n1.id, { pinned: true })
  await repo.updateNote(n1.id, { content: '灵感一闪（补充）', archived: true })
  const notes = await repo.listNotes()
  const pinnedFirst = notes[0]?.pinned === true // 置顶笔记必须排最前（pinned 优先于 updated_at）
  const noteSnap = notes.filter(n => [n1.id].includes(n.id) || n.content === '随手记').map(n => ({ content: n.content, tags: n.tags, archived: n.archived, pinned: n.pinned }))

  // —— 复盘：两次 upsert 同日合并（第二次只传 mood，其余字段保留）——
  await repo.upsertReview(TODAY, { mood: 4, summary: '稳', planTomorrow: '明天跑步' })
  await repo.upsertReview(TODAY, { mood: 5 })
  const reviews = await repo.listReviews()
  const reviewSnap = reviews.filter(r => r.reviewDate === TODAY).map(r => ({ mood: r.mood, score: r.score, summary: r.summary, planTomorrow: r.planTomorrow }))

  // —— 考试：创建 → 更新 → 删除（v1.24 契约补盲）——
  const e1 = await repo.createExam({ title: '期中考', examDate: '2026-09-15', examTime: '09:00', subject: '数学' })
  const e2 = await repo.createExam({ title: '英语听力', examDate: '2026-09-20' })
  await repo.updateExam(e1.id, { subject: '高等数学' })
  await repo.deleteExam(e2.id)
  const examSnap = (await repo.listExams()).filter(x => x.id === e1.id).map(x => ({ title: x.title, examDate: x.examDate, examTime: x.examTime, subject: x.subject }))

  // —— 成长行动：steps/targets JSON 往返 + 状态更新（v1.24 契约补盲）——
  const ga = await repo.createGrowthAction({ no: 1, title: '深呼吸', emoji: '🌿', category: '身心', why: '降焦虑', steps: ['吸气 4s', '屏息 4s', '呼气 6s'], targets: ['每天 3 次'], verify: '打卡记录', habitId: null })
  await repo.updateGrowthAction(ga.id, { steps: ['吸气 4s', '屏息 4s', '呼气 6s', '复检 1min'], status: 'paused' })
  const growthSnap = (await repo.listGrowthActions()).filter(x => x.id === ga.id).map(x => ({ no: x.no, title: x.title, steps: x.steps, targets: x.targets, status: x.status, habitId: x.habitId ?? null }))

  // —— 番茄钟：两条记录，计数/总分钟与排序无关（v1.24 契约补盲）——
  await repo.createFocusSession(25, '写周报')
  await repo.createFocusSession(5)
  const sessions = await repo.listFocusSessions()
  const focusSnap = { count: sessions.length, minutes: sessions.reduce((s, x) => s + x.minutes, 0), notes: sessions.map(s => s.note ?? null).sort().join(',') }

  // —— 文件夹：子树删除 + 子树内资料全部归未分类（v1.24 对齐云端只清直属的悬空漂移）——
  const f1 = await repo.createFolder({ name: '父' })
  const f2 = await repo.createFolder({ name: '子', parentId: f1.id })
  const pf = await repo.createPaper({ title: '父内资料', authors: '', arxivId: null, url: null, status: 'want', rating: null, note: null, type: 'paper', folderId: f1.id, tags: [], content: null, summary: null, keywords: [], source: null })
  const pc = await repo.createPaper({ title: '子内资料', authors: '', arxivId: null, url: null, status: 'want', rating: null, note: null, type: 'paper', folderId: f2.id, tags: [], content: null, summary: null, keywords: [], source: null })
  await repo.deleteFolder(f1.id)
  const papersAfterFolderDelete = await repo.listPapers()
  const folderSnap = {
    foldersLeft: (await repo.listFolders()).length,
    parentPaperFolderId: papersAfterFolderDelete.find(x => x.id === pf.id)?.folderId ?? null,
    childPaperFolderId: papersAfterFolderDelete.find(x => x.id === pc.id)?.folderId ?? null,
  }

  // —— 推送订阅：同 endpoint upsert 合并 → 移除（v1.24 契约补盲）——
  await repo.savePushSubscription({ endpoint: 'https://push.example/1', keysP256dh: 'k1', keysAuth: 'a1', userAgent: 'ua-1' })
  await repo.savePushSubscription({ endpoint: 'https://push.example/1', keysP256dh: 'k2', keysAuth: 'a2' })
  const subsAfterUpsert = await repo.listPushSubscriptions()
  const pushSnap = {
    countAfterUpsert: subsAfterUpsert.length,
    row: subsAfterUpsert.map(s => ({ endpoint: s.endpoint, keysP256dh: s.keysP256dh, keysAuth: s.keysAuth, userAgent: s.userAgent ?? null }))[0] ?? null,
    countAfterRemove: 0,
  }
  await repo.removePushSubscription('https://push.example/1')
  pushSnap.countAfterRemove = (await repo.listPushSubscriptions()).length

  // —— 通道配置：写入读回 + 清空（v1.24 契约补盲；v1.26 扩到 Telegram 三字段）——
  await repo.saveChannelConfigs({ serverchanKey: 'SCU-1', telegramBotToken: '123:ABC', telegramChatId: '456' })
  const chSaved = await repo.getChannelConfigs()
  await repo.saveChannelConfigs({ serverchanKey: null, telegramBotToken: null, telegramChatId: null })
  const chCleared = await repo.getChannelConfigs()
  const channelSnap = {
    saved: chSaved.serverchanKey, savedTg: chSaved.telegramBotToken, savedChat: chSaved.telegramChatId,
    cleared: chCleared.serverchanKey, clearedTg: chCleared.telegramBotToken,
  }

  // —— AI 日报：写入方是服务端（service role），前端只读；本地模式没有这条链路 ——
  const digestSnap = { list: (await repo.listDailyReports()).length, one: await repo.getDailyReport(TODAY) }

  const finished = await repo.createTask({title:'拆分后完成',status:'done',checklist:[{id:'x',done:true,text:'提交'}]})
  expect(finished.completedAt).toBeTruthy()
  const rolled = await repo.updateTask(finished.id,{status:'todo',completedAt:'2026-12-13T07:30:00.000Z'})
  expect(rolled.completedAt).toBe('2026-12-13T07:30:00.000Z')
  const batch = {key:await repo.issueTaskBatch(),createdAt:'2026-12-13T02:00:00.000Z',inputs:[{title:'整理',checklist:[{id:'a',text:'打印',done:false}]},{title:'提交'}]}
  expect(await repo.taskBatchReceipt(batch.key)).toEqual({status:'pending'})
  const added = await repo.createTaskBatch(batch)
  expect(await repo.createTaskBatch(batch)).toEqual(added)
  await expect(repo.createTaskBatch({...batch,inputs:[{title:'另一件事'}]})).rejects.toThrow()
  await expect(repo.createTaskBatch({...batch,key:await repo.issueTaskBatch(),inputs:[{title:'成功项'},{title:' '}]})).rejects.toThrow()
  const batchSnap = (await repo.listTasks()).filter(t=>added.includes(t.id)).map(t=>JSON.parse(JSON.stringify(t).replaceAll(batch.key,'batch')))
  expect(batchSnap).toHaveLength(2)
  expect(await repo.taskBatchReceipt(crypto.randomUUID())).toBeNull()
  const originalIds=added
  await repo.updateTask(added[0],{title:'修改后的标题'})
  await repo.createTaskBatch(batch)
  expect((await repo.listTasks()).find(t=>t.id===added[0])?.title).toBe('修改后的标题')
  for (const row of added) {
    await repo.deleteTask(row)
    await repo.createTaskBatch(batch)
    expect(await repo.taskBatchReceipt(batch.key)).toEqual({status:"created",ids:originalIds})
    expect((await repo.listTasks()).some(t=>t.id===row)).toBe(false)
  }
  await expect(repo.createTaskBatch({...batch,key:crypto.randomUUID()})).rejects.toThrow('unknown')
  const second=await repo.issueTaskBatch()
  expect(await repo.createTaskBatch({...batch,key:second})).toEqual([second+'-0',second+'-1'])
  return { batchSnap, habitSnap, habitCascade, taskSnap, repeatSnap, taskNoteSnap, orderSnap, halfSnap, restoreSnap, planSnap, healthSnap, goalSnap, paperSnap, pinnedFirst, noteSnap, reviewSnap, examSnap, growthSnap, focusSnap, folderSnap, pushSnap, channelSnap, digestSnap }
}

describe('仓储契约：LocalRepository 与 SupabaseRepository 行为一致', () => {
  let localSnap: Awaited<ReturnType<typeof runScript>>
  let supaSnap: Awaited<ReturnType<typeof runScript>>
  let seed: (name: string, rows: Row[]) => void

  beforeEach(async () => {
    localStorage.clear()
    localSnap = await runScript(new LocalRepository())
    const fake = fakeSupabase()
    holder.fake = fake
    seed = (fake as unknown as { __seed: (n: string, r: Row[]) => void }).__seed
    const supa = new SupabaseRepository()
    supaSnap = await runScript(supa)
  })

  it('习惯与打卡：字段默认值、同日覆盖、删除级联一致', () => {
    expect(supaSnap.habitSnap).toEqual(localSnap.habitSnap)
    expect(supaSnap.habitCascade).toEqual(localSnap.habitCascade)
  })
  it('任务：完成时间戳、焦点、删除语义一致', () => {
    expect(supaSnap.batchSnap).toEqual(localSnap.batchSnap)
    expect(supaSnap.taskSnap).toEqual(localSnap.taskSnap)
  })
  it('任务 v1.24：repeat/checklist 往返一致（部分更新只动 checklist）', () => {
    expect(supaSnap.repeatSnap).toEqual(localSnap.repeatSnap)
    expect(supaSnap.repeatSnap?.repeat).toEqual({ freq: 'weekly', interval: 1, weekdays: [1, 3], anchor: 'due' })
    expect(supaSnap.repeatSnap?.checklistLen).toBe(2)
    expect(supaSnap.repeatSnap?.checklistAfter).toEqual([{ id: 'c1', text: '第一步', done: true }])
  })
  it('任务 v1.25：备注往返一致（不带 note 键的 patch 保留、显式 null 清空）', () => {
    expect(supaSnap.taskNoteSnap).toEqual(localSnap.taskNoteSnap)
    expect(supaSnap.taskNoteSnap).toEqual({ created: '先查资料再动手', kept: '先查资料再动手', cleared: null })
  })
  it('任务 v1.24：sort 烘焙默认序（高→中→低）与中点手动排序一致', () => {
    expect(supaSnap.orderSnap).toEqual(localSnap.orderSnap)
    expect(supaSnap.orderSnap?.bakedOrder).toEqual(['高优先', '中优先', '低优先'])
    expect(supaSnap.orderSnap?.movedOrder).toEqual(['高优先', '低优先', '中优先'])
  })
  it('任务 v1.24：半序 50 次中点插入全程严格降序（double 精度余量）', () => {
    expect(supaSnap.halfSnap).toEqual(localSnap.halfSnap)
    expect(supaSnap.halfSnap?.strictlyDesc).toBe(true)
    expect(supaSnap.halfSnap?.count).toBe(52)
  })
  it('删除撤销 v1.35：restoreTask 保留原 id 且连点幂等（双实现一致）', () => {
    expect(supaSnap.restoreSnap).toEqual(localSnap.restoreSnap)
    expect(localSnap.restoreSnap).toEqual({ goneAfterDelete: false, sameId: true, title: '误删的任务', rowsWithId: 1 })
  })
  it('每日计划项 v1.35：物化即幂等、只写传入字段、改期留痕、撤销清空（双实现一致）', () => {
    expect(supaSnap.planSnap).toEqual(localSnap.planSnap)
    // 物化两次仍只有一行（PK (plan_date, task_id) 的应用层守卫）
    expect(localSnap.planSnap.planAfterMaterialize).toHaveLength(1)
    // 完成时只写 done_at：标题与 amount 不能被 undefined 清掉
    expect(localSnap.planSnap.planAfterDone).toEqual([{ planDate: TODAY, title: '写实验报告', goalId: null, amount: 5, done: true, movedTo: null }])
    // 改期：旧行 moved_to 留痕 + 新行出现
    expect(localSnap.planSnap.planAfterMove).toEqual([
      { planDate: TODAY, title: '写实验报告', goalId: null, amount: 5, done: true, movedTo: '2026-08-30' },
      { planDate: '2026-08-30', title: '写实验报告', goalId: null, amount: null, done: false, movedTo: null },
    ])
    // 撤销改期：目标日那条被删掉，旧行 moved_to 清零
    expect(localSnap.planSnap.planAfterUnmove).toEqual([{ planDate: TODAY, title: '写实验报告', goalId: null, amount: 5, done: true, movedTo: null }])
  })
  it('身体记录：体重/睡眠当日覆盖、运动多条一致', () => {
    expect(supaSnap.healthSnap).toEqual(localSnap.healthSnap)
    // 连写 3 次体重只应留 1 行、且为最后一次的值——「旧数据残留」缺陷的回归断言（v1.26）
    expect(localSnap.healthSnap.weightRows).toEqual([63.4])
    expect(supaSnap.healthSnap.weightRows).toEqual([63.4])
    expect(localSnap.healthSnap.exerciseRows).toEqual([30, 45])
  })
  it('身体记录：库里已有历史重复行时，覆盖的是最新一条（v1.26 回归）', async () => {
    // 构造 v1.11 之前遗留的重复行：同日同类型两行。id 由 genId() 生成（时间戳 base36 前缀单调递增），字典序越大越新。
    seed('wb_health_logs', [
      { id: 'm0-aaaaaa', user_id: 'u1', log_date: TODAY, type: 'weight', value: 60 },
      { id: 'm1-bbbbbb', user_id: 'u1', log_date: TODAY, type: 'weight', value: 61 },
    ])
    const repo = new SupabaseRepository()
    await repo.createHealthLog({ logDate: TODAY, type: 'weight', value: 70 })
    const rows = await repo.listHealthLogs()
    // 判据：没有 .order('id', {ascending:false}) 时查询命中的是「任意一行」，这条会失败
    expect(rows.find(r => r.id === 'm1-bbbbbb')?.value).toBe(70)
    expect(rows.find(r => r.id === 'm0-aaaaaa')?.value).toBe(60)
  })
  it('学习目标：进度推进、归档/恢复/显式 completedAt 一致', () => {
    expect(supaSnap.goalSnap).toEqual(localSnap.goalSnap)
  })
  it('考试：创建/更新/删除语义一致', () => {
    expect(supaSnap.examSnap).toEqual(localSnap.examSnap)
    expect(supaSnap.examSnap[0]?.subject).toBe('高等数学')
  })
  it('成长行动：steps/targets JSON 往返与状态一致', () => {
    expect(supaSnap.growthSnap).toEqual(localSnap.growthSnap)
    expect(supaSnap.growthSnap[0]?.steps).toHaveLength(4)
  })
  it('番茄钟：计数与总分钟一致', () => {
    expect(supaSnap.focusSnap).toEqual(localSnap.focusSnap)
    expect(supaSnap.focusSnap).toEqual({ count: 2, minutes: 30, notes: ',写周报' })
  })
  it('文件夹：子树删除后子树内资料全部归未分类（双实现一致，无悬空 folder_id）', () => {
    expect(supaSnap.folderSnap).toEqual(localSnap.folderSnap)
    expect(supaSnap.folderSnap).toEqual({ foldersLeft: 0, parentPaperFolderId: null, childPaperFolderId: null })
  })
  it('推送订阅：同 endpoint 合并与移除一致', () => {
    expect(supaSnap.pushSnap).toEqual(localSnap.pushSnap)
    expect(supaSnap.pushSnap.countAfterUpsert).toBe(1)
    expect(supaSnap.pushSnap.row?.keysP256dh).toBe('k2')
  })
  it('通道配置：写入读回与清空一致', () => {
    expect(supaSnap.channelSnap).toEqual(localSnap.channelSnap)
    expect(supaSnap.channelSnap).toEqual({ saved: 'SCU-1', savedTg: '123:ABC', savedChat: '456', cleared: null, clearedTg: null })
  })
  it('AI 日报：双实现都只读且空库时一致（v1.27）', () => {
    expect(supaSnap.digestSnap).toEqual(localSnap.digestSnap)
    expect(supaSnap.digestSnap).toEqual({ list: 0, one: null })
  })
  it('速记：标签、归档一致', () => {
    expect(supaSnap.noteSnap).toEqual(localSnap.noteSnap)
  })
  it('论文：finishedAt 归档写入/恢复清空一致', () => {
    expect(supaSnap.paperSnap).toEqual(localSnap.paperSnap)
    expect(supaSnap.paperSnap.doneAt).toBe(true)
    expect(supaSnap.paperSnap.reopened).toBe(true)
  })
  it('速记：置顶排最前（双实现一致）', () => {
    expect(supaSnap.pinnedFirst).toBe(true)
    expect(localSnap.pinnedFirst).toBe(true)
  })
  it('复盘：同日 upsert 合并、未传字段保留一致', () => {
    expect(supaSnap.reviewSnap).toEqual(localSnap.reviewSnap)
  })
})
