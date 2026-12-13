import { todayStr } from '@/lib/db/types'
import { shiftDate } from '@/lib/day-plan'
import TaskReview from './task-review'
import type { Analysis } from './task-analysis'

export default function TaskDemo({ close }: { close:()=>void }) {
  const today = todayStr()
  const demo:Analysis = {items:[
    {title:'交实验报告',date:shiftDate(today,1),time:'15:00',priority:'high',focus:'explicit',tags:['学习'],
      steps:['核对数据','补两张图','提交'],someday:false,uncertain:false,evidence:'明天下午三点前必须交实验报告，设为焦点 #学习。先核对数据，再补两张图，最后提交。'},
    {title:'给导师回邮件',date:today,time:'20:00',priority:'medium',focus:'none',tags:[],steps:[],
      someday:false,uncertain:false,evidence:'今晚八点给导师回邮件。'},
    {title:'买收纳盒',date:null,time:null,priority:'low',focus:'none',tags:[],steps:[],
      someday:true,uncertain:false,evidence:'买收纳盒不急，有空再说。'},
  ],ignored:['海报不用做了。'],ordered:false}
  return <TaskReview raw={[...demo.items.map(i=>i.evidence),...demo.ignored].join('')} demo={demo} initial={null} asTags={[]} close={close} onSaved={close}/>
}
