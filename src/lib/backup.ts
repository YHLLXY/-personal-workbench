import type { BackupTables } from './db/types'
import { repository, isCloudMode } from './db'

export const BACKUP_APP = 'personal-workbench'
export const BACKUP_VERSION = 1

/** 备份文件（导出下载 / 导入校验的载体） */
export interface BackupFile {
  app: typeof BACKUP_APP
  version: number
  exportedAt: string
  mode: 'local' | 'cloud'
  tables: BackupTables
}

const TABLE_KEYS = ['tasks', 'habits', 'habitLogs', 'focusSessions', 'exams', 'studyGoals', 'notes', 'papers', 'folders', 'healthLogs', 'reviews', 'growthActions'] as const

export function buildBackup(tables: BackupTables, mode: 'local' | 'cloud'): BackupFile {
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), mode, tables }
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

/** 导入前校验：app 防误导入他应用文件；version 必须匹配；12 张必需表均为数组。
 *  planItems（v1.35）是**可选表**——把它加进 TABLE_KEYS 会让所有旧备份文件被判 corrupt，
 *  所以这里只补缺省，不进必需清单。缺表 = 空表，靠这一条就够了，不写格式版本兼容层。 */
export function validateBackup(raw: unknown): { ok: true; tables: BackupTables } | { ok: false; reason: 'not-workbench' | 'corrupt' } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'corrupt' }
  const obj = raw as Record<string, unknown>
  if (obj.app !== BACKUP_APP) return { ok: false, reason: 'not-workbench' }
  if (obj.version !== BACKUP_VERSION || !obj.tables || typeof obj.tables !== 'object') return { ok: false, reason: 'corrupt' }
  const tables = obj.tables as Record<string, unknown>
  for (const k of TABLE_KEYS) if (!Array.isArray(tables[k])) return { ok: false, reason: 'corrupt' }
  if (!validTasks(tables.tasks as BackupTables['tasks']) ||
    ('planItems' in tables && !Array.isArray(tables.planItems))) return { ok: false, reason: 'corrupt' }
  const planItems = Array.isArray(tables.planItems) ? tables.planItems : []
  if (planItems.some(row => !row || !validDay(row.planDate) || !nonBlank(row.taskId) || typeof row.title !== 'string')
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

/** 导出全部 10 张表并触发浏览器下载；失败抛错由调用方提示 */
export async function downloadBackupFile(): Promise<void> {
  const tables = await repository.exportAll()
  const file = buildBackup(tables, isCloudMode ? 'cloud' : 'local')
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' })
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
