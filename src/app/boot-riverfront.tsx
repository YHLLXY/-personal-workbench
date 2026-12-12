import { memo } from 'react'
import { seededRandom } from './boot-scene'

// 两岸楼群用固定种子合并成几条路径，避免每扇窗都是一个动画节点。
function blocks(seed: number, base: number, scale: number) {
  const rand = seededRandom(seed)
  let skyline = '', glass = '', lights = ''
  for (let x = -10; x < 1600;) {
    const w = Math.ceil((10 + rand() * 31) * scale)
    const height = Math.round((30 + rand() * 157) * scale * (0.4 + Math.abs(x - 778) / 550))
    const y = base - height
    skyline += `M${x} ${base}V${y}h${w}V${base}Z`
    glass += `M${x} ${y}h${Math.ceil(w * 0.25)}v${height}h-${Math.ceil(w * 0.25)}Z`
    for (let j = y + 6; j < base; j += 7) {
      if (rand() > 0.64) lights += `M${x + 3} ${j}h${Math.round(rand() * (w - 6))}`
    }
    x += w + Math.round(rand() * 5)
  }
  return { skyline, glass, lights }
}

function water(seed: number, n: number, center?: number) {
  const rand = seededRandom(seed)
  let ripples = ''
  for (let i = 0; i < n; i++) {
    const y = rand() * 183
    const x = center == null ? rand() * 1600 : center + (rand() - 0.5) * (18 + y / 3)
    ripples += `M${Math.round(x)} ${Math.round(y + 507)}h${Math.ceil(rand() * (10 + y * 0.2))}`
  }
  return ripples
}

const City = ({ seed, base, scale }: { seed: number; base: number; scale: number }) => {
  const { skyline, glass, lights } = blocks(seed, base, scale)
  return <>
    <path d={skyline} />
    <path d={glass} fill="var(--sky4)" opacity=".16" />
    <path d={lights} stroke="#ffdfa4" strokeWidth="1.6" className="river-lights" />
  </>
}

