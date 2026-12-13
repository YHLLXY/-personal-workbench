import { useState } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cqTime, hhmm, rainPeriod, sourceAge, WEATHER_LABELS, type HourPoint } from '@/lib/weather'
import { weatherIconUrl } from '@/lib/weather-icons'
import { useWeatherQuery } from './weather-data'
import { WeatherDialog } from './weather-dialog'
import { cn } from '@/lib/utils'

/** 同开场的江面、桥索与两岸。窄卡片仅让剪影占右侧，左侧保留纯色读数区。 */
function RiverSketch({ day, wet }: { day: boolean; wet: boolean }) {
  return <svg aria-hidden className="absolute right-0 bottom-0 h-full w-[52%] pointer-events-none" viewBox="0 0 220 108" preserveAspectRatio="xMaxYMax slice"
    style={{maskImage:'linear-gradient(to right, transparent,black 58%)',color:day ? (wet ? '#526c80' : '#49766f') : '#334965'}}>
    <path fill="currentColor" opacity=".12" d="M0 0H220V108H0Z"/>
    <circle cx="119" cy="28" r="14" fill={day ? '#efc487' : '#fdf1cd'} opacity=".87"/>
    {wet && <path fill="currentColor" opacity=".32" d="M103 39Q102 31 112 32C111 18 130 17 132 29Q144 28 145 39Z"/>}
    <path fill="currentColor" opacity=".24" d="M0 71Q22 54 46 61T96 55Q121 35 142 51T191 44L220 34V95H0Z"/>
    <path fill="currentColor" opacity=".36" d="M0 85L50 69L72 72L88 61L122 69L162 58L181 67L220 52V96H0Z"/>
    <path fill="currentColor" opacity=".82" d="M38 89L62 80H73V64H79V74H86V49H92V43H96V52H103V69H109V61H115V80H122V86L159 89L195 79V67H209V58H220V92H38Z"/>
    <g stroke="currentColor" fill="none">
      <path strokeWidth="2.5" d="M60 76H220M127 91V53M184 91V43"/>
      <path d="M82 76Q104 74 127 53Q158 86 184 43Q201 68 220 68M127 54Q144 79 180 76"/>
      {Array.from({length:8},(_,i) => <path key={i} d={'M'+(133+6*i)+' 76V'+(59+6*Math.sin(i*.5)-Math.max(0,i-4)*2)}/>)}
    </g>
    <path d="M0 91H220V108H0Z" opacity=".22" fill="currentColor"/>
    <path d="M50 95H135M155 95H206M115 99H156M170 103H220M80 104H112" stroke="currentColor" opacity=".55"/>
    <path d="M151 91H168M145 95H160M151 99H158M88 56H90M96 60H98M76 69H78M200 71H203" stroke="#f7dea0" strokeWidth="2"/>
    <path d="M120 101H138L133 104H124Z" fill="currentColor"/>
    {wet && <path d="M90 10l-4 8m11 3-4 8m50-22-4 8m16 6-4 8m36-23-4 8m10 10-4 8" stroke="currentColor" opacity=".5"/>}
  </svg>
}

function HourChart({ hours, selected, pick }: { hours: HourPoint[]; selected?: string; pick: (time:string) => void }) {
  const temps = hours.flatMap(h => h.temp == null ? [] : [h.temp])
  const min = Math.min(...temps)
  const span = Math.max(3,Math.max(...temps)-min)
  const x = (i: number) => 100 * (i+.5)/hours.length
  const y = (t: number) => 11 - (t-min)*8/span
  if (!hours.length) return <p className="text-xs py-4">暂无逐小时数据</p>
  return <div className="relative flex isolate text-xs tabular-nums">
    <svg aria-hidden className="absolute w-full top-5 h-5 pointer-events-none" viewBox="0 0 100 20" preserveAspectRatio="none">
      {hours.map((h,i) => {
        const prev = hours[i-1]?.temp
        return h.temp != null && prev != null && <line key={h.time} x1={x(i-1)} x2={x(i)} y1={y(prev)} y2={y(h.temp)} stroke="var(--primary)" strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>
      })}
    </svg>
    {hours.map((h,i) => <button key={h.time} type="button" aria-pressed={selected === h.time}
      className="flex-1 min-w-0 relative rounded-lg hover:bg-muted/60 aria-pressed:bg-primary/10 transition-colors"
      aria-label={h.time.replace('T',' ')+' 气温 '+(h.temp ?? '—')+'°，'+rainPeriod(h)+'降水概率 '+(h.precip ?? '—')+'%'}
      onClick={() => pick(h.time)} onKeyDown={e => {
        if (!['ArrowLeft','ArrowRight'].includes(e.key)) return
        e.preventDefault()
        const next = (i + (e.key === 'ArrowLeft' ? -1 : 1)+hours.length)%hours.length
        pick(hours[next].time)
        e.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
      }}>
      <span className="block h-5">{h.temp ?? '—'}°</span>
      <span className="block relative h-5">
        {h.temp != null && <i className="absolute left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" style={{top:y(h.temp)}}/>}
        {h.precip != null && h.precip > 0 && <i className="absolute bottom-0 w-3 left-1/2 -translate-x-1/2 rounded-t-sm bg-sky-600/45" style={{height:h.precip/13}}/>}
      </span>
      <span className="block text-[11px] leading-5">{h.hourLabel === '00' ? '明天' : h.hourLabel+'时'}</span>
    </button>)}
  </div>
}

