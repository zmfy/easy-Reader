// Service Worker（Workbox）配置：预缓存应用外壳；EPUB 图片（/api/reader/:id/asset/*）运行时缓存（CacheFirst，供离线阅读），
// 其它接口、封面、清单、健康检查一律走网络（章节离线由应用层 IndexedDB 负责，避免两套缓存打架）；
// pdf.js 的字体映射等大资源不预缓存（PDF 不提供离线）
export const workboxOptions = {
  globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
  globIgnores: ['pdfjs/**'],
  // 离线时打开任意页面回退到缓存的 index.html，由页面显示「没有网络连接」
  navigateFallback: 'index.html',
  // /opds：OPDS 书目源与下载由后端提供，浏览器里打开时要看到登录框和 XML，不能回退成网页
  navigateFallbackDenylist: [/^\/api(\/|$)/, /^\/opds(\/|$)/, /^\/covers(\/|$)/, /^\/manifest\.webmanifest$/, /^\/health$/],
  cleanupOutdatedCaches: true,
  // 阅读时看过的图片自动缓存；整本下载时由前端主动 fetch 章节里的图片地址放进来（urlPattern 会被序列化进 sw.js，须自包含）
  runtimeCaching: [
    {
      urlPattern: ({ url }: { url: URL }) => /^\/api\/reader\/[^/]+\/asset\//.test(url.pathname),
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'reader-assets',
        expiration: { maxEntries: 5000 },
        cacheableResponse: { statuses: [200] },
      },
    },
  ],
}
