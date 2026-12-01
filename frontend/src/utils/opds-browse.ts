import type { OpdsBookEntry, OpdsImportItem } from '@/types'

// 不内置、不推荐任何书源（逐字，页面空状态与添加弹窗共用）
export const OPDS_SOURCE_NOTICE = '简单书房不内置、也不推荐书源：书的版权各国规定不同，是否有权下载由你自己判断。请只添加你有权使用的书源。'

/** 路径导航的一层：url = 进入的 feed 地址；query = 搜索关键字 */
export interface Crumb {
  title: string
  url?: string
  query?: string
}

/** 进入下一层；再次进入路径里已有的地址时截断到它（不重复堆叠） */
export function pushCrumb(crumbs: Crumb[], next: Crumb): Crumb[] {
  if (next.url) {
    const idx = crumbs.findIndex(c => c.url === next.url)
    if (idx >= 0) return crumbs.slice(0, idx + 1)
  }
  return [...crumbs, next]
}

/** 点路径导航：回到第 index 层（含） */
export function popTo(crumbs: Crumb[], index: number): Crumb[] {
  return crumbs.slice(0, index + 1)
}

/** 能勾选导入：有可导入的下载链接，且不在书库里（同名书仍可选） */
export function selectable(e: Pick<OpdsBookEntry, 'download'> & { inLibrary?: unknown }): boolean {
  return !!e.download && !e.inLibrary
}

/** 书源图片代理的接口路径（相对 /api，经 api 层带令牌请求） */
export function imageProxyUrl(sourceId: string, url?: string): string | undefined {
  if (!url) return undefined
  return `/opds-sources/${encodeURIComponent(sourceId)}/image?url=${encodeURIComponent(url)}`
}

/** 提交导入时只带后端需要的字段 */
export function toImportItem(e: OpdsBookEntry): OpdsImportItem {
  return {
    title: e.title,
    authors: e.authors,
    ...(e.summary ? { summary: e.summary } : {}),
    categories: e.categories,
    ...(e.cover || e.thumbnail ? { cover: e.cover || e.thumbnail } : {}),
    download: e.download!,
  }
}

export interface CoverLoader {
  /** 取图片的 object URL；失败或已 clear 返回 null */
  load(path: string): Promise<string | null>
  /** 释放所有已生成的 object URL；进行中的请求完成后也立即释放 */
  clear(): void
}

/**
 * 封面加载：经 api 层（带令牌）取 Blob 转 object URL，最多同时 max 个请求，同一地址只取一次。
 * 换页 / 离开页面时 clear()，避免 object URL 泄漏。
 */
export function createCoverLoader(
  fetchBlob: (path: string) => Promise<Blob>,
  opts: { max?: number; createUrl?: (b: Blob) => string; revokeUrl?: (u: string) => void } = {},
): CoverLoader {
  const max = opts.max ?? 4
  const createUrl = opts.createUrl ?? (b => URL.createObjectURL(b))
  const revokeUrl = opts.revokeUrl ?? (u => URL.revokeObjectURL(u))
  let generation = 0
  let active = 0
  let queue: Array<{ start: () => void; drop: () => void }> = []
  let cache = new Map<string, Promise<string | null>>()
  let created: string[] = []

  const pump = () => {
    while (active < max && queue.length) {
      active++
      queue.shift()!.start()
    }
  }

  return {
    load(path) {
      const hit = cache.get(path)
      if (hit) return hit
      const gen = generation
      const p = new Promise<string | null>(resolve => {
        queue.push({ drop: () => resolve(null), start: () => {
          fetchBlob(path)
            .then(blob => {
              const url = createUrl(blob)
              if (gen !== generation) { revokeUrl(url); resolve(null); return }
              created.push(url)
              resolve(url)
            })
            .catch(() => resolve(null))
            .finally(() => { active--; pump() })
        } })
      })
      cache.set(path, p)
      pump()
      return p
    },
    clear() {
      generation++
      created.forEach(u => revokeUrl(u))
      created = []
      cache = new Map()
      // 未发出的直接丢弃（返回 null）；已发出的请求仍占位，完成后 finally 释放
      queue.forEach(q => q.drop())
      queue = []
    },
  }
}

/** 没有封面 / 加载失败时的占位渐变：同 BookCard，按书名固定配色 */
export function placeholderGradient(title: string): string {
  let hash = 0
  for (let i = 0; i < title.length; i++) {
    hash = (hash << 5) - hash + title.charCodeAt(i)
    hash |= 0
  }
  const hue1 = Math.abs(hash) % 360
  const hue2 = (hue1 + 40) % 360
  return `linear-gradient(160deg, hsl(${hue1},40%,22%) 0%, hsl(${hue2},50%,14%) 100%)`
}
