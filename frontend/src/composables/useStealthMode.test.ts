// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { useStealthMode, type StealthHooks } from './useStealthMode'

type Listener = (e: Event) => void

function fakePipWindow() {
  const doc = document.implementation.createHTMLDocument('')
  const listeners: Record<string, Listener[]> = {}
  const pip = {
    document: doc,
    closed: false,
    close: vi.fn(() => {
      pip.closed = true
      fire('pagehide')
    }),
    addEventListener: (type: string, fn: Listener) => { (listeners[type] ||= []).push(fn) },
    removeEventListener: (type: string, fn: Listener) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn) },
  }
  function fire(type: string, e: Event = new Event(type)) {
    for (const fn of [...(listeners[type] || [])]) fn(e)
  }
  return { pip, doc, fire }
}

function setup(opts: { api?: 'ok' | 'reject' | 'none' } = {}) {
  const container = document.createElement('div')
  const before = document.createElement('span')
  const root = document.createElement('div')
  root.className = 'reader-page'
  const after = document.createElement('span')
  container.append(before, root, after)
  document.body.appendChild(container)

  const fake = fakePipWindow()
  const requestWindow = vi.fn(async () => {
    if (opts.api === 'reject') throw new Error('denied')
    return fake.pip
  })
  const win = (opts.api === 'none' ? {} : { documentPictureInPicture: { requestWindow } }) as unknown as Window

  const order: string[] = []
  const hooks: StealthHooks = {
    captureAnchor: vi.fn(() => { order.push(`capture:${root.ownerDocument === fake.doc ? 'pip' : 'main'}`); return { at: 42 } }),
    restoreAnchor: vi.fn((a: unknown) => { order.push(`restore:${root.ownerDocument === fake.doc ? 'pip' : 'main'}`); void a }),
    onKeydown: vi.fn(),
  }
  const stealth = useStealthMode(ref(root), hooks, win)
  return { container, before, root, after, fake, requestWindow, hooks, order, stealth }
}

