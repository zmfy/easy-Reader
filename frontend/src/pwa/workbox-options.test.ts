import { describe, it, expect } from 'vitest'
import { workboxOptions } from './workbox-options'

describe('workboxOptions', () => {
  it('OPDS 书目源与下载不走 Service Worker（浏览器里打开书目地址要看到登录框和 XML）', () => {
    const deny = workboxOptions.navigateFallbackDenylist
    for (const p of ['/opds', '/opds/all', '/opds/books/b1/download.epub']) expect(deny.some(r => r.test(p))).toBe(true)
    // 网页里的「阅读 App（OPDS）」页面仍由应用处理
    expect(deny.some(r => r.test('/opds-access'))).toBe(false)
  })

  it('workbox config excludes api, covers, manifest and pdfjs', () => {
    const deny = workboxOptions.navigateFallbackDenylist
    for (const p of ['/api/v1/auth/me', '/api/reader/x', '/covers/a.jpg', '/manifest.webmanifest', '/health']) {
      expect(deny.some(r => r.test(p))).toBe(true)
    }
    for (const p of ['/continue', '/reader/abc', '/library', '/apiary']) expect(deny.some(r => r.test(p))).toBe(false)
    expect(workboxOptions.globIgnores).toContain('pdfjs/**')
    expect(workboxOptions.navigateFallback).toBe('index.html')
  })

  it('asset 地址走 reader-assets CacheFirst，其它 /api 不缓存', () => {
    const rules = workboxOptions.runtimeCaching
    expect(rules).toHaveLength(1)
    const [rule] = rules
    expect(rule.handler).toBe('CacheFirst')
    expect(rule.options.cacheName).toBe('reader-assets')
    expect(rule.options.expiration.maxEntries).toBe(5000)
    expect(rule.options.cacheableResponse.statuses).toEqual([200])
    const match = (path: string) => rule.urlPattern({ url: new URL(path, 'https://nas.example') } as any)
    expect(match('/api/reader/b1/asset/OEBPS/images/a.jpg')).toBe(true)
    for (const p of ['/api/reader/b1/chapter/3', '/api/reader/b1/offline', '/api/reader/b1/chapters', '/api/v1/auth/me', '/covers/a.jpg', '/api/reader/asset/x']) {
      expect(match(p)).toBe(false)
    }
  })
})
