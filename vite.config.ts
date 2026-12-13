import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // 浏览器只得到开关，未启用时不发起探测；服务端仍独立校验登录人和配置。
  define: { 'import.meta.env.TASK_AI_ENABLED': JSON.stringify(process.env.TASK_AI_ENABLED === 'true') },
  plugins: [
    react(),
    tailwindcss(),    VitePWA({
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      includeManifestIcons: false,
      manifest: {
        name: '个人工作台',
        short_name: '工作台',
        description: '个人专属工作台：学习、资讯、健康、复盘一站式管理',
        theme_color: '#5B8A72',
        background_color: '#F8F6F2',
        display: 'standalone',
        lang: 'zh-CN',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
      },
    }),
  ],
  // Meteocons 动画 SVG 走独立文件（不内联 base64）：14 个图标共 ~51KB，内联会撑爆主 chunk（check-bundle 上限 340KB）；
  // SW 预缓存 globPatterns 已含 svg，离线启动动画不受影响
  build: {
    assetsInlineLimit: (filePath, content) => !filePath.endsWith('.svg') && content.length < 4096,
    // 供 scripts/check-bundle.mjs 算「首屏 JS」= 入口 chunk + 其静态 import 闭包（v1.26 门禁拆分）
    manifest: true,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // dev 环境没有 Vercel serverless：两个天气接口直连 Open-Meteo 原始 JSON，
    // 与生产 api/*.ts 薄代理返回同构数据，共用前端解析（src/lib/weather.ts）。
    // 坐标=重庆——改动时同步 api/weather.ts、api/air-quality.ts 的 UPSTREAM。
    proxy: {
      '/api/weather': {
        target: 'https://api.open-meteo.com',
        changeOrigin: true,
        rewrite: () => '/v1/forecast?latitude=29.563&longitude=106.5516&current=weather_code,temperature_2m,relative_humidity_2m,apparent_temperature,is_day,wind_speed_10m&hourly=temperature_2m,weather_code,precipitation_probability,precipitation,wind_gusts_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max&forecast_days=8&timezone=Asia%2FShanghai',
      },
      '/api/air-quality': {
        target: 'https://air-quality-api.open-meteo.com',
        changeOrigin: true,
        rewrite: () => '/v1/air-quality?latitude=29.563&longitude=106.5516&current=pm2_5,pm10,us_aqi&timezone=Asia%2FShanghai',
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test-setup.ts'],
    // Playwright 的 e2e/*.spec.ts 交给 playwright test 跑，vitest 不要扫
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})
