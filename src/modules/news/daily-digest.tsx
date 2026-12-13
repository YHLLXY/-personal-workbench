import { useState, useEffect } from 'react'
import { CalendarDays, Check, Copy, ExternalLink, ChevronDown, ListPlus, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { useDailyReports, useRebuildDigest } from './api'
import { isCloudMode } from '@/lib/db'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/empty-state'
import { TaskDialog } from '../overview/task-dialog'
import { cqTime } from '@/lib/weather'
import { formatReportDate, sourceLinks, reportTask, isDigestNotEnabled, reportToMarkdown } from './digest-view'
import { cn } from '@/lib/utils'
import type { DailyReport } from '@/lib/db/types'

/**
 * AI 日报（v1.27）：/api/digest 服务端生成，这里只读。
 * 与「热榜」是同一批数据的两个视图——热榜是素材层，日报是成品层。
 */
export function DailyDigest({ onGoList }: { onGoList?: () => void } = {}) {
  const { data: reports, isLoading, error } = useDailyReports()
  const rebuild = useRebuildDigest()
  const [picked, setPicked] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [seed, setSeed] = useState<ReturnType<typeof reportTask>>()
  const [today, setToday] = useState(() => cqTime().slice(0,10))
  useEffect(() => {
    const id = setInterval(() => setToday(cqTime().slice(0,10)),15000)
    return () => clearInterval(id)
  }, [])
  const list = reports ?? []
  const current: DailyReport | undefined = list.find(r => r.reportDate === picked) ?? list[0]

  const hasToday = list.some(r => r.reportDate === today)
  const events = current?.sections.flatMap(s => s.items) ?? []
  function buildNow() {
    if (today !== cqTime().slice(0,10)) { setToday(cqTime().slice(0,10)); toast.info('已跨日，请重新确认'); return }
    rebuild.mutate(undefined, {
      onSuccess: r => {
        if (r.built) { setPicked(today); toast.success('已生成 ' + (r.items ?? 0) + ' 条事件') }
        else toast.info('今天还没有可编排的素材，请稍后再试')
      },
      onError: e => toast.error(e instanceof Error ? e.message : '生成失败'),
    })
  }

  if (isLoading) {
    return <div className="space-y-2"><Skeleton className="h-24 w-full rounded-2xl" /><Skeleton className="h-40 w-full rounded-2xl" /></div>
  }

  // ⚠️ 两种「没有日报」必须分开说：表都不存在却写着「每天自动生成」是在骗人
  if (!current) {
    if (isDigestNotEnabled(error)) {
      return (
        <EmptyState
          icon={<Sparkles />}
          title="日报功能还没启用"
          desc="需要先在 Supabase 执行迁移 015，并在 Vercel 配好模型 Key 与每日定时任务。在那之前「热榜」Tab 照常可用"
          action={onGoList ? <Button size="sm" variant="outline" onClick={onGoList}>去看热榜</Button> : undefined}
        />
      )
    }
    return (
      <EmptyState
        icon={<Sparkles />}
        title={error ? '日报暂时无法加载' : '还没有日报'}
        desc={error ? '请检查网络连接，稍后重试' : isCloudMode
          ? '每天凌晨由服务端自动抓取热点并整理成日报，通常在你起床前就备好了。也可以现在手动生成一次（需要当天已有抓取记录）'
          : 'AI 日报需要云端模式（服务端用 service role 抓取与生成），当前是本地模式'}
        action={!error && isCloudMode
          ? <Button size="sm" onClick={buildNow} disabled={rebuild.isPending}><Sparkles className="mr-1 size-3.5" />{rebuild.isPending ? '生成中…' : '生成今日日报'}</Button>
          : undefined}
      />
    )
  }

  /** 复制成 Markdown：贴进 Obsidian / 飞书 / 微信都能保持结构 */
  async function copyReport(r: DailyReport) {
    const md = reportToMarkdown(r)
    try {
      await navigator.clipboard.writeText(md)
    } catch {
      // 剪贴板 API 要求安全上下文；某些 App 内置浏览器会拒绝，退回最老土的办法
      try {
        const ta = document.createElement('textarea')
        ta.value = md
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      } catch {
        toast.error('复制失败，请长按选中文本手动复制')
        return
      }
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="space-y-3">
      {/* 日期切换：历史日报多了以后靠它回看 */}
      {(list.length > 1 || !hasToday) && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {!hasToday && isCloudMode && <Button variant="outline" onClick={buildNow} disabled={rebuild.isPending}>{rebuild.isPending ? '生成中…' : '生成今日日报'}</Button>}
          {list.map(r => (
            <button key={r.id} aria-pressed={r.reportDate === current.reportDate} onClick={() => setPicked(r.reportDate)}
              className={cn('shrink-0 rounded-xl border px-3 h-11 text-sm', r.reportDate === current.reportDate ? 'border-primary bg-primary/10 font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
              {formatReportDate(r.reportDate)}
            </button>
          ))}
        </div>
      )}

      <article className="rounded-2xl border border-border bg-card p-4 sm:p-7 break-words">
        <header className="mb-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-foreground/80">
            <CalendarDays className="size-3.5" />
            {formatReportDate(current.reportDate)}
            <span className="text-muted-foreground/50">·</span>
            {current.itemCount} 条事件 · {current.sourceCount} 个来源
            <button
              type="button"
              onClick={() => copyReport(current)}
              aria-label="复制日报为 Markdown"
              className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 h-11 text-xs transition-colors hover:bg-muted hover:text-foreground"
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <h2 className="mt-1 text-xl sm:text-2xl font-semibold leading-snug tracking-tight">{current.title}</h2>
          {current.overview && <p className="mt-3 text-[15px] leading-7 text-foreground/85">{current.overview}</p>}
        </header>

        {events.length > 3 && <nav aria-label="日报重点" className="my-5 border-l-2 border-primary pl-3">
          {events.slice(0,3).map((item,i) => <button key={item.eventId} type="button" className="flex gap-3 text-left text-sm items-baseline py-2 min-h-11 hover:underline"
            onClick={() => {
              const el = document.getElementById('digest-'+item.eventId)
              const section = el?.closest('details')
              if (section) section.open = true
              el?.focus()
              el?.scrollIntoView({block:'center'})
            }}><span className="tabular-nums font-semibold text-foreground/70">0{i+1}</span>{item.title}</button>)}
        </nav>}
        {current.sections.map(sec => <details key={current.id+sec.category} className="group border-t" open>
          <summary className="cursor-pointer flex items-center gap-2 min-h-12 font-semibold">
            <span>{sec.category}</span><span className="text-xs text-foreground/70">{sec.items.length}</span>
            <ChevronDown className="ml-auto size-4 group-open:rotate-180 transition-transform"/>
          </summary>
          <div className="divide-y divide-border/70">
            {sec.items.map(it => <section key={it.eventId} id={'digest-'+it.eventId} tabIndex={-1} className="py-3 focus-visible:outline-primary">
              <h3 className="text-base font-semibold leading-6">{it.title}</h3>
              {it.point && <p className="mt-1.5 text-[15px] leading-7 text-foreground/85">{it.point}</p>}
              <div className="flex flex-wrap items-center gap-x-3 text-xs text-foreground/80">
                {sourceLinks(it).length ? sourceLinks(it).map((s,i) => <a key={i} href={s.url} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1 py-2 break-all hover:underline"><ExternalLink className="size-3 shrink-0"/>{s.name}</a>) : '暂无来源链接'}
                <button type="button" onClick={() => setSeed(reportTask(current.reportDate,it))} className="ml-auto inline-flex items-center gap-1 h-11 font-medium text-foreground hover:underline">
                  <ListPlus className="size-4 text-primary"/>转为待办
                </button>
              </div>
            </section>)}
          </div>
        </details>)}
        <footer className="mt-4 flex flex-wrap items-center justify-between border-t border-border/60 pt-3">
          <span className="text-xs text-foreground/75">{current.model ? '由 '+ current.model +' 生成' : 'AI 生成'}</span>
          {isCloudMode && (current.reportDate === today ?
            <Button variant="ghost" className="h-11 text-xs" onClick={buildNow} disabled={rebuild.isPending}>
              <RefreshCw className={cn('mr-1 size-3', rebuild.isPending && 'animate-spin')} />{rebuild.isPending ? '生成中…' : '重新生成今日日报'}
            </Button> : hasToday && <Button variant="ghost" onClick={() => setPicked(today)}>回到今天</Button>)}
        </footer>
        {seed && <TaskDialog open seed={seed} initialDate={null} onOpenChange={o => { if (!o) setSeed(undefined) }}/>}
      </article>

      {current.sections.length === 0 && (
        <EmptyState icon={<Sparkles />} title="这条日报是空的" desc="当天没有筛出足够重要的事件，换个日期看看" />
      )}

      <p className="px-1 text-xs leading-relaxed text-foreground/70">AI 整理摘要与总述，可点击来源核对原文。</p>
    </div>
  )
}
