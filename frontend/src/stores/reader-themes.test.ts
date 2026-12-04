import { describe, it, expect } from 'vitest'
import { themes } from './reader'

function lum(hex: string): number {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function chroma(hex: string): number {
  const h = hex.replace('#', '')
  const v = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
  return Math.max(...v) - Math.min(...v)
}

describe('reader theme palette', () => {
  // 靛青、墨水屏用 readerPalette 里的固定配色，不看这里的 pageBg
  const derived = Object.entries(themes).filter(([k]) => k !== 'indigo' && k !== 'eink')

  it('every derived theme has a surrounding colour darker than its paper (dark themes too)', () => {
    for (const [key, t] of derived) {
      expect(t.pageBg, key).toMatch(/^#[0-9a-f]{6}$/i)
      expect(lum(t.pageBg!), key).toBeLessThan(lum(t.backgroundColor))
    }
  })

  it('tinted light themes show their colour on the paper, not near-white', () => {
    for (const key of ['eye-care', 'light-green', 'light-blue', 'light-yellow', 'light-brown'] as const) {
      expect(chroma(themes[key].backgroundColor), key).toBeGreaterThanOrEqual(14)
    }
  })
})
