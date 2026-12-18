import { batchRows, batchKey, receiptIds, type BatchReceipt, type TaskBatch } from './task-batch'
import { applyTaskPatch, taskCompletionTime, bakeTaskSort, genId, type PlanItem, type PlanItemInput, type WorkbenchRepository, type Task, type TaskInput, type Habit, type HabitLog, type FocusSession, type Exam, type ExamInput, type Note, type Paper, type HealthLog, type HealthLogInput, type Review, type StudyGoal, type StudyGoalInput, type Folder, type FolderInput, type BackupTables, type Subscriptions, type Reminder, type PushSubscriptionRow, type ChannelConfigs, type GrowthAction, type GrowthActionInput, type DailyReport, todayStr } from './types'
import { assertNoCycle } from './folder-tree'
import { trimPlanItems } from '../day-plan'

const PREFIX = 'wb:'

// 整表读改写必须在同一把同源锁内完成，摘要运算留在锁外。
function taskAccess<T>(operation: () => T): Promise<T> {
  if (navigator.locks) return navigator.locks.request('wb:tasks', operation)
  // 非安全上下文没有 Web Locks，只能保证本页同步操作。
  return Promise.resolve(operation())
}
function read<T>(key: string): T[] {
  // 任务解析失败时拒绝覆盖，不能把损坏的快照当作空表。
  if (key === 'tasks') return JSON.parse(localStorage.getItem(PREFIX + key) ?? '[]') as T[]
  try { return JSON.parse(localStorage.getItem(PREFIX + key) ?? '[]') as T[] } catch { return [] }
}
function write<T>(key: string, rows: T[]) {
  localStorage.setItem(PREFIX + key, JSON.stringify(rows))
}
function insert<T extends { id: string }>(key: string, row: T): T {
  const rows = read<T>(key); rows.unshift(row); write(key, rows); return row
}
function patch<T extends { id: string }>(key: string, id: string, p: Partial<T>): T {
  const rows = read<T>(key); const i = rows.findIndex(r => r.id === id)
  if (i < 0) throw new Error(`not found: ${id}`)
  rows[i] = { ...rows[i], ...p } as T; write(key, rows); return rows[i]
}
function remove(key: string, id: string) { write(key, read<{ id: string }>(key).filter(r => r.id !== id)) }
/** 丢掉值为 undefined 的键：本地实现是「合并已有行」，不滤掉会把已有字段覆盖成 undefined */
function defined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}

const ledger = PREFIX+'batch-v2:'
const day = 86400000
type Registration = {at:number;status:'pending'|'writing'|'created';ids?:string[];digest?:string}
function registration(path:string):Registration|null {
  const r=JSON.parse(localStorage.getItem(path) ?? 'null')
  if (!r) return null
  if (!Number.isSafeInteger(r.at) || r.at>Date.now() || !['pending','writing','created'].includes(r.status)) throw Error('批次记录异常')
  if (Date.now()-r.at<7*day) return r
  localStorage.removeItem(path)
  return null
}

