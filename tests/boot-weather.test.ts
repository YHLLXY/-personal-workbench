import { afterEach, describe, it, expect, vi } from 'vitest'
import { readBootWeather, resolveBootWeather } from '../src/app/boot-weather'

afterEach(() => { vi.unstubAllGlobals(); localStorage.removeItem('wb-boot-weather') })
describe('山城实况', () => {
  it('并发共用天气请求，温度取整，合法结果可暂存', async () => {
    const fetcher = vi.fn(async () => Response.json({ current: { weather_code: 61, temperature_2m: 9.7 } }))
    vi.stubGlobal('fetch', fetcher)
    await Promise.all([resolveBootWeather(), resolveBootWeather()])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(readBootWeather()).toMatchObject({ kind: 'rain', temperature: 10 })
  })
  it('断网、缺失和异常天气码不显示假晴天', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ current: {} }))
      .mockResolvedValueOnce(Response.json({ current: { weather_code: 7 } })))
    for (let i = 0; i < 3; i++) expect(await resolveBootWeather()).toBeNull()
    expect(readBootWeather()).toBeNull()
  })
  it('过期、未来、格式异常缓存都不可用', () => {
    for (const row of [{ kind: 'snow', ts: Date.now() - 3600000 }, { kind: 'rain', ts: Date.now() + 100000 }, { kind: '???', ts: Date.now() }]) {
      localStorage.setItem('wb-boot-weather', JSON.stringify(row))
      expect(readBootWeather()).toBeNull()
    }
  })
})
