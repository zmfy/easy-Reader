import { ref, type Ref } from 'vue'
import { supportsDocumentPip } from '@/utils/reader-style'

/**
 * 摸鱼模式：把阅读区（根元素整块）搬进文档画中画小窗（Chrome / Edge 桌面版，默认在屏幕右下角、置顶），
 * 退出时搬回原位置。不支持画中画或打开失败时只切换 active，由页面就地换成伪装样式。
 * 搬移 DOM 会让滚动位置归零，所以搬移前后用 hooks 保存 / 恢复阅读位置。
 */
export interface StealthHooks {
  /** 搬移前调用：返回当前阅读位置（不透明值，由页面决定格式） */
  captureAnchor(): unknown
  /** 搬移完成后调用：按该值恢复位置 */
  restoreAnchor(anchor: unknown): void
  /** 画中画窗口里的按键转发给阅读页 */
  onKeydown(e: KeyboardEvent): void
}

interface PipWindow {
  document: Document
  closed?: boolean
  close(): void
  addEventListener(type: string, fn: (e: Event) => void): void
  removeEventListener(type: string, fn: (e: Event) => void): void
}

interface DocumentPip {
  requestWindow(opts: { width: number; height: number }): Promise<PipWindow>
}

const PIP_SIZE = { width: 360, height: 520 }
const PIP_TITLE = 'Output'
const PLACEHOLDER_TEXT = '正在小窗中阅读 · 按 ` 或点此返回'

/** 把页面的样式表复制进小窗：同源可读的拼成 <style>，读不了的（跨域）用绝对地址的 <link> */
function copyStyles(from: Document, to: Document) {
  for (const sheet of Array.from(from.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules).map(r => r.cssText).join('\n')
      const style = to.createElement('style')
      style.textContent = css
      to.head.appendChild(style)
    } catch {
      if (!sheet.href) continue
      const link = to.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      to.head.appendChild(link)
    }
  }
  const html = from.documentElement
  to.documentElement.className = html.className
  const theme = html.getAttribute('data-theme')
  if (theme) to.documentElement.setAttribute('data-theme', theme)
}

export function useStealthMode(root: Ref<HTMLElement | null>, hooks: StealthHooks, win: Window = window) {
  const active = ref(false)
  const inPip = ref(false)
  let pip: PipWindow | null = null
  let placeholder: HTMLElement | null = null

  const onPipKeydown = (e: Event) => hooks.onKeydown(e as KeyboardEvent)
  const onPipHide = () => exit()

  async function enter() {
    const el = root.value
    if (!el) return
    // 先记位置再切 active：active 一变页面就换成摸鱼样式（字号、宽度）重新排版，之后再取位置就错了
    const anchor = hooks.captureAnchor()
    active.value = true
    if (!supportsDocumentPip(win)) {
      hooks.restoreAnchor(anchor)
      return
    }
    let w: PipWindow
    try {
      w = await (win as unknown as { documentPictureInPicture: DocumentPip }).documentPictureInPicture.requestWindow(PIP_SIZE)
    } catch {
      hooks.restoreAnchor(anchor)  // 用户拒绝 / 非用户手势等：保持就地模式
      return
    }
    if (!active.value || root.value !== el) {  // 等待期间已退出或页面已卸载
      w.close()
      return
    }
    copyStyles(el.ownerDocument, w.document)
    w.document.title = PIP_TITLE
    placeholder = el.ownerDocument.createElement('div')
    placeholder.className = 'stealth-placeholder'
    placeholder.textContent = PLACEHOLDER_TEXT
    placeholder.addEventListener('click', () => exit())
    el.parentNode?.insertBefore(placeholder, el)
    w.document.body.appendChild(el)
    pip = w
    inPip.value = true
    w.addEventListener('keydown', onPipKeydown)
    w.addEventListener('pagehide', onPipHide)
    hooks.restoreAnchor(anchor)
  }

  function leave(restore: boolean) {
    if (!active.value) return
    // 同样先记位置再切 active
    const anchor = restore ? hooks.captureAnchor() : null
    active.value = false
    const w = pip
    pip = null
    if (w) {
      w.removeEventListener('keydown', onPipKeydown)
      w.removeEventListener('pagehide', onPipHide)
      const el = root.value
      if (el && placeholder?.parentNode) placeholder.parentNode.insertBefore(el, placeholder)
      placeholder?.remove()
      placeholder = null
      if (!w.closed) w.close()
    }
    inPip.value = false
    if (restore) hooks.restoreAnchor(anchor)
  }

  function exit() { leave(true) }
  function dispose() { leave(false) }

  async function toggle() {
    if (active.value) exit()
    else await enter()
  }

  return { active, inPip, toggle, exit, dispose }
}