export class LocalRepository implements WorkbenchRepository {
  async listTasks() {
    return taskAccess(() => {
      const rows = read<Task>('tasks')
      // 惰性归一化（迁移 011 同款公式，types.bakeTaskSort）：老数据 sort 为毫秒时间戳（<1e13）→ 烘焙优先级后落库，
      // 与云端 011 回填等价；004「读路径惰性迁移」先例
      const bake = rows.some(t => t.sort < 1e13)
      const tasks = rows.map(t => bake && t.sort < 1e13 ? { ...t, sort: bakeTaskSort(t.priority, t.sort) } : t)
      if (bake) write('tasks', tasks)
      return tasks.sort((a, b) => b.sort - a.sort) // 与云端 listTasks .order('sort', {ascending:false}) 对齐
    })
  }
  async issueTaskBatch() {
    return taskAccess(()=>{
      const entries=Object.keys(localStorage).filter(k=>k.startsWith(ledger)).map(registration)
        .filter((r):r is Registration=>!!r)
      const at=Date.now()
      if (entries.length>=256 || entries.filter(r=>at-r.at<60000).length>=5 ||
          entries.filter(r=>r.status!=='created' && at-r.at<day).length>=8) throw Error('quota')
      const key=crypto.randomUUID()
      localStorage.setItem(ledger+key,JSON.stringify({at,status:'pending'}))
      return key
    })
  }
  async taskBatchReceipt(key:string):Promise<BatchReceipt> {
    return taskAccess(()=>{
      const r=registration(ledger+batchKey(key))
      if (!r || r.status==='writing') return null
      if (r.status==='pending') return {status:Date.now()-r.at>=day?'expired':'pending'}
      return {status:'created',ids:receiptIds(key,{status:r.status,ids:r.ids})!}
    })
  }
  async createTaskBatch(batch: TaskBatch) {
    const rows=batchRows(batch)
    const bytes=new TextEncoder().encode(JSON.stringify(rows))
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.')
    return taskAccess(()=>{
      const path=ledger+batch.key
      const r=registration(path)
      if (!r || r.status==='writing') throw Error('unknown')
      if (Date.now()-r.at>=day) throw Error('expired')
      const ids=rows.map(t=>t.id)
      if (r.status==='created') {
        if (r.digest!==digest || receiptIds(batch.key,{status:r.status,ids:r.ids})?.length!==ids.length) throw Error('conflict')
        return ids
      }
      const existing=read<Task>('tasks')
      if (existing.some(t=>ids.includes(t.id))) throw Error('conflict')
      // 两次本地写入之间中断时保持未知，禁止以 pending 重发已删任务。
      localStorage.setItem(path,JSON.stringify({at:r.at,status:'writing'}))
      write('tasks',[...rows,...existing])
      localStorage.setItem(path,JSON.stringify({at:r.at,status:'created',ids,digest}))
      return ids
    })
  }
  async createTask(input: TaskInput) {
    return taskAccess(() => {
      // sort 烘焙公式见 types.bakeTaskSort（迁移 011 / 云端 createTask 同款）
      return insert<Task>('tasks', { id: genId(), title: input.title, focus: input.focus ?? false, priority: input.priority ?? 'medium', status: input.status ?? 'todo', dueDate: input.dueDate ?? null, dueTime: input.dueTime ?? null, tags: input.tags ?? [], sort: bakeTaskSort(input.priority ?? 'medium'), repeat: input.repeat ?? null, checklist: input.checklist, note: input.note ?? null, goalId: input.goalId ?? null, progressAmount: input.progressAmount ?? null, completedAt: taskCompletionTime(input) ?? null, createdAt: new Date().toISOString() })
    })
  }
  async updateTask(id: string, p: Partial<Task>) {
    return taskAccess(() => {
      const rows = read<Task>('tasks')
      const i = rows.findIndex(r => r.id === id)
      if (i < 0) throw new Error(`not found: ${id}`)
      rows[i] = applyTaskPatch(rows[i], p) // completedAt 派生规则与乐观更新共用（types.applyTaskPatch）
      write('tasks', rows)
      return rows[i]
    })
  }
  async deleteTask(id: string) { return taskAccess(() => remove('tasks', id)) }
  async restoreTask(task: Task) {
    return taskAccess(() => {
      const rows = read<Task>('tasks')
      const i = rows.findIndex(r => r.id === task.id)
      if (i >= 0) rows[i] = task
      else rows.unshift(task)
      write('tasks', rows)
      return task
    })
  }

  // —— 每日计划项（v1.35）：key `wb:planItems`，主键在本地是 (planDate, taskId) 的字符串比较 ——
  async listPlanItems() { return read<PlanItem>('planItems') }
  async upsertPlanItem(input: PlanItemInput) {
    const rows = read<PlanItem>('planItems')
    const i = rows.findIndex(r => r.planDate === input.planDate && r.taskId === input.taskId)
    let row: PlanItem
    if (i >= 0) {
      // 只合并传入字段（undefined = 不动），与云端"缺失列不进 update set"的语义对齐
      row = { ...rows[i], ...defined(input) } as PlanItem
      rows[i] = row
    } else {
      row = { planDate: input.planDate, taskId: input.taskId, title: input.title ?? '', goalId: input.goalId ?? null, amount: input.amount ?? null, doneAt: input.doneAt ?? null, movedTo: input.movedTo ?? null, createdAt: new Date().toISOString() }
      rows.unshift(row)
    }
    write('planItems', trimPlanItems(rows, todayStr())) // 顺手裁剪，控制 localStorage 配额（D-22）
    return row
  }
  async deletePlanItem(planDate: string, taskId: string) {
    write('planItems', read<PlanItem>('planItems').filter(r => !(r.planDate === planDate && r.taskId === taskId)))
  }

