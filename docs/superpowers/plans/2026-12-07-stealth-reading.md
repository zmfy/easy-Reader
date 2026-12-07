# 摸鱼模式 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 阅读页按 `` ` `` 进入/退出摸鱼模式：Chrome/Edge 把整个阅读区搬进右下角画中画小窗并换成低对比伪装配色；不支持画中画时在原页面就地切换。

**Architecture:** 新增纯函数（按键、配色、能力检测）+ 一个 composable `useStealthMode` 负责画中画窗口的开关和 DOM 搬移；`Reader.vue` 只加 class、CSS、按钮、设置项和按键分支。搬移的是 `.reader-page` 根元素本身，翻页/进度/键盘翻页全部沿用现有逻辑。

**Tech Stack:** Vue 3 + TypeScript + Pinia + Element Plus，vitest + happy-dom。

**Spec:** `docs/superpowers/specs/2026-12-07-stealth-reading-design.md`

## Global Constraints

- 快捷键固定 `` ` ``（`e.key === '`'` 或 `e.code === 'Backquote'`），不带 Ctrl/Alt/Meta；不做自定义。
- 画中画窗口初始 `width: 360, height: 520`，标题 `Output`。
- 配色：深 = 背景 `#1e1e1e` / 文字 `#8a8a8a`；浅 = 背景 `#ffffff` / 文字 `#9a9a9a`；「跟随系统」按 `prefers-color-scheme`。
- 摸鱼字号默认 `14`（px），鼠标不在阅读区上时正文 `opacity: 0.55`。
- 摸鱼时只显示正文：隐藏顶栏、底栏、右侧工具栏、章节标题区、听书条。
- 新设置字段存进现有 `ReaderSettings`（走 `readerStore.updateSettings`，服务端 reader-prefs 限 30 个扁平字段，新增 2 个不超）。
- 颜色只写在 `utils/reader-style.ts`（CLAUDE.md：阅读器配色的唯一例外位置）。图标用 `@tabler/icons-vue`。
- 前端测试命令：`cd frontend && CI=1 npx vitest run <file>`（不带 CI=1 会进 watch 不退出）；类型检查 `yarn typecheck`。
- 分支：`feat/stealth-mode`（从 main 切）。

## Review Focus

1. 进入/退出画中画后阅读位置不跳：搬移 DOM 会让滚动位置归零，必须搬移前取锚点、搬移后按锚点恢复（Task 3 测试回调顺序；Task 4 手动验证）。
2. 用户直接点小窗的 ×（不是按 `` ` ``）：必须照样把阅读区搬回原页面并恢复位置（Task 3 测试 `pagehide`）。
3. 摸鱼中离开阅读页（浏览器后退 / 路由跳转）：组件卸载时关掉小窗、移除占位元素，不留孤儿窗口（Task 3 测试 `dispose`）。
4. 画中画打开失败（用户拒绝、非用户手势、API 抛错）：退回就地模式，不能卡在半切换状态（Task 3 测试）。
5. 摸鱼时输入框/设置抽屉打开等情况：`` ` `` 在输入框内不触发（沿用 `handleKeydown` 开头的输入框判断）；PDF 原生模式不提供摸鱼（Task 4）。

---

### Task 1: 按键 `stealth` 动作

**Files:**
- Modify: `frontend/src/utils/reader-keys.ts:1-21`
- Test: `frontend/src/utils/reader-keys.test.ts`

**Interfaces:**
- Produces: `ReaderKeyAction` 增加 `'stealth'`；`KeyLike` 增加可选 `code`。

- [ ] **Step 1: 写失败测试**（追加到 `describe('readerKeyAction')`）

```ts
it('maps backquote to stealth mode', () => {
  expect(readerKeyAction(key('`'))).toBe('stealth')
  expect(readerKeyAction({ ...key('Dead'), code: 'Backquote' })).toBe('stealth')  // 部分输入法下 key 不是 `
  expect(readerKeyAction(key('`', { ctrlKey: true }))).toBeNull()
})
```

- [ ] **Step 2:** `cd frontend && CI=1 npx vitest run src/utils/reader-keys.test.ts` → FAIL
- [ ] **Step 3: 实现**：`KeyLike` 改为 `Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'> & { code?: string }`；在修饰键判断之后、`switch` 之前：`if (e.key === '`' || e.code === 'Backquote') return 'stealth'`。
- [ ] **Step 4:** 同上命令 → PASS
- [ ] **Step 5: Commit** `feat(reader): 摸鱼模式快捷键 \``

