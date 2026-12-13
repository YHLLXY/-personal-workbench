import { act, render } from '@testing-library/react'
import { expect, it, vi, afterEach } from 'vitest'
import { Scene } from '../src/app/boot-animation'
import { readBootDuration, BOOT_SECONDS_KEY } from '../src/app/boot-scene'
vi.mock('../src/app/boot-atmosphere-canvas',()=>({default:()=>null}))
vi.mock('../src/app/boot-weather',()=>({readBootWeather:()=>null,resolveBootWeather:async()=>null}))
afterEach(()=>{vi.useRealTimers();localStorage.removeItem(BOOT_SECONDS_KEY)})
it.each([1,2,3] as const)('开场 %i 秒包含淡出',seconds=>{
  vi.useFakeTimers()
  localStorage.setItem(BOOT_SECONDS_KEY,String(seconds))
  const done=vi.fn()
  const {container}=render(<Scene onEnd={done}/>)
  act(()=>vi.advanceTimersByTime(seconds*1000-1))
  expect(container.querySelector('.exiting')).toBeTruthy()
  expect(done).not.toHaveBeenCalled()
  act(()=>vi.advanceTimersByTime(1))
  expect(done).toHaveBeenCalledTimes(1)
})
it('非法选择恢复为 2 秒',()=>{
  localStorage.setItem(BOOT_SECONDS_KEY,'0')
  expect(readBootDuration()).toBe(2)
})
