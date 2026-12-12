import type { OpenMeteoRaw } from './weather'

// 开场和首页可能同时请求天气。只合并进行中的请求，不延长天气数据的有效期。
let request: Promise<OpenMeteoRaw> | undefined

export function fetchForecast(): Promise<OpenMeteoRaw> {
  request ??= fetch('/api/weather', { signal: AbortSignal.timeout(4000) })
    .then(response => {
      if (!response.ok) throw new Error('weather ' + response.status)
      return response.json()
    }).finally(() => { request = undefined })
  return request
}
