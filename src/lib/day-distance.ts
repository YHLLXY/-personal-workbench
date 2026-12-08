/** 两个 YYYY-MM-DD 的整天数差（UTC 纯字符串运算，避免本地时区陷阱） */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86_400_000)
}

export function daysLabel(n: number): string {
  if (n <= 0) return '今天'
  if (n === 1) return '明天'
  return `${n} 天后`
}
