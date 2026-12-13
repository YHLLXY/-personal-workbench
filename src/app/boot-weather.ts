import { cqTime, sourceAge, WEATHER_KINDS, mapWmoKind, type WeatherKind } from '@/lib/weather'
import { fetchForecast } from '@/lib/forecast'

const CACHE_KEY = 'wb-boot-weather'
export const BOOT_SKIP_KEY = 'wb-boot-skip'
export interface BootWeather { kind: WeatherKind; temperature: number | null; ts: number; source: string }

export function readBootWeather(): BootWeather | null {
  try {
    const data = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')
    if (!data || !WEATHER_KINDS.includes(data.kind) || !Number.isFinite(data.ts)) return null
    if (sourceAge(data.source) > 30 || sourceAge(data.source) < 0 || data.source.slice(0,10) !== cqTime().slice(0,10)) return null
    const age = Date.now() - data.ts
    if (age < 0 || age > 30 * 60_000 || cqTime(data.ts).slice(0,10) !== cqTime().slice(0,10)) return null
    return { kind: data.kind, temperature: Number.isFinite(data.temperature) ? data.temperature : null, ts: data.ts, source: data.source }
  } catch { return null }
}

/** 先画时间景观，请求与首页共享。无法识别实况时不标为晴天。 */
export async function resolveBootWeather(): Promise<BootWeather | null> {
  try {
    const { current } = await fetchForecast()
    const kind = mapWmoKind(current?.weather_code)
    const source = current?.time
    if (!kind || !source || sourceAge(source) > 30 || sourceAge(source) < 0 || source.slice(0,10) !== cqTime().slice(0,10)) return null
    const temp = current?.temperature_2m
    const data = { kind, source, temperature: typeof temp === 'number' && Number.isFinite(temp) ? Math.round(temp) : null, ts: Date.now() }
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)) } catch { /* 禁用存储也能看实况 */ }
    return data
  } catch { return null }
}
