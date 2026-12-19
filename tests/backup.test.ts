import { describe, it, expect } from 'vitest'
import { buildBackup, validateBackup, formatBytes, backupFileName, BACKUP_APP, BACKUP_VERSION } from '../src/lib/backup'
import {sample} from './fixtures/snapshot'

describe('backup', () => {
  it('buildBackup 生成标准格式（含 app/version/exportedAt/mode/tables）', () => {
    const file = buildBackup(sample, 'local')
    expect(file.app).toBe(BACKUP_APP)
    expect(file.version).toBe(BACKUP_VERSION)
    expect(file.mode).toBe('local')
    expect(file.exportedAt).toBeTruthy()
    expect(file.tables).toEqual(sample)
  })

  it('JSON 序列化→反序列化→validateBackup 往返无损', () => {
    const raw = JSON.stringify(buildBackup(sample, 'cloud'))
    const v = validateBackup(JSON.parse(raw))
    expect(v.ok).toBe(true)
    if (v.ok) expect(v.tables).toEqual(sample)
  })

  it('app 不匹配 → not-workbench，不通过', () => {
    const v = validateBackup({ app: 'other-app', version: 1, tables: {} })
    expect(v).toEqual({ ok: false, reason: 'not-workbench' })
  })

  it('损坏 JSON 结构（tables 缺失 / 表不是数组）→ corrupt', () => {
    expect(validateBackup({ app: BACKUP_APP, version: 1 })).toEqual({ ok: false, reason: 'corrupt' })
    expect(validateBackup({ app: BACKUP_APP, version: 1, tables: { tasks: 'oops' } })).toEqual({ ok: false, reason: 'corrupt' })
    expect(validateBackup('not an object')).toEqual({ ok: false, reason: 'corrupt' })
    expect(validateBackup([1, 2, 3])).toEqual({ ok: false, reason: 'corrupt' })
  })

  it('version 非数字 → corrupt', () => {
    expect(validateBackup({ app: BACKUP_APP, version: 'v1', tables: {} })).toEqual({ ok: false, reason: 'corrupt' })
  })

  it('formatBytes 输出 B/KB/MB', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })

  it('backupFileName 生成 YYYYMMDD 文件名', () => {
    const d = new Date(2026, 7, 5) // 2026-08-05
    expect(backupFileName(d)).toBe('workbench-backup-20260805.json')
  })
  it('backupFileName 单月单日补零', () => {
    expect(backupFileName(new Date(2026, 0, 1))).toBe('workbench-backup-20260101.json')
  })
})

it.each([
  [null],[sample.tasks[0],sample.tasks[0]], [{...sample.tasks[0],dueDate:'2026-02-30'}],
  [{...sample.tasks[0],dueTime:'25:20'}],[{...sample.tasks[0],tags:[null]}],
  [{...sample.tasks[0],checklist:[{id:'bad',text:'内容',done:'false'}]}],
  [{...sample.tasks[0],repeat:{freq:'weekly',interval:0,anchor:'due'}}],
].map(tasks=>({tasks})))('导入覆盖前拒绝损坏的待办 %#',({tasks})=>{
  expect(validateBackup({...buildBackup(sample,'local'),tables:{...sample,tasks}}).ok).toBe(false)
})
it('计划表若存在但损坏禁止当作空表导入',()=>{
  expect(validateBackup({...buildBackup(sample,'local'),tables:{...sample,planItems:{}}}).ok).toBe(false)
})

it('同日重复计划或不支持的备份版本在覆盖前被拒绝',()=>{
  const file=buildBackup(sample,'cloud')
  expect(validateBackup({...file,version:BACKUP_VERSION+1}).ok).toBe(false)
  expect(validateBackup({...file,tables:{...sample,planItems:[...sample.planItems,...sample.planItems]}}).ok).toBe(false)
})

it.each([
  {planItems:undefined},{habits:[]},{folders:[{...sample.folders[0],parentId:'d1'}]},
  {reviews:[{...sample.reviews[0],score:11}]},{notes:[{...sample.notes[0],user_id:'x'}]},
  {healthLogs:[...sample.healthLogs,{...sample.healthLogs[0],id:'new'}]},
  {growthActions:[{...sample.growthActions[0],steps:'[]'}]},
])('覆盖前拒绝跨表不一致、错误类型或外部归属 %#',patch=>{
  expect(validateBackup(buildBackup({...sample,...patch} as typeof sample,'cloud')).ok).toBe(false)
})

it('旧版本、缺计数或整行消失时禁止覆盖，计数不从收到的行回填',()=>{
  const file=buildBackup(sample,'cloud')
  expect(validateBackup({...file,version:1}).ok).toBe(false)
  expect(validateBackup({...file,counts:undefined}).ok).toBe(false)
  expect(validateBackup({...file,tables:{...sample,notes:[]}}).ok).toBe(false)
  expect(validateBackup({...file,counts:{...file.counts,tasks:2}}).ok).toBe(false)
})