/** 江面在 y=504。手机从中心裁切，桥塔和客船始终落在中间 520 个单位里。 */
export const Riverfront = memo(function Riverfront() {
  return (
    <svg className="boot-river" viewBox="0 0 1600 700" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="wb-ridge" x2="0" y2="1">
          <stop stopColor="var(--far)" /><stop offset="1" stopColor="var(--sky4)" />
        </linearGradient>
        <linearGradient id="wb-water" x2="0" y2="1">
          <stop stopColor="var(--far)" /><stop offset="1" stopColor="var(--near)" />
        </linearGradient>
        <radialGradient id="wb-river-glow">
          <stop stopColor="var(--sky4)" stopOpacity=".85" /><stop offset="1" stopColor="var(--sky4)" stopOpacity="0" />
        </radialGradient>
        <clipPath id="wb-shore"><rect width="1600" height="504" /></clipPath>
      </defs>
      <path fill="url(#wb-ridge)" opacity=".47" d="M0 85Q65 136 106 133T205 173Q237 181 280 223L366 242Q455 188 509 191L570 181Q610 170 638 192L730 242Q806 230 866 254L926 223Q1005 205 1056 147Q1090 142 1121 127L1216 158Q1252 148 1300 108L1360 101Q1494 37 1600 44V510H0Z" />
      <path fill="url(#wb-ridge)" opacity=".74" d="M0 154Q84 163 128 213T272 255L367 289Q422 280 468 251L515 237Q546 233 578 252L622 265Q684 295 760 288L830 312Q905 276 955 289L1080 234Q1120 208 1168 225Q1192 218 1213 193Q1251 157 1333 151L1403 113Q1480 119 1600 53V510H0Z" />
      <g clipPath="url(#wb-shore)">
        <g fill="var(--far)" opacity=".48"><City seed={48} base={455} scale={0.8} /></g>
        <g fill="var(--far)" opacity=".8">
          <City seed={201} base={501} scale={1.05} />
          <path d="M393 465V215L418 202V465M438 468V184L452 170L473 184V468M488 467V251H511V467M450 182V137H452V182" />
          <path stroke="var(--sky4)" strokeWidth="3" opacity=".48" d="M401 224V360M445 192V346M452 188V335M496 255V386" />
        </g>
        {/* 朝天门一侧的塔群和横向连廊 */}
        <g fill="var(--near)" opacity=".74">
          {[0, 1, 2, 3, 4, 5].map(i => {
            const y = [286, 205, 245, 243, 198, 275][i]
            return <g key={i} transform={'translate(' + (1029 + i * 30) + ' ' + y + ')'}>
              <path d="M0 270L5 0L27 -6L23 270Z" />
              <path d="M6 0L11 -1L7 270H1Z" fill="var(--sky4)" opacity=".32" />
              <path d="M16 4L12 222M22 3L18 222" stroke="var(--sky4)" opacity=".4" strokeDasharray="2 6" />
            </g>
          })}
          <path d="M1025 292Q1112 265 1221 282V299Q1114 286 1025 307Z" />
          <path d="M1026 294Q1112 267 1220 284" stroke="var(--sky4)" strokeWidth="3" fill="none" />
        </g>
        <ellipse fill="url(#wb-river-glow)" cx="780" cy="423" rx="550" ry="136" />
        <g fill="var(--near)" opacity=".65"><City seed={302} base={510} scale={0.58} /></g>
        <path d="M0 327L165 368L255 360L451 427L560 489L1040 489L1191 448L1369 352L1600 320V510H0Z" fill="var(--near)" opacity=".83" />
      </g>
      <path fill="url(#wb-water)" d="M0 504H1600V700H0Z" />
      <ellipse fill="url(#wb-river-glow)" cx="790" cy="506" rx="485" ry="190" opacity=".62" />
      <path d={water(5, 630)} stroke="var(--sky4)" opacity=".22" strokeWidth="1.2" />
      <g fill="var(--near)">
        <path d="M300 420H1300V431H300Z" />
        <path d="M300 422H1300" stroke="#ffcb87" strokeWidth="3" />
        {[495, 605, 949, 1059].map(x => <path key={x} transform={'translate(' + x + ')'} d="M0 429H20L15 439V510H5V439Z" />)}
        {[615, 959].map(x => <g key={x} transform={'translate(' + x + ')'}>
          <path d="M-6 423L-4 267H4L6 423Z" />
          <path d="M-2 271V414" stroke="#ffbd78" strokeWidth="2" />
          <circle cy="266" r="3.2" fill="#ffe0a5" />
          <path d={water(x, 53, 0)} stroke="#ffd692" strokeWidth="2" opacity=".56" className="river-glint" />
        </g>)}
        <path d="M374 420Q501 383 615 275Q787 503 959 275Q1073 383 1200 420" fill="none" stroke="var(--near)" strokeWidth="4" />
        <path d="M374 420Q501 383 615 275Q787 503 959 275Q1073 383 1200 420" fill="none" stroke="#ffce8a" strokeWidth="2" strokeDasharray="4 3" />
        {Array.from({ length: 41 }, (_, i) => {
          const x = 387 + i * 20
          const d = Math.abs(x - 787)
          const top = d < 172 ? 389 - 114 * (d / 172) ** 2 : 275 + (d - 172) * 0.9 - 0.00125 * (d - 172) ** 2
          return <path key={x} d={'M' + x + ' ' + top + 'V420'} stroke="var(--near)" strokeWidth="1.5" opacity=".77" />
        })}
        <path d="M0 387Q216 390 362 448L549 536L493 546L300 530L0 583ZM1600 384Q1433 416 1296 494L1140 533L1250 545L1600 586Z" />
        <path d="M0 530L360 569L478 607L571 615L650 651L0 700ZM1600 567L1260 609L1185 639L1068 676L978 700H1600Z" />
      </g>
      <g className="river-boat">
        <path d="M694 579L789 578L775 588H706Z M710 578V565H763L773 578Z M726 565V557H750V565Z" fill="var(--near)" />
        <path d="M716 571H761 M730 560H748" stroke="#ffdd9a" strokeWidth="4" strokeDasharray="6 3" />
        <path d="M649 589H779M679 594H751" stroke="var(--sky4)" strokeWidth="2" opacity=".8" />
        <path d="M740 556V542" stroke="var(--near)" strokeWidth="2" />
      </g>
    </svg>
  )
})
