import { useCallback, useLayoutEffect, useState, useRef, type CSSProperties } from 'react'
import { greeting } from '@/lib/greeting'
import { bootDuration, readBootDuration, type BootSeconds, BOOT_SEGMENTS, BOOT_WEATHERS, SEGMENT_PALETTES, WEATHER_MOOD, timeSegmentOf, type BootSegment } from './boot-scene'
import { BOOT_SKIP_KEY, readBootWeather, resolveBootWeather } from './boot-weather'
import BootAtmosphere from './boot-atmosphere-canvas'
import { Riverfront } from './boot-riverfront'
import { WEATHER_LABELS } from '@/lib/weather'
import './boot-animation.css'

function shouldSkip() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true
  try { return localStorage.getItem(BOOT_SKIP_KEY) === '1' } catch { return false }
}

export default function BootAnimation() {
  const [playing, setPlaying] = useState(() => !shouldSkip())
  const end = useCallback(() => setPlaying(false), [])
  return playing ? <Scene onEnd={end} /> : null
}

const greetings: Record<BootSegment, string> = { dawn: '早上好', noon: '日安', dusk: '下午好', night: '晚上好' }

export function Scene({ onEnd, seconds, demo }: { onEnd: () => void; seconds?: BootSeconds; demo?: boolean }) {
  const [duration] = useState(() => seconds ?? readBootDuration())
  const { play, fade } = bootDuration(duration)
  const [still] = useState(() => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const finishRef = useRef(onEnd)
  useLayoutEffect(() => { finishRef.current = onEnd })
  const [now] = useState(() => new Date())
  const [weather, setWeather] = useState(readBootWeather)
  const [exiting, setExiting] = useState(false)
  const query = new URLSearchParams(window.location.search)
  const seg = BOOT_SEGMENTS.find(s => s === query.get('boot')) ?? timeSegmentOf(now)
  const preview = BOOT_WEATHERS.find(w => w === query.get('wx'))
  const kind = preview ?? weather?.kind
  const p = SEGMENT_PALETTES[seg]
  const mood = kind && WEATHER_MOOD[kind]

  useLayoutEffect(() => {
    const onEnd = () => finishRef.current()
    let active = true
    if (!preview) void resolveBootWeather().then(w => { if (active && w) setWeather(w) })
    // 从首帧计时，慢网不能把开场拖长。返回前台直接继续上次操作。
    const leave = setTimeout(() => { active = false; setExiting(true) }, play)
    const finish = setTimeout(onEnd, play + fade)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        onEnd()
      }
    }
    const onHide = () => { if (document.hidden) onEnd() }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      active = false
      clearTimeout(leave)
      clearTimeout(finish)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [play, fade, preview])

  const vars = {
    '--sky1': p.sky[0], '--sky2': p.sky[1], '--sky3': p.sky[2], '--sky4': p.sky[3],
    '--far': p.hillFar, '--near': p.hillNear, '--tint': mood?.tint ?? 'transparent',
    '--cloud': 0.12 + (mood?.dim ?? 0) * 0.7,
    '--fade': fade + 'ms', '--settle': play + 'ms',
  } as CSSProperties
  return (
    <div className={'boot boot-' + seg + (duration === 1 ? ' boot-fast' : '') + (demo ? ' boot-demo' : '') + (exiting ? ' exiting' : '')} style={vars} onClick={onEnd}>
      <div className="boot-sky" />
      <BootAtmosphere weather={kind ?? 'partly'} seg={seg} paused={still} />
      <div className="boot-cirrus" aria-hidden />
      <Riverfront />
      <div className="boot-copy">
        <div className="boot-date">{now.getMonth() + 1} 月 {now.getDate()} 日　星期{'日一二三四五六'[now.getDay()]}</div>
        <div className="boot-greeting">{query.has('boot') ? greetings[seg] : greeting(now)}</div>
        <div className="boot-place">重庆{kind && <>　{WEATHER_LABELS[kind]}{!preview && weather?.temperature != null && ' ' + weather.temperature + '°'}</>}</div>
      </div>
      <button type="button" className="boot-skip">{demo ? '结束预览' : '跳过'}</button>
    </div>
  )
}