### Task 2: 摸鱼配色、设置字段、能力检测

**Files:**
- Modify: `frontend/src/types/index.ts:167-183`（`ReaderSettings`）
- Modify: `frontend/src/stores/reader.ts:11-23`（`defaultSettings`）
- Modify: `frontend/src/utils/reader-style.ts`（新增导出）
- Test: `frontend/src/utils/reader-style.test.ts`

**Interfaces:**
- Produces:
  - `ReaderSettings.stealthPalette?: 'auto' | 'dark' | 'light'`，`ReaderSettings.stealthFontSize?: number`；`defaultSettings` 设 `stealthPalette: 'auto', stealthFontSize: 14`。
  - `export type StealthPalette = 'auto' | 'dark' | 'light'`
  - `export function stealthPalette(pref: StealthPalette, systemDark: boolean): Record<string, string>` —— 返回与 `readerPalette` 同一套 `--reader-*` 键（至少 `--reader-page-bg`、`--reader-paper-bg`、`--reader-text`、`--reader-text-secondary`、`--reader-divider`），page-bg 与 paper-bg 同色（无纸张边界）。
  - `export function supportsDocumentPip(win: Window): boolean` —— `'documentPictureInPicture' in win`。

- [ ] **Step 1: 写失败测试**

```ts
describe('stealthPalette', () => {
  it('dark: VS Code background, dim text, no paper edge', () => {
    const p = stealthPalette('dark', false)
    expect(p['--reader-page-bg']).toBe('#1e1e1e')
    expect(p['--reader-paper-bg']).toBe('#1e1e1e')
    expect(p['--reader-text']).toBe('#8a8a8a')
  })
  it('light: white background, light gray text', () => {
    const p = stealthPalette('light', true)
    expect(p['--reader-paper-bg']).toBe('#ffffff')
    expect(p['--reader-text']).toBe('#9a9a9a')
  })
  it('auto follows the system', () => {
    expect(stealthPalette('auto', true)['--reader-paper-bg']).toBe('#1e1e1e')
    expect(stealthPalette('auto', false)['--reader-paper-bg']).toBe('#ffffff')
  })
  it('defines the same variable names as the normal palette', () => {
    const normal = Object.keys(readerPalette('indigo', '#ffffff', '#1a2440'))
    expect(Object.keys(stealthPalette('dark', false)).sort()).toEqual(normal.sort())
  })
})
describe('supportsDocumentPip', () => {
  it('detects the API', () => {
    expect(supportsDocumentPip({} as Window)).toBe(false)
    expect(supportsDocumentPip({ documentPictureInPicture: {} } as unknown as Window)).toBe(true)
  })
})
```

- [ ] **Step 2:** `CI=1 npx vitest run src/utils/reader-style.test.ts` → FAIL
- [ ] **Step 3: 实现**上述类型、默认值和两个函数（其余变量取同色系：secondary 与 text 同值、divider/hover/active 用透明或与背景相同，accent 也用 text 色，避免出现彩色）。
- [ ] **Step 4:** 同上 + `yarn typecheck` → PASS / 0 error
- [ ] **Step 5: Commit** `feat(reader): 摸鱼配色与设置字段`

### Task 3: `useStealthMode` composable

**Files:**
- Create: `frontend/src/composables/useStealthMode.ts`
- Test: `frontend/src/composables/useStealthMode.test.ts`

**Interfaces:**
- Consumes: `supportsDocumentPip`（Task 2）。
- Produces:

