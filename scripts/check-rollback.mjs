import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = 'dist-rollback'
const chunks = readdirSync(join(dir, 'assets')).filter(file => file.endsWith('.js'))
const code = chunks.map(file => readFileSync(join(dir, 'assets', file), 'utf8')).join('\n')
for (const marker of ['wb_restore_snapshot', 'wb_issue_batch_v2', 'wb_submit_batch_v2', '/api/task-ai', '选择备份文件']) {
  assert.ok(!code.includes(marker), '回退包仍含 ' + marker)
}
for (const marker of ['恢复已关闭', 'wb_lookup_batch_v2', 'wb_export_snapshot']) {
  assert.ok(code.includes(marker), '回退包缺失 ' + marker)
}
const sw = readFileSync(join(dir, 'sw.js'))
console.log('回退包检查通过，SW SHA-256', createHash('sha256').update(sw).digest('hex'))
