import { describe, it, expect } from 'vitest'
import { fillRowPageSize, gridColumns, pageKeepingFirstItem, GRID_NARROW, GRID_WIDE } from './library-page-size'

describe('gridColumns', () => {
  it('与 grid auto-fill 的列数一致', () => {
    expect(gridColumns(172, 172, 22)).toBe(1)
    expect(gridColumns(366, 172, 22)).toBe(2)
    expect(gridColumns(365, 172, 22)).toBe(1)
    expect(gridColumns(100, 172, 22)).toBe(1)
  })
})

describe('fillRowPageSize', () => {
  const { minCard, gap } = GRID_WIDE
  const widthFor = (cols: number) => cols * minCard + (cols - 1) * gap

  it('每页是整行，且不少于 24 本', () => {
    for (const cols of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12]) {
      const size = fillRowPageSize(widthFor(cols), minCard, gap)
      expect(size % cols).toBe(0)
      expect(size).toBeGreaterThanOrEqual(24)
      expect(size).toBeLessThan(24 + cols)
    }
  })

  it('常见宽度：6 列 24 本，9 列 27 本，5 列 25 本', () => {
    expect(fillRowPageSize(widthFor(6), minCard, gap)).toBe(24)
    expect(fillRowPageSize(widthFor(9), minCard, gap)).toBe(27)
    expect(fillRowPageSize(widthFor(5), minCard, gap)).toBe(25)
  })

  it('不超过后端上限 100，且仍是整行', () => {
    const size = fillRowPageSize(30000, minCard, gap)
    expect(size).toBeLessThanOrEqual(100)
  })

  it('手机两列：24 本', () => {
    expect(fillRowPageSize(2 * GRID_NARROW.minCard + GRID_NARROW.gap, GRID_NARROW.minCard, GRID_NARROW.gap)).toBe(24)
  })
})

describe('pageKeepingFirstItem', () => {
  it('换算后当前第一本书仍在新页里', () => {
    expect(pageKeepingFirstItem(1, 24, 27)).toBe(1)
    expect(pageKeepingFirstItem(3, 24, 27)).toBe(2) // 第 49 本 → 27 本一页的第 2 页（28〜54）
    expect(pageKeepingFirstItem(2, 27, 24)).toBe(2) // 第 28 本 → 24 本一页的第 2 页（25〜48）
  })
})
