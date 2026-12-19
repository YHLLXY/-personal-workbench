import { afterEach, expect, it, vi } from 'vitest'
import { LocalRepository } from '../src/lib/db/local-repository'
import { SupabaseRepository } from '../src/lib/db/supabase-repository'
import { analyze } from '../src/modules/overview/task-analysis'

const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('../src/lib/db/supabase-client',()=>({getSupabaseClient:()=>({rpc})}))
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})

it('回退构建即使误开 AI，也在读取登录态、恢复和批量写入前停止',async()=>{
  vi.stubEnv('MODE','rollback')
  vi.stubEnv('TASK_AI_ENABLED','true')
  const network=vi.fn()
  vi.stubGlobal('fetch',network)
  await expect(analyze({},new AbortController().signal)).rejects.toThrow('安全回退')
  for(const repo of [new LocalRepository(),new SupabaseRepository()]){
    await expect(repo.issueTaskBatch()).rejects.toThrow('安全回退')
    await expect(repo.createTaskBatch({} as never)).rejects.toThrow('安全回退')
    await expect(repo.importAll({} as never)).rejects.toThrow('安全回退')
  }
  expect(network).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
