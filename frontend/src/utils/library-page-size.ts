// 书库每页本数：约 24 本，并且取每行本数的整数倍，最后一行正好排满（窗口宽时不留空位）

/** 与 Library.vue 的 .books-grid 一致：宽屏卡片最小 172px、间距 22px；≤480px 手机 140px / 12px */
export const GRID_WIDE = { minCard: 172, gap: 22 }
export const GRID_NARROW = { minCard: 140, gap: 12 }

/** 后端每页最多 100 本 */
const MAX_PAGE_SIZE = 100

/** grid auto-fill 在该宽度下每行能放几本 */
export function gridColumns(width: number, minCard: number, gap: number): number {
  return Math.max(1, Math.floor((width + gap) / (minCard + gap)))
}

/** 每页本数：每行本数的整数倍，不少于 target（24），不超过后端上限 */
export function fillRowPageSize(width: number, minCard: number, gap: number, target = 24): number {
  const cols = gridColumns(width, minCard, gap)
  const rows = Math.max(1, Math.min(Math.ceil(target / cols), Math.floor(MAX_PAGE_SIZE / cols)))
  return Math.min(MAX_PAGE_SIZE, cols * rows)
}

/** 每页本数变了：保持当前页第一本书仍在新页里 */
export function pageKeepingFirstItem(page: number, oldSize: number, newSize: number): number {
  return Math.floor(((page - 1) * oldSize) / newSize) + 1
}