```ts
export interface StealthHooks {
  /** 搬移前调用：返回当前阅读位置（不透明值，由 Reader.vue 决定格式） */
  captureAnchor(): unknown
  /** 搬移完成后调用：按该值恢复位置 */
  restoreAnchor(anchor: unknown): void
  /** 画中画窗口里的按键转发给阅读页（Reader.vue 的 handleKeydown） */
  onKeydown(e: KeyboardEvent): void
}
export function useStealthMode(root: Ref<HTMLElement | null>, hooks: StealthHooks, win?: Window): {
  active: Ref<boolean>      // 是否处于摸鱼模式（画中画或就地）
  inPip: Ref<boolean>       // 是否在画中画小窗里
  toggle(): Promise<void>
  exit(): void
  dispose(): void           // onBeforeUnmount 调用
}
```

行为：
- `toggle()` 在未激活时：若 `supportsDocumentPip(win)`，`await win.documentPictureInPicture.requestWindow({ width: 360, height: 520 })`；成功后：复制样式（遍历 `document.styleSheets`，可读 `cssRules` 的拼成 `<style>`，读不了的克隆对应 `<link>`）、复制 `<html>` 的 `class` 与 `data-theme`、`pip.document.title = 'Output'`；`captureAnchor()` → 在原位置插入占位元素（`div.stealth-placeholder`，文字「正在小窗中阅读 · 按 ` 或点此返回」，点击调用 `exit()`）→ 把 `root.value` 移到 `pip.document.body` → `restoreAnchor(anchor)`；给 pip 窗口加 `keydown`（转给 `hooks.onKeydown`）和 `pagehide`（调用 `exit()`）。`requestWindow` 抛错或不支持 → 就地模式：只把 `active` 设 true。
- `exit()`：若在画中画：`captureAnchor()` → 把 root 移回占位元素的位置并删除占位 → `restoreAnchor` → 关闭 pip 窗口（若尚未关闭）。重复调用安全（`pagehide` 与按键可能同时触发）。最后 `active=false, inPip=false`。
- `dispose()`：等同 `exit()`，但不调 `restoreAnchor`。

- [ ] **Step 1: 写失败测试**（用假 `documentPictureInPicture`：`requestWindow` 返回 `{ document: document.implementation.createHTMLDocument(''), close: vi.fn(), addEventListener }` 的假窗口，事件用简单的监听表手动触发）

```ts
it('moves root into the pip window and back, restoring the anchor each time', async () => {
  // root 挂在 container 里；toggle → root.parentNode === pipDoc.body，container 里有 .stealth-placeholder
  // captureAnchor 先于移动被调用，restoreAnchor 收到同一个锚点
  // 再 toggle → root 回到 container 原位置，占位删除，pip.close 被调用，active/inPip 为 false
})
it('closing the pip window (pagehide) brings the reader back', async () => { /* 触发 pagehide → root 回原位、active=false */ })
it('falls back to in-place mode without the API', async () => { /* win = {} → active=true、inPip=false、root 未移动 */ })
it('falls back to in-place mode when requestWindow rejects', async () => { /* 同上 */ })
it('forwards keydown from the pip window', async () => { /* 在 pip 上触发 keydown → hooks.onKeydown 被调用 */ })
it('exit twice is harmless; dispose closes the window and removes the placeholder', async () => {})
it('clicking the placeholder exits', async () => {})
```

（各测试按注释写出断言；断言对象就是注释里列出的 DOM 位置、调用次数和两个 ref 的值。）

- [ ] **Step 2:** `CI=1 npx vitest run src/composables/useStealthMode.test.ts` → FAIL
- [ ] **Step 3: 实现** `useStealthMode`（`win` 缺省为 `window`；TS 里 `documentPictureInPicture` 未必有类型声明，用局部 interface 声明所需的最小形状）。
- [ ] **Step 4:** 同上 → PASS；`yarn typecheck` → 0 error
- [ ] **Step 5: Commit** `feat(reader): 摸鱼模式画中画窗口管理`

### Task 4: 接入 Reader.vue

**Files:**
- Modify: `frontend/src/views/Reader.vue`（模板根元素 `:2`、右侧工具栏 `:56-90`、设置抽屉 `:240-300`、`readerStyle`/`contentStyle` `:669-686`、`handleKeydown` `:1549-1580`、`onBeforeUnmount`、样式区）

**Interfaces:**
- Consumes: `readerKeyAction` 的 `'stealth'`（Task 1）；`stealthPalette`、`StealthPalette`、设置字段（Task 2）；`useStealthMode`（Task 3）。

- [ ] **Step 1: 根元素与状态**：`.reader-page` 加 `ref="pageRef"` 和 class `'reader--stealth': stealth.active.value`；`const stealth = useStealthMode(pageRef, { captureAnchor: captureStealthAnchor, restoreAnchor: restoreStealthAnchor, onKeydown: handleKeydown })`；`onBeforeUnmount(stealth.dispose)`。
  - 现有 `getCurrentAnchor()`/`scrollToAnchor()`（`:847-876`）只看第一个 `.chapter-content`，只适用于滚动模式。新增 `captureStealthAnchor(): { chapter: number | null; anchor: ReadingAnchor }`：滚动模式 `chapter: null` + `getCurrentAnchor()`；瀑布流取第一个 `bottom > 视口顶` 的 `[data-chapter-index]` 元素，在它的 `.chapter-content` 内用同样的段落算法（把 `getAnchorBlocks`/`getCurrentAnchor`/`scrollToAnchor` 加一个可选 `content?: HTMLElement` 参数，缺省保持原行为）。`restoreStealthAnchor(v)`：`await nextTick(); await document.fonts.ready;` 再按 `chapter` 找到对应元素调用 `scrollToAnchor(anchor, content)`。
  - 搬移/恢复期间置 `restoringPosition = true`（结束后 false），避免 `handleScroll` 把中间状态存成进度。
- [ ] **Step 2: 配色与字号**：`readerStyle` 在 `stealth.active` 时用 `stealthPalette(settings.stealthPalette ?? 'auto', matchMedia('(prefers-color-scheme: dark)').matches)` 代替 `readerPalette`；`contentStyle` 的 `fontSize` 用 `settings.stealthFontSize ?? 14`。
- [ ] **Step 3: 按键**：`handleKeydown` 里，在 `isPdf`/抽屉的提前 return 之前处理：`if (action === 'stealth') { e.preventDefault(); if (!isPdf.value && !e.repeat) stealth.toggle(); return }`（输入框判断仍在最前面）。
- [ ] **Step 4: 样式**（scoped CSS）：`.reader--stealth` 下隐藏 `.reader-nav`、`.reader-dock`、`.side-tools`、`.chapter-head`、听书条；纸张去掉圆角/阴影/内边距收窄到 `12px 14px`、宽度 100%；`.reader--stealth:not(:hover) .chapter-content { opacity: .55 }`，加 `transition: opacity .2s`；隐藏滚动条（`scrollbar-width: none`）。占位元素 `.stealth-placeholder` 的样式放在全局（它在组件外）：灰色小字、居中、`cursor: pointer`——用站点变量 `var(--text-2)`。
- [ ] **Step 5: 入口与设置**：右侧工具栏在「阅读设置」前加按钮（`IconEyeOff`，tooltip「摸鱼模式（`）」，点击 `stealth.toggle()`）；设置抽屉加一组「摸鱼模式」：配色三选一（跟随系统/深色/浅色，用现有 `.mode-btn` 样式）、字号滑块 12–20；底部快捷键提示改为「快捷键：← → 翻章 · ↑ ↓ / 空格 翻屏 · B 加书签 · ` 摸鱼模式（焦点需在本页或小窗）」。
- [ ] **Step 6: 自动验证**：`cd frontend && CI=1 npx vitest run && yarn typecheck && yarn build` → 全绿
- [ ] **Step 7: 手动验证（Chrome，`USAGE_STATS=off` 的 dev 环境）**：滚动模式与瀑布流各一次——按 `` ` `` 小窗出现在右下角、只有正文且配色正确、位置不跳；小窗里方向键/空格翻页正常；按 `` ` `` 与点 × 都能回来且位置不跳；进度刷新页面后仍在；鼠标移出变淡；原标签页显示占位文字、点击返回；Firefox（或用 devtools 删除 `documentPictureInPicture`）就地切换正常；PDF 原生模式按 `` ` `` 无反应。
- [ ] **Step 8: Commit** `feat(reader): 摸鱼模式（画中画小窗 / 就地伪装）`
