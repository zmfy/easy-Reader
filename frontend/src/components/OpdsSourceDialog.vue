<template>
  <el-dialog
    :model-value="modelValue"
    :title="current ? '编辑书源' : '添加书源'"
    width="520px"
    align-center
    :fullscreen="isNarrow"
    :close-on-click-modal="false"
    @update:model-value="emit('update:modelValue', $event)"
    @open="reset"
  >
    <div class="note">
      {{ OPDS_SOURCE_NOTICE }}
      <GuideLink :guide="GUIDES.opdsSources" label="怎么添加，可以看" />
    </div>

    <el-form label-position="top" class="source-form" @submit.prevent>
      <el-form-item label="名称">
        <el-input v-model="form.name" maxlength="80" placeholder="自己起个名字，导入的书按它分文件夹" />
      </el-form-item>
      <el-form-item label="地址">
        <el-input v-model="form.url" placeholder="书源的 OPDS 地址（http:// 或 https://）" />
      </el-form-item>
      <el-form-item label="用户名">
        <el-input v-model="form.username" autocomplete="off" placeholder="不需要登录就留空" />
      </el-form-item>
      <el-form-item label="密码">
        <el-input
          v-model="form.password"
          type="password"
          show-password
          autocomplete="new-password"
          :disabled="clearPassword"
          :placeholder="passwordPlaceholder"
        />
        <el-checkbox v-if="current?.has_password" v-model="clearPassword" class="clear-password">清除已保存的密码</el-checkbox>
      </el-form-item>
    </el-form>

    <div v-if="testResult" class="test-result" :class="testResult.ok ? 'is-ok' : 'is-fail'" role="status">
      {{ testResult.ok ? `连接成功：${testResult.title}` : `连接失败：${testResult.reason}` }}
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button :loading="testing" :disabled="!canSave" @click="onTest">测试连接</el-button>
      <el-button type="primary" :loading="saving" :disabled="!canSave" @click="onSave">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useMediaQuery } from '@vueuse/core'
import GuideLink from '@/components/GuideLink.vue'
import { opdsSourcesApi, type OpdsSourceForm } from '@/api/opds-sources'
import { OPDS_SOURCE_NOTICE } from '@/utils/opds-browse'
import { GUIDES } from '@/utils/links'
import { errorMessage } from '@/composables/useReader'
import type { OpdsSource } from '@/types'

const props = defineProps<{ modelValue: boolean; source: OpdsSource | null }>()
const emit = defineEmits<{ 'update:modelValue': [boolean]; saved: [OpdsSource] }>()

const isNarrow = useMediaQuery('(max-width: 768px)')

const current = ref<OpdsSource | null>(null)
const form = reactive({ name: '', url: '', username: '', password: '' })
const clearPassword = ref(false)
const saving = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: true; title: string } | { ok: false; reason: string } | null>(null)

const canSave = computed(() => !!form.name.trim() && !!form.url.trim())

function originOf(u: string): string | null {
  try {
    const p = new URL(u.trim())
    return `${p.protocol}//${p.host}`
  } catch {
    return null
  }
}

// 换到别的主机时后端不会沿用已保存的密码（不把密码发给新地址）
const originChanged = computed(() => !!current.value && originOf(form.url) !== originOf(current.value.url))
const passwordPlaceholder = computed(() => {
  if (!current.value?.has_password) return '不需要登录就留空'
  return originChanged.value ? '换了地址，需要重新输入密码' : '已保存，留空不改'
})

function reset() {
  current.value = props.source
  form.name = props.source?.name ?? ''
  form.url = props.source?.url ?? ''
  form.username = props.source?.username ?? ''
  form.password = ''
  clearPassword.value = false
  testResult.value = null
}

async function save(): Promise<OpdsSource | null> {
  const data: OpdsSourceForm = {
    name: form.name.trim(),
    url: form.url.trim(),
    username: form.username.trim() || null,
  }
  if (clearPassword.value) data.password = null
  else if (form.password) data.password = form.password
  try {
    const resp = current.value
      ? await opdsSourcesApi.update(current.value.id, data)
      : await opdsSourcesApi.create(data)
    const saved = resp.data.data!
    current.value = saved
    form.password = ''
    clearPassword.value = false
    emit('saved', saved)
    return saved
  } catch (err) {
    ElMessage.error(errorMessage(err, '保存失败'))
    return null
  }
}

async function onSave() {
  saving.value = true
  try {
    if (await save()) {
      ElMessage.success('书源已保存')
      emit('update:modelValue', false)
    }
  } finally {
    saving.value = false
  }
}

// 只测试当前填写的内容，不保存（编辑时密码留空 = 用已保存的密码）
async function onTest() {
  testing.value = true
  testResult.value = null
  const data: { id?: string; url: string; username: string | null; password?: string | null } = {
    url: form.url.trim(),
    username: form.username.trim() || null,
  }
  if (current.value) data.id = current.value.id
  if (clearPassword.value) data.password = null
  else if (form.password) data.password = form.password
  try {
    const resp = await opdsSourcesApi.testInline(data)
    testResult.value = resp.data.data!
  } catch (err) {
    testResult.value = { ok: false, reason: errorMessage(err, '请求失败') }
  } finally {
    testing.value = false
  }
}
</script>

<style scoped>
.source-form { margin-top: 16px; }
.clear-password { margin-top: 6px; }
.test-result {
  padding: 8px 12px;
  border-radius: var(--radius-md);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.test-result.is-ok {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 10%, transparent);
}
.test-result.is-fail {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
</style>
