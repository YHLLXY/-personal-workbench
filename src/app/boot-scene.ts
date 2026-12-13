/**
 * 启动动画的纯逻辑层：时段判定、天气种类、四场景调色板、天气叠加参数、粒子生成。
 * 全部是可单测的纯函数/常量；组件层（boot-animation.tsx）只做渲染与交互。
 * 天气种类映射与解析在 src/lib/weather.ts（与天气卡共用）。
 */
import type { WeatherKind } from '@/lib/weather'

export type BootSegment = 'dawn' | 'noon' | 'dusk' | 'night'

/** 预览钩子（?boot=dusk&wx=rain 强制指定时段/天气）与测试用 */
export const BOOT_SEGMENTS: readonly BootSegment[] = ['dawn', 'noon', 'dusk', 'night']
export const BOOT_WEATHERS: readonly WeatherKind[] = [
  'clear', 'mostly-clear', 'partly', 'overcast', 'fog',
  'drizzle', 'rain', 'heavy-rain', 'sleet', 'snow', 'heavy-snow', 'thunder',
]

/** 四段划分（本地时刻）：清晨 5–9 / 正午 9–15 / 黄昏 15–19 / 夜晚 19–5，左闭右开 */
export const SEGMENT_BOUNDS = { dawnStart: 5, noonStart: 9, duskStart: 15, nightStart: 19 } as const

export function timeSegmentOf(now: Date): BootSegment {
  const h = now.getHours()
  if (h >= SEGMENT_BOUNDS.dawnStart && h < SEGMENT_BOUNDS.noonStart) return 'dawn'
  if (h >= SEGMENT_BOUNDS.noonStart && h < SEGMENT_BOUNDS.duskStart) return 'noon'
  if (h >= SEGMENT_BOUNDS.duskStart && h < SEGMENT_BOUNDS.nightStart) return 'dusk'
  return 'night'
}

export interface ScenePalette {
  /** 天空渐变（顶 → 地平线），4 个色标 */
  sky: [string, string, string, string]
  /** 远山两层颜色 */
  hillFar: string
  hillNear: string
}

/** 四时段场景调色板：调观感只改这张表 */
export const SEGMENT_PALETTES: Record<BootSegment, ScenePalette> = {
  dawn: {
    sky: ['#355877', '#839fb1', '#f5b595', '#fff2c3'],
    hillFar: '#656d86',
    hillNear: '#23384b',
  },
  noon: {
    sky: ['#226184', '#6aa5c2', '#c7e1db', '#f7f4cf'],
    hillFar: '#54818b',
    hillNear: '#183e4b',
  },
  dusk: {
    sky: ['#343f66', '#90677e', '#f49672', '#ffdc95'],
    hillFar: '#60516a',
    hillNear: '#21283e',
  },
  night: {
    sky: ['#07122a', '#123354', '#305679', '#619aab'],
    hillFar: '#1c3655',
    hillNear: '#07172a',
  },
}

/** 恶劣天气的整体气氛：压暗系数 + 天空染色（rgba 叠加层，改变天空「天气感」而非只加黑） */
export interface WeatherMood { dim: number; tint: string }
export const WEATHER_MOOD: Record<WeatherKind, WeatherMood> = {
  'clear': { dim: 0, tint: 'transparent' },
  'mostly-clear': { dim: 0, tint: 'transparent' },
  'partly': { dim: 0.04, tint: 'transparent' },
  'overcast': { dim: 0.22, tint: 'rgba(96, 108, 128, 0.42)' },
  'fog': { dim: 0.2, tint: 'rgba(190, 198, 212, 0.38)' },
  'drizzle': { dim: 0.26, tint: 'rgba(72, 88, 114, 0.4)' },
  'rain': { dim: 0.34, tint: 'rgba(52, 68, 96, 0.46)' },
  'heavy-rain': { dim: 0.46, tint: 'rgba(36, 50, 76, 0.55)' },
  'sleet': { dim: 0.34, tint: 'rgba(88, 100, 122, 0.45)' },
  'snow': { dim: 0.22, tint: 'rgba(196, 208, 226, 0.34)' },
  'heavy-snow': { dim: 0.32, tint: 'rgba(170, 184, 206, 0.46)' },
  'thunder': { dim: 0.5, tint: 'rgba(28, 36, 58, 0.58)' },
}

/** mulberry32 种子随机：粒子布局每次挂载完全一致（StrictMode 双挂载/E2E 都稳定）。
 *  环境粒子生成已迁至 boot-atmosphere.ts（Canvas 版），本函数被其复用。 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const BOOT_SECONDS_KEY = 'wb-boot-seconds'
export const durations = [1, 2, 3] as const
export type BootSeconds = typeof durations[number]
export function bootDuration(seconds: BootSeconds) {
  const fade = seconds === 1 ? 180 : 280
  return { play: seconds * 1000 - fade, fade }
}
export function readBootDuration(): BootSeconds {
  try {
    const chosen = localStorage.getItem(BOOT_SECONDS_KEY)
    return durations.find(n => String(n) === chosen) ?? 2
  } catch { return 2 }
}
