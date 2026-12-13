import { useEffect, useState } from 'react'
import { fetchForecast } from '@/lib/forecast'
import { useQuery } from '@tanstack/react-query'
import { cqTime, sourceAge, parseAir, parseWeather, WEATHER_KINDS, type WeatherNow } from '@/lib/weather'

async function fetchAir() {
  const response = await fetch('/api/air-quality', { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error('空气数据暂不可用')
  return parseAir(await response.json())
}

/** 预览钩子：?wx=rain 强制天气种类、?boot=night 强制昼夜（调弹窗/卡片观感用，不影响正常用户） */
function applyWxOverride(w: WeatherNow | null | undefined): WeatherNow | null | undefined {
  if (!w || typeof window === 'undefined') return w
  const q = new URLSearchParams(window.location.search)
  const wx = q.get('wx')
  const boot = q.get('boot')
  const kind = (WEATHER_KINDS as readonly string[]).includes(wx ?? '') ? (wx as WeatherNow['kind']) : w.kind
  const isDay = boot === 'night' ? false : boot ? true : w.isDay
  if (kind === w.kind && isDay === w.isDay) return w
  return { ...w, kind, isDay }
}

/** 卡片与详情弹窗共用同一个 queryKey，弹窗打开即命中缓存秒出 */
export function useWeatherQuery() {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(n => n+1), 60000)
    return () => clearInterval(timer)
  }, [])
  const settings = { staleTime: 10 * 60000, refetchInterval: 15 * 60000, retry: false }
  const forecast = useQuery({ queryKey: ['weather'], queryFn: fetchForecast, ...settings })
  const air = useQuery({ queryKey: ['air'], queryFn: fetchAir, ...settings })
  const data = applyWxOverride(parseWeather(forecast.data, air.data))
  const day = cqTime().slice(0,10)
  if (data) {
    data.daily = data.daily.filter(d => d.date >= day)
    if (!data.source || data.source.slice(0,10) !== day || sourceAge(data.source) < 0) {
      data.temperature = data.apparent = data.wind = data.humidity = data.kind = null
    }
  }
  return { data, isLoading: forecast.isLoading, isFetching: forecast.isFetching || air.isFetching,
    refresh: () => { void forecast.refetch({cancelRefetch:false}); void air.refetch({cancelRefetch:false}) } }
}
