import type { BackupTables } from './db/types'
import { repository, isCloudMode } from './db'

export const BACKUP_APP = 'personal-workbench'
export const BACKUP_VERSION = 2

/** 备份文件（导出下载 / 导入校验的载体） */
export interface BackupFile {
  app: typeof BACKUP_APP
  version: number
  exportedAt: string
  mode: 'local' | 'cloud'
  counts: Record<string, number>
  tables: BackupTables
}

const TABLE_KEYS = ['tasks', 'habits', 'habitLogs', 'focusSessions', 'exams', 'studyGoals', 'notes', 'papers', 'folders', 'healthLogs', 'reviews', 'growthActions'] as const

export function buildBackup(tables: BackupTables, mode: 'local' | 'cloud'): BackupFile {
  const counts = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows?.length]))
  return { counts, app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), mode, tables }
}

function validDay(value: unknown) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value
}

function nonBlank(id: unknown) {
  return typeof id === 'string' && id.trim().length > 0
}

function uniqueRows(rows: {id:string}[]) {
  return rows.every(r => r && nonBlank(r.id)) && new Set(rows.map(r => r.id)).size === rows.length
}

function validTasks(tasks: BackupTables['tasks']) {
  return uniqueRows(tasks) && tasks.every(t => {
    const repeat = t.repeat
    return nonBlank(t.title) && typeof t.focus === 'boolean' && Number.isFinite(t.sort)
      && ['high','medium','low'].includes(t.priority) && ['todo','doing','done','someday'].includes(t.status)
      && Array.isArray(t.tags) && t.tags.every(tag => typeof tag === 'string')
      && (t.dueDate === null || validDay(t.dueDate))
      && (t.dueTime === null || (typeof t.dueTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t.dueTime)))
      && typeof t.createdAt === 'string' && Number.isFinite(Date.parse(t.createdAt))
      && (t.completedAt === null || (typeof t.completedAt === 'string' && Number.isFinite(Date.parse(t.completedAt))))
      && (t.note == null || typeof t.note === 'string')
      && (t.goalId == null || nonBlank(t.goalId))
      && (t.progressAmount == null || Number.isFinite(t.progressAmount))
      && (t.checklist === undefined || (Array.isArray(t.checklist) && uniqueRows(t.checklist)
        && t.checklist.every(step => typeof step.text === 'string' && typeof step.done === 'boolean')))
      && (repeat == null || (['daily','weekly','monthly'].includes(repeat.freq)
        && Number.isSafeInteger(repeat.interval) && repeat.interval > 0 && ['due','complete'].includes(repeat.anchor)
        && (repeat.weekdays === undefined || (Array.isArray(repeat.weekdays)
          && repeat.weekdays.every(day => Number.isInteger(day) && day >= 0 && day <= 6)))))
  })
}

export const backupLimit=8*1024*1024
const text=(v:unknown)=>typeof v==='string'
const list=(v:unknown)=>Array.isArray(v)&&v.every(text)
const stamp=(v:unknown)=>typeof v==='string' && Number.isFinite(Date.parse(v))
const int=(n:unknown)=>typeof n==='number' && Number.isInteger(n) && n>=-2147483648 && n<=2147483647
const unique=(values:string[])=>new Set(values).size===values.length

function validBusinessRows(t:BackupTables) {
  const habits=new Set(t.habits.map(h=>h.id))
  const folders=new Map(t.folders.map(f=>[f.id,f.parentId]))
  const visited=new Set<string>()
  for(const f of t.folders) {
    const path=new Set<string>()
    let key:string|null=f.id
    while(key!==null && !visited.has(key)){
      if(!folders.has(key) || path.has(key)) return false
      path.add(key)
      key=folders.get(key)!
    }
    for(const id of path) visited.add(id)
  }
  if (t.tasks.some(r=>r.focusDate!=null&&!text(r.focusDate)) ||
      t.papers.some(r=>r.fileUrl!=null&&!text(r.fileUrl)) ||
      t.notes.some(r=>r.tag!=null&&!text(r.tag)) ||
      [...t.folders,...t.studyGoals].some(r=>r.createdAt!==undefined&&!stamp(r.createdAt))) return false
  return t.habits.every(h=>nonBlank(h.name)&&text(h.icon)&&text(h.color)&&int(h.targetPerDay)&&typeof h.active==='boolean'&&stamp(h.createdAt))
    && t.habitLogs.every(l=>habits.has(l.habitId)&&validDay(l.logDate)&&int(l.count))
    && unique(t.habitLogs.map(l=>l.habitId+'/'+l.logDate))
    && t.focusSessions.every(f=>stamp(f.startAt)&&int(f.minutes))
    && t.exams.every(e=>nonBlank(e.title)&&validDay(e.examDate)&&stamp(e.createdAt))
    && t.studyGoals.every(g=>nonBlank(g.title)&&int(g.progress)&&int(g.target)&&['active','done'].includes(g.status)
      && (g.deadline==null||validDay(g.deadline))&&(g.completedAt==null||stamp(g.completedAt)))
    && t.notes.every(n=>text(n.content)&&list(n.tags)&&typeof n.archived==='boolean'&&typeof n.pinned==='boolean'&&stamp(n.createdAt)&&stamp(n.updatedAt))
    && t.folders.every(f=>nonBlank(f.name)&&int(f.sort))
    && t.papers.every(p=>text(p.title)&&text(p.authors)&&['want','reading','done'].includes(p.status)&&stamp(p.createdAt)
      && (p.tags==null||list(p.tags))&&(p.keywords==null||list(p.keywords))&&(p.finishedAt==null||stamp(p.finishedAt)))
    && t.healthLogs.every(h=>validDay(h.logDate)&&['exercise','sleep','weight'].includes(h.type)&&Number.isFinite(h.value))
    && unique(t.healthLogs.filter(h=>h.type!=='exercise').map(h=>h.logDate+'/'+h.type))
    && t.reviews.every(r=>validDay(r.reviewDate)&&int(r.mood)&&stamp(r.updatedAt)
      && [r.summary,r.planTomorrow,r.achievements,r.reflection,r.gratitude,r.learnings].every(text)
      && (r.score==null||(int(r.score)&&r.score>=1&&r.score<=10)))
    && unique(t.reviews.map(r=>r.reviewDate))
    && t.growthActions.every(g=>int(g.no)&&int(g.sort)&&stamp(g.createdAt)&&['active','paused','done'].includes(g.status)
      && [g.title,g.emoji,g.category,g.why,g.verify].every(text)&&list(g.steps)&&list(g.targets)
      && (g.habitId===null||habits.has(g.habitId)))
}