describe('useStealthMode', () => {
  beforeEach(() => { document.body.innerHTML = '' })

  it('moves root into the pip window and back, restoring the anchor each time', async () => {
    const t = setup()
    await t.stealth.toggle()
    expect(t.requestWindow).toHaveBeenCalledWith({ width: 360, height: 520 })
    expect(t.root.parentNode).toBe(t.fake.doc.body)
    expect(t.container.querySelector('.stealth-placeholder')).not.toBeNull()
    expect(t.fake.doc.title).toBe('Output')
    expect(t.stealth.active.value).toBe(true)
    expect(t.stealth.inPip.value).toBe(true)
    expect(t.order).toEqual(['capture:main', 'restore:pip'])
    expect(t.hooks.restoreAnchor).toHaveBeenLastCalledWith({ at: 42 })

    await t.stealth.toggle()
    expect(t.root.parentNode).toBe(t.container)
    expect(t.root.previousSibling).toBe(t.before)
    expect(t.root.nextSibling).toBe(t.after)
    expect(t.container.querySelector('.stealth-placeholder')).toBeNull()
    expect(t.fake.pip.close).toHaveBeenCalledTimes(1)
    expect(t.stealth.active.value).toBe(false)
    expect(t.stealth.inPip.value).toBe(false)
    expect(t.order).toEqual(['capture:main', 'restore:pip', 'capture:pip', 'restore:main'])
  })

  it('copies stylesheets and the html theme attributes into the pip window', async () => {
    const t = setup()
    const style = document.createElement('style')
    style.textContent = '.reader-page { color: red; }'
    document.head.appendChild(style)
    document.documentElement.setAttribute('data-theme', 'dark')
    document.documentElement.classList.add('dark')
    await t.stealth.toggle()
    expect(t.fake.doc.head.innerHTML).toContain('.reader-page')
    expect(t.fake.doc.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(t.fake.doc.documentElement.classList.contains('dark')).toBe(true)
    style.remove()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.classList.remove('dark')
  })

  it('closing the pip window (pagehide) brings the reader back', async () => {
    const t = setup()
    await t.stealth.toggle()
    t.fake.fire('pagehide')
    expect(t.root.parentNode).toBe(t.container)
    expect(t.container.querySelector('.stealth-placeholder')).toBeNull()
    expect(t.stealth.active.value).toBe(false)
    expect(t.stealth.inPip.value).toBe(false)
  })

  it('falls back to in-place mode without the API', async () => {
    const t = setup({ api: 'none' })
    await t.stealth.toggle()
    expect(t.stealth.active.value).toBe(true)
    expect(t.stealth.inPip.value).toBe(false)
    expect(t.root.parentNode).toBe(t.container)
    await t.stealth.toggle()
    expect(t.stealth.active.value).toBe(false)
  })

  it('falls back to in-place mode when requestWindow rejects', async () => {
    const t = setup({ api: 'reject' })
    await t.stealth.toggle()
    expect(t.stealth.active.value).toBe(true)
    expect(t.stealth.inPip.value).toBe(false)
    expect(t.root.parentNode).toBe(t.container)
    expect(t.container.querySelector('.stealth-placeholder')).toBeNull()
  })

  it('forwards keydown from the pip window', async () => {
    const t = setup()
    await t.stealth.toggle()
    const e = new KeyboardEvent('keydown', { key: 'ArrowDown' })
    t.fake.fire('keydown', e)
    expect(t.hooks.onKeydown).toHaveBeenCalledWith(e)
  })

  it('exit twice is harmless', async () => {
    const t = setup()
    await t.stealth.toggle()
    t.stealth.exit()
    t.stealth.exit()
    expect(t.root.parentNode).toBe(t.container)
    expect(t.fake.pip.close).toHaveBeenCalledTimes(1)
    expect(t.stealth.active.value).toBe(false)
  })

  it('dispose closes the window and removes the placeholder without restoring the position', async () => {
    const t = setup()
    await t.stealth.toggle()
    vi.mocked(t.hooks.restoreAnchor).mockClear()
    t.stealth.dispose()
    expect(t.fake.pip.close).toHaveBeenCalledTimes(1)
    expect(t.container.querySelector('.stealth-placeholder')).toBeNull()
    expect(t.hooks.restoreAnchor).not.toHaveBeenCalled()
    expect(t.stealth.active.value).toBe(false)
  })

  it('clicking the placeholder exits', async () => {
    const t = setup()
    await t.stealth.toggle()
    t.container.querySelector<HTMLElement>('.stealth-placeholder')!.click()
    expect(t.root.parentNode).toBe(t.container)
    expect(t.stealth.active.value).toBe(false)
  })
  it('captures the position before switching to stealth styles (active still false)', async () => {
    const t = setup()
    const seen: boolean[] = []
    vi.mocked(t.hooks.captureAnchor).mockImplementation(() => { seen.push(t.stealth.active.value); return { at: 1 } })
    await t.stealth.toggle()
    expect(seen[0]).toBe(false)
  })

  it('in-place mode keeps the position when switching styles both ways', async () => {
    const t = setup({ api: 'none' })
    await t.stealth.toggle()
    expect(t.hooks.captureAnchor).toHaveBeenCalledTimes(1)
    expect(t.hooks.restoreAnchor).toHaveBeenLastCalledWith({ at: 42 })
    await t.stealth.toggle()
    expect(t.hooks.captureAnchor).toHaveBeenCalledTimes(2)
    expect(t.hooks.restoreAnchor).toHaveBeenCalledTimes(2)
  })

  it('keeps the position when requestWindow rejects', async () => {
    const t = setup({ api: 'reject' })
    await t.stealth.toggle()
    expect(t.hooks.restoreAnchor).toHaveBeenLastCalledWith({ at: 42 })
  })
})