  async listHabits() { return read<Habit>('habits') }
  async createHabit(input: { name: string; icon?: string; color?: string; targetPerDay?: number }) {
    return insert<Habit>('habits', { id: genId(), name: input.name, icon: input.icon ?? '✓', color: input.color ?? '#5B8A72', targetPerDay: input.targetPerDay ?? 1, active: true, createdAt: new Date().toISOString() })
  }
  async updateHabit(id: string, p: Partial<Habit>) { return patch<Habit>('habits', id, p) }
  async deleteHabit(id: string) {
    remove('habits', id); write('habitLogs', read<HabitLog>('habitLogs').filter(l => l.habitId !== id))
    // 联动：自我提升行动解除与已删习惯的关联（避免悬空 habitId）
    write('growthActions', read<GrowthAction>('growthActions').map(g => g.habitId === id ? { ...g, habitId: null } : g))
  }
  async listHabitLogs() { return read<HabitLog>('habitLogs') }
  async setHabitLog(habitId: string, logDate: string, count: number) {
    const rows = read<HabitLog>('habitLogs')
    const i = rows.findIndex(r => r.habitId === habitId && r.logDate === logDate)
    if (i >= 0) { rows[i] = { ...rows[i], count }; write('habitLogs', rows) }
    else insert<HabitLog>('habitLogs', { id: genId(), habitId, logDate, count })
  }

  async listFocusSessions() { return read<FocusSession>('focusSessions') }
  async createFocusSession(minutes: number, note?: string, taskId?: string | null) {
    return insert<FocusSession>('focusSessions', { id: genId(), startAt: new Date().toISOString(), minutes, note: note ?? null, taskId: taskId ?? null })
  }

  async listExams() { return read<Exam>('exams') }
  async createExam(input: ExamInput) { return insert<Exam>('exams', { id: genId(), title: input.title, examDate: input.examDate, examTime: input.examTime ?? null, subject: input.subject ?? null, note: input.note ?? null, createdAt: new Date().toISOString() }) }
  async updateExam(id: string, p: Partial<Exam>) { return patch<Exam>('exams', id, p) }
  async deleteExam(id: string) { remove('exams', id) }

  async listStudyGoals() { return read<StudyGoal>('studyGoals') }
  async createStudyGoal(input: StudyGoalInput) {
    return insert<StudyGoal>('studyGoals', { id: genId(), title: input.title, target: input.target ?? 100, progress: 0, deadline: input.deadline ?? null, status: 'active', note: input.note ?? null, completedAt: null, examId: input.examId ?? null })
  }
  async updateStudyGoal(id: string, p: Partial<StudyGoal>) {
    // completedAt 跟随状态（与 updateTask 的 completedAt 模式一致）：归档写入、恢复清空、纯进度更新不动
    const rows = read<StudyGoal>('studyGoals')
    const i = rows.findIndex(r => r.id === id)
    if (i < 0) throw new Error(`not found: ${id}`)
    const completedAt = p.status === 'done' ? new Date().toISOString() : p.status !== undefined ? null : p.completedAt !== undefined ? p.completedAt : rows[i].completedAt ?? null
    rows[i] = { ...rows[i], ...p, completedAt }
    write('studyGoals', rows)
    return rows[i]
  }
  async deleteStudyGoal(id: string) { remove('studyGoals', id) }