export function validateBackup(raw: unknown): { ok: true; tables: BackupTables } | { ok: false; reason: 'not-workbench' | 'corrupt' } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'corrupt' }
  const obj = raw as Record<string, unknown>
  if (obj.app !== BACKUP_APP) return { ok: false, reason: 'not-workbench' }
  if (obj.version !== BACKUP_VERSION || !obj.tables || typeof obj.tables !== 'object') return { ok: false, reason: 'corrupt' }
  const tables = obj.tables as Record<string, unknown>
  if (Object.keys(tables).length!==13 || !Array.isArray(tables.planItems)) return {ok:false,reason:'corrupt'}
  if (!obj.counts || typeof obj.counts !== 'object' || Array.isArray(obj.counts) || Object.keys(obj.counts).length !== 13 ||
    !stamp(obj.exportedAt) || (obj.mode !== 'cloud' && obj.mode !== 'local')) return {ok:false,reason:'corrupt'}
  for (const [name,rows] of Object.entries(tables)) {
    if (!Array.isArray(rows) || (obj.counts as Record<string,unknown>)[name] !== rows.length) return {ok:false,reason:'corrupt'}
    if (rows.length>10000 || rows.some(r=>!r||typeof r!=='object'||'user_id' in r||'userId' in r)) return {ok:false,reason:'corrupt'}
  }
  for (const k of TABLE_KEYS) if (!Array.isArray(tables[k]) || !uniqueRows(tables[k])) return { ok: false, reason: 'corrupt' }
  if (!validTasks(tables.tasks as BackupTables['tasks']) ||
    !validBusinessRows(tables as unknown as BackupTables)) return { ok: false, reason: 'corrupt' }
  const planItems = tables.planItems
  if (planItems.some(row => !row || !validDay(row.planDate) || !nonBlank(row.taskId) || typeof row.title !== 'string' || !stamp(row.createdAt) || (row.doneAt!=null&&!stamp(row.doneAt)) || (row.movedTo!=null&&!validDay(row.movedTo)))
    || new Set(planItems.map(row => row.planDate + '/' + row.taskId)).size !== planItems.length) {
    return { ok: false, reason: 'corrupt' }
  }
  return { ok: true, tables: { ...(tables as unknown as BackupTables), planItems } as BackupTables }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 备份文件名：workbench-backup-YYYYMMDD.json */
export function backupFileName(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `workbench-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`
}

/** 导出全部 13 张表并触发浏览器下载；失败抛错由调用方提示 */
export async function downloadBackupFile(): Promise<void> {
  const tables = await repository.exportAll()
  const file = buildBackup(tables, isCloudMode ? 'cloud' : 'local')
  if (!validateBackup(file).ok) throw Error('备份数据不完整或不符合恢复要求，未生成文件。')
  if (!Object.values(file.counts).some(Boolean)) throw Error('没有可备份的数据。')
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' })
  if (blob.size > backupLimit) throw Error('备份超过 8 MiB，未生成文件。')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = backupFileName()
  a.click()
  URL.revokeObjectURL(url)
}

// ========== 备份节奏提醒（v1.15）：记录上次导出时间，超期提示 ==========

const LAST_BACKUP_KEY = 'wb:last-backup'

/** 导出成功后记录时间（localStorage 不可用时静默） */
export function markBackupDone(now = new Date()): void {
  try { localStorage.setItem(LAST_BACKUP_KEY, now.toISOString()) } catch { /* 隐私模式等忽略 */ }
}

/** 上次备份距今的天数；从未备份返回 null（纯函数便于测试） */
export function backupAgeDays(lastIso: string | null, now = new Date()): number | null {
  if (!lastIso) return null
  const t = Date.parse(lastIso)
  if (!Number.isFinite(t)) return null
  return Math.floor((now.getTime() - t) / 86_400_000)
}

/** 展示文案：null=从未备份；0=今天；n=天前 */
export function backupAgeLabel(daysAgo: number | null): string {
  if (daysAgo == null) return '从未备份'
  if (daysAgo <= 0) return '今天已备份'
  return `${daysAgo} 天前`
}
