import { receiptIds } from '../../src/lib/db/task-batch'

// 11-A 评审用，尚未接入运行时。只决定允许显示的操作，不执行写入。
// 请求失败在调用方保留待核对状态，不能转换成“未提交”。
export function recoveryAction(key:string, result:unknown, frozenCount?:number) {
  if (result === null) return 'unknown'
  if (typeof result !== 'object' || !('status' in result)) throw Error('invalid receipt')
  if (result.status === 'created') {
    const ids=receiptIds(key,result)
    if (!ids || Object.keys(result).length!==2 || (frozenCount!==undefined && frozenCount!==ids.length)) {
      throw Error('invalid receipt')
    }
    return 'saved'
  }
  if (Object.keys(result).length!==1) throw Error('invalid receipt')
  if (result.status==='expired') return 'expired'
  if (result.status!=='pending') throw Error('invalid receipt')
  return frozenCount!==undefined && Number.isInteger(frozenCount) && frozenCount>0 && frozenCount<=12
    ? 'offer-original-retry' : 'check-only'
}