  async listNotes() {
    // 与云端一致：置顶优先，再按 updated_at 倒序（编辑过的笔记浮顶；契约测试发现本地原本无排序）
    // tags 惰性迁移：老数据只有 tag 单标签 → 升格为 [tag]
    return read<Note>('notes')
      .map(n => ({ ...n, tags: Array.isArray(n.tags) ? n.tags : (n as unknown as { tag?: string }).tag ? [(n as unknown as { tag: string }).tag] : [] }))
      .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  }
  async createNote(content: string, tag?: string | null) {
    const now = new Date().toISOString()
    return insert<Note>('notes', { id: genId(), content, tags: tag ? [tag] : [], archived: false, pinned: false, createdAt: now, updatedAt: now })
  }
  async updateNote(id: string, p: Partial<Note>) {
    return patch<Note>('notes', id, { ...p, updatedAt: new Date().toISOString() })
  }
  async deleteNote(id: string) { remove('notes', id) }

  async listPapers() {
    // 兼容 v1.0 旧数据：新字段补默认值，读取不崩溃
    return read<Paper>('papers').map(p => ({
      type: 'paper' as const, folderId: null, tags: [], keywords: [], content: null, summary: null, source: null,
      ...p,
    }))
  }
  async createPaper(input: Omit<Paper, 'id' | 'createdAt'>) {
    return insert<Paper>('papers', { ...input, type: input.type ?? 'paper', folderId: input.folderId ?? null, tags: input.tags ?? [], keywords: input.keywords ?? [], content: input.content ?? null, summary: input.summary ?? null, source: input.source ?? null, id: genId(), createdAt: new Date().toISOString() })
  }
  async updatePaper(id: string, p: Partial<Paper>) {
    // finishedAt 跟随状态：改为「读完」写入、离开 done 清空、纯其他字段更新不动（与云端语义一致）
    const rows = read<Paper>('papers')
    const i = rows.findIndex(r => r.id === id)
    if (i < 0) throw new Error(`not found: ${id}`)
    const finishedAt = p.status === 'done' ? new Date().toISOString() : p.status !== undefined ? null : p.finishedAt !== undefined ? p.finishedAt : rows[i].finishedAt ?? null
    rows[i] = { ...rows[i], ...p, finishedAt }
    write('papers', rows)
    return rows[i]
  }
  async deletePaper(id: string) { remove('papers', id) }

  async listFolders() { return read<Folder>('folders') }
  async createFolder(input: FolderInput) {
    return insert<Folder>('folders', { id: genId(), name: input.name, parentId: input.parentId ?? null, sort: Date.now() })
  }
  async updateFolder(id: string, p: Partial<Pick<Folder, 'name' | 'sort'>>) { return patch<Folder>('folders', id, p) }
  async deleteFolder(id: string) {
    // 防误删：资料移入未分类，子文件夹一并删除（级联子树）
    const folders = read<Folder>('folders')
    const children = new Set([id])
    let grew = true
    while (grew) {
      grew = false
      for (const f of folders) if (children.has(f.parentId ?? '') && !children.has(f.id)) { children.add(f.id); grew = true }
    }
    write('folders', folders.filter(f => !children.has(f.id)))
    // 该文件夹子树下的资料全部移到未分类
    const papers = read<Paper>('papers')
    for (const p of papers) if (p.folderId && children.has(p.folderId)) p.folderId = null
    write('papers', papers)
  }
  async moveFolder(id: string, newParentId: string | null) {
    assertNoCycle(read<Folder>('folders'), id, newParentId)
    return patch<Folder>('folders', id, { parentId: newParentId })
  }

  async listHealthLogs() { return read<HealthLog>('healthLogs') }
  async createHealthLog(input: HealthLogInput) {
    // 体重/睡眠"一天一个数"：再记一次=更新当日值（与云端 SupabaseRepository 语义一致）
    if (input.type !== 'exercise') {
      const rows = read<HealthLog>('healthLogs')
      // 取【最后一条】覆盖，并顺手清掉同日同类型的历史重复行——与云端迁移 013 的部分唯一索引语义对齐。
      // 旧实现用 findIndex 取第一条：一旦库里已有重复行，更新的并不是用户刚看到的那条（v1.26 修复）
      const dup = (r: HealthLog) => r.logDate === input.logDate && r.type === input.type
      let last = -1
      for (let k = 0; k < rows.length; k++) if (dup(rows[k])) last = k
      if (last >= 0) {
        const next: HealthLog = { ...rows[last], value: input.value }
        const out: HealthLog[] = []
        for (let k = 0; k < rows.length; k++) {
          if (k === last) out.push(next)
          else if (!dup(rows[k])) out.push(rows[k])
        }
        write('healthLogs', out)
        return next
      }
    }
    return insert<HealthLog>('healthLogs', { id: genId(), ...input })
  }
  async deleteHealthLog(id: string) { remove('healthLogs', id) }

