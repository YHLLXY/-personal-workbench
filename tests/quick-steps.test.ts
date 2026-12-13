import { expect, it } from 'vitest'
import { parseQuickTask, normalizeTags } from '../src/modules/overview/task-planning'
import { filterTasks } from '../src/modules/overview/api'
import { allChecked, completionPatch } from '../src/lib/task-rules'
import { applyTaskPatch, type Task } from '../src/lib/db/types'

const today = '2026-12-13'
const parse = (s:string) => parseQuickTask(s,today,today)
it.each(['交报告#学习','交报告 #学习','交报告 ＃学习','#学习 交报告','交报告 #学习 #学习','交报告#学习。'])('%s', s => {
  expect(parse(s).tags).toEqual(['学习'])
  expect(parse(s).title).toBe(s.endsWith('。') ? '交报告。' : '交报告')
})
it.each(['C# 入门','学习C#编程','处理 #7','查 https://a.cn/#demo','学习 F# 开发','明天会更好'])('保留 %s', s => expect(parse(s).title).toBe(s))
it('相邻属性、全角时间、最后一项优先级、同名标签和空标题', () => {
  expect(parse('明天 9：05 交报告#学习#论文#低优先级#重要#焦点')).toEqual({
    title:'交报告', priority:'high', focus:true, dueTime:'09:05', dueDate:'2026-12-14', tags:['学习','论文'],
  })
  expect(parseQuickTask('交报告 #焦点', today,null,false,['焦点'])).toMatchObject({dueDate:null,tags:['焦点']})
  expect(normalizeTags('##学习，＃工作#学习')).toEqual(['学习','工作'])
  for (const s of ['#','＃','#学习','#重要#焦点']) expect(parse(s).title).toBe('')
  const tasks = [{title:'学习',tags:['学习笔记']},{tags:['学习']}] as Task[]
  expect(filterTasks(tasks,{tag:null,query:'#学习'})).toEqual([tasks[1]])
})
it('普通任务勾完全部，重复任务重置步骤且时间戳不会被状态覆盖', () => {
  const t = { status:'doing', dueDate:today, completedAt:null, checklist:[{id:'a',text:'补图',done:false}] } as Task
  expect(allChecked([])).toBe(false)
  const one = completionPatch(t,today)
  expect(one.patch.checklist?.[0].done).toBe(true)
  expect(one.undo.checklist).toEqual(t.checklist)
  const seq = completionPatch({...t, repeat:{freq:'daily',interval:1,anchor:'due'}},today,new Date(today+'T12:00:00'))
  const next = applyTaskPatch(t,{status:'doing',...seq.patch})
  expect(next.checklist).toEqual(t.checklist)
  expect(next.completedAt).toBeTruthy()
  expect(next.dueDate).toBe('2026-12-14')
})