export function WeatherCard() {
  const { data: w, isLoading, isFetching, refresh } = useWeatherQuery()
  const [open, setOpen] = useState(false)
  const [week, setWeek] = useState(false)
  const [selected, pick] = useState<string>()
  const day = cqTime().slice(0,10)
  const today = w?.daily.find(d => d.date === day)
  const hours = w?.hourly.slice(0,6) ?? []
  const peak = hours.filter(h => h.precip != null).sort((a,b) => b.precip! - a.precip!)[0]
  const active = hours.find(h => h.time === selected)
  const old = sourceAge(w?.source) > 60
  const wet = !!w?.kind && !['clear','partly','mostly-clear'].includes(w.kind)
  return <Card className="gap-0 p-0 tabular-nums" aria-label="重庆天气">
    {isLoading ? <Skeleton className="h-48"/> : !w ? <div className="flex items-center justify-between px-4 py-6">
      重庆天气暂不可用<button disabled={isFetching} className="h-11 underline" onClick={refresh}>重新获取</button>
    </div> : <>
      <div className="relative isolate overflow-hidden px-4 pb-2 flex-1 flex flex-col justify-center bg-primary/[.055] min-h-[92px]">
        <RiverSketch day={w.isDay} wet={wet}/>
        <div className="relative flex items-center gap-1 text-xs">
          <span className="font-semibold text-sm">重庆</span>
          <span className="text-foreground/85">{w.source ? (old ? '数据较早 ' : '') + (w.source.slice(0,10) !== day ? w.source.slice(5,10)+' ' : '')+hhmm(w.source) : '待更新'}</span>
          <button className="size-11 grid place-items-center" disabled={isFetching} aria-label="刷新天气" onClick={refresh}><RefreshCw className={cn('size-3.5',isFetching && 'animate-spin')}/></button>
          <button className="ml-auto flex items-center h-11" aria-label="查看天气详情" onClick={() => setOpen(true)}><span className="inline-flex items-center bg-card/90 py-1 pl-2 pr-1 rounded-full">详情<ChevronRight className="size-3.5"/></span></button>
        </div>
        <div className="relative flex items-center gap-2">
          <span className="text-[2.15rem] font-semibold leading-none tracking-tight">{w.temperature ?? '—'}°</span>
          <div className="text-xs leading-5">
            <p>{w.kind ? WEATHER_LABELS[w.kind] : '天气待更新'}　体感 {w.apparent ?? '—'}°</p>
            <p>今日 {today?.min ?? '—'}° / {today?.max ?? '—'}°</p>
          </div>
        </div>
      </div>
      <div className="px-2 pb-2">
        <div className="flex items-center justify-between min-h-11 gap-1 pl-1 text-xs">
          <span aria-live="polite">{week ? '每日高低温' : active ? <>
            {active.time.slice(0,10) !== day && '明天 '}{active.hourLabel} 时 {active.temp ?? '—'}° · {rainPeriod(active)} {active.precip ?? '—'}% / {active.rain ?? '—'} mm
          </> : peak ? '降水概率最高 '+peak.precip+'% · '+(peak.time.slice(0,10) !== day && peak.hourLabel !== '00' ? '明天 ' : '')+rainPeriod(peak) : '降水概率待更新'}</span>
          <div className="flex shrink-0">{['小时','三天'].map((label,i) => <button key={label} className="h-11 min-w-11 aria-pressed:font-semibold aria-pressed:underline underline-offset-4 decoration-primary decoration-2" aria-pressed={week === !!i} onClick={() => setWeek(!!i)}>{label}</button>)}</div>
        </div>
        {week ? <div className="flex h-[60px] divide-x text-xs">{w.daily.slice(0,3).map(d => <div key={d.date} className="flex-1 text-center">
          {d.date === day ? '今天' : d.date.slice(5)}
          {d.kind && <img src={weatherIconUrl(d.kind,true)} className="size-7 mx-auto" alt={WEATHER_LABELS[d.kind]}/>}
          <p>{d.max ?? '—'}° / {d.min ?? '—'}°</p>
        </div>)}{!w.daily.length && '暂无逐日数据'}</div> : <HourChart hours={hours} selected={active?.time ?? hours[0]?.time} pick={pick}/>}
      </div>
      {open && <WeatherDialog data={w} selected={active?.time} open onOpenChange={setOpen}/>}
    </>}
  </Card>
}
