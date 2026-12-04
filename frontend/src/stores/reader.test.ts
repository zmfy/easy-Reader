import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
})
vi.mock('@/api/settings', () => ({ settingsApi: { getReaderPrefs: vi.fn(), saveReaderPrefs: vi.fn(() => Promise.resolve()) } }))

import { useReaderStore } from './reader'

describe('reader store applyTheme', () => {
  beforeEach(() => {
    store.clear()
    setActivePinia(createPinia())
  })

  it('remembers the last light theme so night mode can switch back to it', () => {
    const r = useReaderStore()
    r.applyTheme('eye-care')
    r.applyTheme('night')
    expect(r.settings.dayTheme).toBe('eye-care')
    expect(r.settings.theme).toBe('night')
  })
})