  async listReviews() {
    // 旧数据兼容：新字段缺省时补默认值，读取不崩溃（逐字段赋值避免对象展开的 TS2783）
    return read<Review>('reviews').map(r => ({
      id: r.id, reviewDate: r.reviewDate, mood: r.mood,
      achievements: r.achievements ?? '', reflection: r.reflection ?? '', gratitude: r.gratitude ?? '', learnings: r.learnings ?? '',
      summary: r.summary, planTomorrow: r.planTomorrow, score: r.score ?? null, updatedAt: r.updatedAt,
    }))
  }
  async upsertReview(reviewDate: string, patch: { mood?: number; summary?: string; planTomorrow?: string; achievements?: string; reflection?: string; gratitude?: string; learnings?: string; score?: number | null }) {
    const rows = read<Review>('reviews')
    const i = rows.findIndex(r => r.reviewDate === reviewDate)
    if (i >= 0) { rows[i] = { ...rows[i], ...patch, updatedAt: new Date().toISOString() }; write('reviews', rows); return rows[i] }
    const r: Review = { id: genId(), reviewDate, mood: patch.mood ?? 3, achievements: patch.achievements ?? '', reflection: patch.reflection ?? '', gratitude: patch.gratitude ?? '', learnings: patch.learnings ?? '', summary: patch.summary ?? '', planTomorrow: patch.planTomorrow ?? '', score: patch.score ?? null, updatedAt: new Date().toISOString() }
    return insert<Review>('reviews', r)
  }

  async listGrowthActions() {
    // 旧数据兼容：新字段缺省时补默认值，读取不崩溃
    return read<GrowthAction>('growthActions').map(g => ({
      id: g.id, no: g.no, title: g.title, emoji: g.emoji, category: g.category,
      why: g.why ?? '', steps: g.steps ?? [], targets: g.targets ?? [], verify: g.verify ?? '',
      habitId: g.habitId ?? null, status: g.status ?? 'active', sort: g.sort ?? 0,
      createdAt: g.createdAt ?? new Date().toISOString(),
    }))
  }
  async createGrowthAction(input: GrowthActionInput) {
    return insert<GrowthAction>('growthActions', { id: genId(), no: input.no, title: input.title, emoji: input.emoji, category: input.category, why: input.why, steps: input.steps, targets: input.targets, verify: input.verify, habitId: input.habitId ?? null, status: 'active', sort: input.no, createdAt: new Date().toISOString() })
  }
  async updateGrowthAction(id: string, p: Partial<GrowthAction>) { return patch<GrowthAction>('growthActions', id, p) }
  async deleteGrowthAction(id: string) { remove('growthActions', id) }

  async exportAll() {
    const [tasks, planItems, habits, habitLogs, focusSessions, exams, studyGoals, notes, papers, folders, healthLogs, reviews, growthActions] = await Promise.all([
      this.listTasks(), this.listPlanItems(), this.listHabits(), this.listHabitLogs(), this.listFocusSessions(), this.listExams(),
      this.listStudyGoals(), this.listNotes(), this.listPapers(), this.listFolders(), this.listHealthLogs(), this.listReviews(), this.listGrowthActions(),
    ])
    return { tasks, planItems, habits, habitLogs, focusSessions, exams, studyGoals, notes, papers, folders, healthLogs, reviews, growthActions }
  }

