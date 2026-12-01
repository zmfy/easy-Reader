// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, config, flushPromises } from '@vue/test-utils'

vi.mock('@/api/opds-sources', () => ({
  opdsSourcesApi: { create: vi.fn(), update: vi.fn(), test: vi.fn(), testInline: vi.fn() },
}))
vi.mock('element-plus', async (orig) => ({
  ...(await orig<typeof import('element-plus')>()),
  ElMessage: { error: vi.fn(), success: vi.fn() },
}))
import { ElMessage } from 'element-plus'
import { opdsSourcesApi } from '@/api/opds-sources'
import OpdsSourceDialog from './OpdsSourceDialog.vue'

config.global.stubs = { ...config.global.stubs, teleport: true }

const api = opdsSourcesApi as unknown as Record<string, ReturnType<typeof vi.fn>>
const ok = <T>(data: T) => ({ data: { success: true, data } })
const saved = { id: 's1', name: '我的书库', url: 'http://nas/opds', username: 'u', has_password: true, created_at: '', updated_at: '' }

const open = async (source: typeof saved | null) => {
  const w = mount(OpdsSourceDialog, { props: { modelValue: false, source } })
  await w.setProps({ modelValue: true })
  await flushPromises()
  return w
}
const clickButton = async (w: Awaited<ReturnType<typeof open>>, label: string) => {
  await w.findAll('button').find(b => b.text() === label)!.trigger('click')
  await flushPromises()
}

describe('OpdsSourceDialog', () => {
  beforeEach(() => { Object.values(api).forEach(fn => fn.mockReset()) })

  it('新书源点「测试连接」只测试，不创建书源', async () => {
    api.testInline.mockResolvedValueOnce(ok({ ok: true, title: '书库首页' }))
    const w = await open(null)
    const inputs = w.findAll('input')
    await inputs[0].setValue('新书源')
    await inputs[1].setValue('http://nas/opds')
    await clickButton(w, '测试连接')
    expect(api.create).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
    expect(api.testInline).toHaveBeenCalledWith({ url: 'http://nas/opds', username: null })
    expect(w.text()).toContain('连接成功：书库首页')
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('编辑时测试：带书源 id，密码留空用已保存的密码，不改已保存的配置', async () => {
    api.testInline.mockResolvedValueOnce(ok({ ok: false, reason: '用户名或密码不对' }))
    const w = await open(saved)
    await w.findAll('input')[1].setValue('http://nas2/opds')
    await clickButton(w, '测试连接')
    expect(api.update).not.toHaveBeenCalled()
    expect(api.testInline).toHaveBeenCalledWith({ id: 's1', url: 'http://nas2/opds', username: 'u' })
    expect(w.text()).toContain('连接失败：用户名或密码不对')
  })

  it('地址换到别的主机：密码栏提示需要重新输入；同主机换路径仍是「留空不改」', async () => {
    const w = await open(saved)
    const pwd = () => w.findAll('input').find(i => i.attributes('type') === 'password')!.attributes('placeholder')
    expect(pwd()).toBe('已保存，留空不改')
    await w.findAll('input')[1].setValue('http://nas/other')
    expect(pwd()).toBe('已保存，留空不改')
    await w.findAll('input')[1].setValue('http://evil/opds')
    expect(pwd()).toBe('换了地址，需要重新输入密码')
  })

  it('保存被拒（换了地址要重新输入密码）时提示后端给的原因，不关闭弹窗', async () => {
    const msg = '换了书源地址，请重新输入密码（或勾选清除密码）'
    api.update.mockRejectedValueOnce({ response: { status: 422, data: { success: false, message: msg } } })
    const w = await open(saved)
    await w.findAll('input')[1].setValue('http://evil/opds')
    await clickButton(w, '保存')
    expect(api.update).toHaveBeenCalledWith('s1', { name: '我的书库', url: 'http://evil/opds', username: 'u' })
    expect(ElMessage.error).toHaveBeenCalledWith(msg)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})
