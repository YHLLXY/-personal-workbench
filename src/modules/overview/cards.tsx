import { ArrowRight, CheckCircle2, Star } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTasks, todayTasks } from './api'
import { todayStr } from '@/lib/db/types'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function TodayTasksCard() {
  const { data: tasks, isLoading } = useTasks()
  const list = todayTasks(tasks ?? [], todayStr()).slice(0, 5)
  return (
    <Card>
      <CardHeader className="flex items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-sm"><CheckCircle2 className="size-4 text-primary" strokeWidth={1.7} />任务</CardTitle>
        <div className="flex items-center gap-2 text-[11px]">
          <Link to="/tasks?filter=focus" className="text-muted-foreground transition-colors hover:text-foreground">我的焦点</Link>
          <Link to="/tasks" className="flex items-center gap-0.5 text-primary transition-colors hover:underline">全部<ArrowRight className="size-3" /></Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-1">
        {isLoading ? <Skeleton className="h-16 w-full" /> : list.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3">今天没有到期任务</p>
        ) : list.map(t => (
          <div key={t.id} className="flex items-center gap-2 text-sm py-1.5 border-b border-border/60 last:border-0">
            <span className="size-3.5 rounded border-[1.5px] shrink-0 border-muted-foreground/40" />
            <span className="truncate flex-1">{t.title}</span>
            {t.focus && <Star className="size-3 text-primary shrink-0" strokeWidth={1.7} fill="currentColor" />}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