  async importAll(tables: BackupTables) {
    return taskAccess(() => {
      // 快照旧数据（仅 wb: 前缀，不动其他应用 key）
      const snapshot = new Map<string, string>()
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && k.startsWith(PREFIX)) snapshot.set(k, localStorage.getItem(k) ?? '')
      }
      try {
        const entries: Array<[string, unknown[]]> = [
          ['tasks', tables.tasks], ['planItems', tables.planItems ?? []], ['habits', tables.habits], ['habitLogs', tables.habitLogs],
          ['focusSessions', tables.focusSessions], ['exams', tables.exams],
          // ?? [] 守卫：旧备份文件没有 studyGoals 等新 key 时按空表处理，不抛错
          ['studyGoals', tables.studyGoals ?? []], ['notes', tables.notes],
          ['papers', tables.papers], ['folders', tables.folders], ['healthLogs', tables.healthLogs],
          ['reviews', tables.reviews], ['growthActions', tables.growthActions ?? []],
        ]
        for (const [key, rows] of entries) localStorage.setItem(PREFIX + key, JSON.stringify(rows))
      } catch (err) {
        // 回滚：清除全部 wb: 前缀 key，恢复快照（恢复失败仅记录，不掩盖原始错误）
        try {
          const toRemove: string[] = []
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)
            if (k && k.startsWith(PREFIX)) toRemove.push(k)
          }
          for (const k of toRemove) localStorage.removeItem(k)
          for (const [k, v] of snapshot) localStorage.setItem(k, v)
        } catch (restoreErr) {
          console.error('导入失败后快照恢复失败', restoreErr)
        }
        throw err
      }
    })
  }

  async getSubscriptions(): Promise<Subscriptions> {
    try {
      const raw = localStorage.getItem('wb:subscriptions')
      if (!raw) return { sourceIds: [], topics: [] }
      const p = JSON.parse(raw) as Partial<Subscriptions>
      return {
        sourceIds: Array.isArray(p.sourceIds) ? p.sourceIds : [],
        topics: Array.isArray(p.topics) ? p.topics : [],
      }
    } catch { return { sourceIds: [], topics: [] } }
  }
  async saveSubscriptions(s: Subscriptions) {
    localStorage.setItem('wb:subscriptions', JSON.stringify(s))
  }

  async listReminders() { return read<Reminder>('reminders') }
  async listPushSubscriptions() { return read<PushSubscriptionRow>('pushSubscriptions') }
  async savePushSubscription(input: { endpoint: string; keysP256dh: string; keysAuth: string; userAgent?: string }) {
    const rows = read<PushSubscriptionRow>('pushSubscriptions')
    const i = rows.findIndex(r => r.endpoint === input.endpoint)
    const row: PushSubscriptionRow = i >= 0
      ? { ...rows[i], keysP256dh: input.keysP256dh, keysAuth: input.keysAuth, userAgent: input.userAgent ?? null }
      : { id: genId(), endpoint: input.endpoint, keysP256dh: input.keysP256dh, keysAuth: input.keysAuth, userAgent: input.userAgent ?? null, createdAt: new Date().toISOString() }
    if (i >= 0) rows[i] = row; else rows.unshift(row)
    write('pushSubscriptions', rows)
  }
  async removePushSubscription(endpoint: string) { write('pushSubscriptions', read<PushSubscriptionRow>('pushSubscriptions').filter(r => r.endpoint !== endpoint)) }
  async getChannelConfigs(): Promise<ChannelConfigs> {
    const empty: ChannelConfigs = { serverchanKey: null, telegramBotToken: null, telegramChatId: null }
    try {
      const raw = localStorage.getItem('wb:channelConfigs'); if (!raw) return empty
      const p = JSON.parse(raw) as Partial<ChannelConfigs>
      // 逐字段取、缺省补 null：v1.26 之前的本地数据只有 serverchanKey，升级后不该丢配置
      return {
        serverchanKey: typeof p.serverchanKey === 'string' ? p.serverchanKey : null,
        telegramBotToken: typeof p.telegramBotToken === 'string' ? p.telegramBotToken : null,
        telegramChatId: typeof p.telegramChatId === 'string' ? p.telegramChatId : null,
      }
    } catch { return empty }
  }
  async saveChannelConfigs(c: ChannelConfigs) { localStorage.setItem('wb:channelConfigs', JSON.stringify(c)) }

  // AI 日报由服务端（/api/digest → service role）生成并落在 Supabase；
  // 本地模式没有这条链路，也拿不到 service role，故恒为空——前端据此显示「本地模式没有日报」空态。
  async listDailyReports(): Promise<DailyReport[]> { return [] }
  async getDailyReport(_reportDate: string): Promise<DailyReport | null> { void _reportDate; return null }
}
