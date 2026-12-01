// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount, config, flushPromises } from '@vue/test-utils'
import OrganizedDuplicateCard from './OrganizedDuplicateCard.vue'
import type { OrganizedDuplicatePayload } from '@/types'

config.global.stubs = { ...config.global.stubs, teleport: true }

const payload: OrganizedDuplicatePayload = {
  job_id: 'j1',
  original: {
    book_id: 'b-orig', title: '测试书', file_path: 'a.txt', chapter_count: 3,
    toc: [
      { title: '第一章 开端', level: 1 },
      { title: '作者的话', level: 1 },
      { title: '第二章 远行', level: 1 },
    ],
  },
  organized: {
    book_id: 'b-org', title: '测试书', file_path: 'a.txt', chapter_count: 2,
    toc: [
      { title: '第一卷 少年', level: 1 },
      { title: '第一章 开端', level: 2 },
      { title: '第二章 远行', level: 2 },
    ],
  },
  notes: [],
  batches: 1,
  candidate_count: 3,
  requested_by: { user_id: 'u1', username: 'admin' },
}

describe('OrganizedDuplicateCard 预览整理版', () => {
  it('点「预览整理版」在弹出层里显示整理后的目录，不开新窗口', async () => {
    const w = mount(OrganizedDuplicateCard, { props: { payload, decision: 'keep_organized' as never } })
    expect(w.find('a[target="_blank"]').exists()).toBe(false)

    const btn = w.findAll('button').find(b => b.text().includes('预览整理版'))
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    await flushPromises()

    const dialog = w.find('.organized-toc-dialog')
    expect(dialog.exists()).toBe(true)
    const text = dialog.text()
    expect(text).toContain('1 卷 · 2 章')
    expect(text).toContain('第一卷 少年')
    expect(text).toContain('第二章 远行')
    expect(text).toContain('新增')
    // 只看整理后的目录：被去掉的原条目不出现
    expect(text).not.toContain('作者的话')
  })
})
